import { Prisma } from "@prisma/client";
import { DelayedError, Job, Worker } from "bullmq";
import { getEnv } from "../config/env";
import { prisma } from "../db/prisma";
import { createBullMqConnection, getRedisConnection } from "../db/redis";
import { NotificationPayload, NotificationProvider } from "../core/interfaces/notification-provider";
import { WahaWhatsAppAdapter } from "../adapters/whatsapp/waha.adapter";
import { SmtpEmailAdapter } from "../adapters/email/smtp.adapter";
import { WebhookService } from "../core/services/webhook.service";
import { checkAndConsumeWaQuota } from "../core/services/wa-quota.service";
import {
  consumeDeviceQuota,
  selectWaDeviceForJob
} from "../core/services/wa-device-pool.service";
import { NotificationPriority } from "../core/interfaces/notification-provider";
import {
  EMAIL_QUEUE_NAME,
  WHATSAPP_QUEUE_NAME,
  getDeadLetterQueue,
  getEmailQueue
} from "./notification.queue";

const PAYLOAD_CLEANUP_JOB_NAME = "cleanup-payload-retention";

const webhookService = new WebhookService();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function computeRandomDelayMs(minMs: number, maxMs: number): number {
  if (maxMs <= minMs) {
    return minMs;
  }
  return Math.floor(Math.random() * (maxMs - minMs + 1)) + minMs;
}

interface DelayRange {
  minMs: number;
  maxMs: number;
}

async function processJob(
  job: Job<NotificationPayload>,
  provider: NotificationProvider,
  delayRange?: DelayRange,
  token?: string
): Promise<void> {
  const { jobId } = job.data;
  const attemptNumber = job.attemptsMade + 1;

  const existing = await prisma.notificationLog.findUnique({
    where: { id: jobId },
    select: { status: true, priority: true }
  });
  if (existing?.status === "cancelled") {
    return;
  }

  const jobPriority = (existing?.priority as NotificationPriority | undefined) ?? "normal";
  let activeProvider: NotificationProvider = provider;
  let selectedDeviceId: string | undefined;
  let selectedDeviceQuota: { maxPerHour: number; maxPerDay: number } | undefined;

  // WhatsApp Multi-Device Pool selection (with transparent .env fallback when wa_devices is empty)
  if (job.data.channel === "whatsapp") {
    const redis = getRedisConnection();
    const selection = await selectWaDeviceForJob({
      projectId: job.data.projectId,
      priority: jobPriority,
      redis
    });

    if (selection.mode === "quota_exceeded") {
      const nextRun = new Date(Date.now() + selection.retryAfterMs);
      await prisma.notificationLog.update({
        where: { id: jobId },
        data: { status: "scheduled", scheduledAt: nextRun }
      });
      console.warn(
        `[WA Worker] Semua WA device mencapai kuota (${selection.reason}); menunda job ${jobId} ke ${nextRun.toISOString()}`
      );
      await job.moveToDelayed(nextRun.getTime(), token);
      throw new DelayedError();
    }

    if (selection.mode === "no_active_device") {
      throw new Error("Tidak ada WA device aktif yang tersedia di pool.");
    }

    if (selection.mode === "selected") {
      selectedDeviceId = selection.device.id;
      selectedDeviceQuota = {
        maxPerHour: selection.device.maxPerHour,
        maxPerDay: selection.device.maxPerDay
      };
      activeProvider = new WahaWhatsAppAdapter({
        baseUrl: selection.device.baseUrl,
        apiKey: selection.device.apiKey,
        sessionName: selection.device.sessionName
      });
    } else {
      // env_fallback: check global WAHA hourly/daily quota
      const env = getEnv();
      if (env.WAHA_MAX_PER_HOUR > 0 || env.WAHA_MAX_PER_DAY > 0) {
        const quota = await checkAndConsumeWaQuota(
          redis,
          env.WAHA_MAX_PER_HOUR,
          env.WAHA_MAX_PER_DAY
        );
        if (!quota.allowed && quota.retryAfterMs) {
          const nextRun = new Date(Date.now() + quota.retryAfterMs);
          await prisma.notificationLog.update({
            where: { id: jobId },
            data: { status: "scheduled", scheduledAt: nextRun }
          });
          console.warn(
            `[WA Worker] Kuota WA tercapai (${quota.reason}); menunda job ${jobId} ke ${nextRun.toISOString()}`
          );
          await job.moveToDelayed(nextRun.getTime(), token);
          throw new DelayedError();
        }
      }
    }
  }

  await prisma.notificationLog.update({
    where: { id: jobId },
    data: {
      status: "processing",
      attempts: attemptNumber,
      ...(selectedDeviceId ? { waDeviceId: selectedDeviceId } : {})
    }
  });

  try {
    try {
      await activeProvider.send(job.data);
    } catch (primaryErr) {
      // Automatic 1-hop failover to another eligible WA device in pool if available
      if (job.data.channel === "whatsapp" && selectedDeviceId) {
        const failover = await selectWaDeviceForJob({
          projectId: job.data.projectId,
          priority: jobPriority,
          redis: getRedisConnection(),
          excludeIds: [selectedDeviceId]
        });
        if (failover.mode === "selected") {
          console.warn(
            `[WA Worker] Failover job ${jobId} dari device ${selectedDeviceId} ke ${failover.device.name} (${failover.device.id})`
          );
          selectedDeviceId = failover.device.id;
          selectedDeviceQuota = {
            maxPerHour: failover.device.maxPerHour,
            maxPerDay: failover.device.maxPerDay
          };
          const failoverAdapter = new WahaWhatsAppAdapter({
            baseUrl: failover.device.baseUrl,
            apiKey: failover.device.apiKey,
            sessionName: failover.device.sessionName
          });
          await failoverAdapter.send(job.data);
        } else {
          throw primaryErr;
        }
      } else {
        throw primaryErr;
      }
    }

    if (selectedDeviceId && selectedDeviceQuota) {
      await Promise.all([
        consumeDeviceQuota(
          getRedisConnection(),
          selectedDeviceId,
          selectedDeviceQuota.maxPerHour,
          selectedDeviceQuota.maxPerDay
        ),
        prisma.waDevice.update({
          where: { id: selectedDeviceId },
          data: { lastUsedAt: new Date() }
        })
      ]);
    }

    await prisma.notificationLog.update({
      where: { id: jobId },
      data: {
        status: "sent",
        sentAt: new Date(),
        errorMessage: null,
        ...(selectedDeviceId ? { waDeviceId: selectedDeviceId } : {})
      }
    });

    // Non-blocking outbound webhook callback (never changes primary 'sent' status)
    void webhookService.dispatchForJob({
      jobId,
      projectId: job.data.projectId,
      channel: job.data.channel,
      recipient: job.data.recipient,
      status: "sent",
      attempts: attemptNumber,
      errorMessage: null
    });

    if (delayRange && (delayRange.minMs > 0 || delayRange.maxMs > 0)) {
      const delayMs = computeRandomDelayMs(delayRange.minMs, delayRange.maxMs);
      console.log(`[WA Worker] Delay ${delayMs}ms setelah job ${jobId}`);
      await sleep(delayMs);
    }
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    const maxAttempts = job.opts.attempts ?? 3;
    const isFinalAttempt = attemptNumber >= maxAttempts;

    await prisma.notificationLog.update({
      where: { id: jobId },
      data: {
        status: isFinalAttempt ? "failed" : "queued",
        errorMessage: reason.slice(0, 1000)
      }
    });

    if (isFinalAttempt) {
      await getDeadLetterQueue().add("dead-letter", {
        ...job.data,
        failedReason: reason
      });

      void webhookService.dispatchForJob({
        jobId,
        projectId: job.data.projectId,
        channel: job.data.channel,
        recipient: job.data.recipient,
        status: "failed",
        attempts: attemptNumber,
        errorMessage: reason.slice(0, 1000)
      });
    }

    throw err;
  }
}

export function startNotificationWorkers() {
  const env = getEnv();
  const wahaAdapter = new WahaWhatsAppAdapter();
  const smtpAdapter = new SmtpEmailAdapter();

  // WhatsApp Worker: concurrency = 1 + jeda acak + kuota jam/hari agar aman dari deteksi spam WA
  const whatsappWorker = new Worker<NotificationPayload>(
    WHATSAPP_QUEUE_NAME,
    async (job, token) =>
      processJob(
        job,
        wahaAdapter,
        {
          minMs: env.WAHA_MIN_DELAY_MS,
          maxMs: env.WAHA_MAX_DELAY_MS
        },
        token
      ),
    {
      connection: createBullMqConnection(),
      concurrency: 1
    }
  );

  // Email Worker: concurrency = 5 untuk pengiriman SMTP Relay paralel (+ repeatable cleanup job)
  const emailWorker = new Worker<NotificationPayload>(
    EMAIL_QUEUE_NAME,
    async (job) => {
      if (job.name === PAYLOAD_CLEANUP_JOB_NAME) {
        const retentionDays = env.LOG_PAYLOAD_RETENTION_DAYS;
        const cutoff = new Date(Date.now() - retentionDays * 24 * 60 * 60 * 1000);
        const result = await prisma.notificationLog.updateMany({
          where: {
            status: { in: ["sent", "failed"] },
            createdAt: { lt: cutoff },
            payloadJson: { not: Prisma.DbNull }
          },
          data: {
            payloadJson: Prisma.DbNull
          }
        });
        console.info(
          `[Worker Cleanup] Membersihkan payload_json pada ${result.count} log (> ${retentionDays} hari).`
        );
        return;
      }
      return processJob(job, smtpAdapter);
    },
    {
      connection: createBullMqConnection(),
      concurrency: 5
    }
  );

  // Daftarkan repeatable job harian untuk mengosongkan payload_json lama
  void getEmailQueue()
    .add(
      PAYLOAD_CLEANUP_JOB_NAME,
      {} as NotificationPayload,
      {
        repeat: { pattern: "0 3 * * *" },
        jobId: PAYLOAD_CLEANUP_JOB_NAME,
        removeOnComplete: true,
        removeOnFail: 10
      }
    )
    .catch((err) => {
      console.error("[Worker Cleanup] Gagal mendaftarkan repeatable job:", err);
    });

  whatsappWorker.on("failed", (job, err) => {
    console.error(`[WA Worker] Job ${job?.id} gagal (attempt ${job?.attemptsMade}): ${err.message}`);
  });

  emailWorker.on("failed", (job, err) => {
    console.error(`[Email Worker] Job ${job?.id} gagal (attempt ${job?.attemptsMade}): ${err.message}`);
  });

  // Pemantau kesehatan WAHA tiap 5 menit: kirim email alert jika sesi terputus (cooldown 30 menit)
  let lastAlertAt = 0;
  const ALERT_COOLDOWN_MS = 30 * 60 * 1000;
  const healthTimer = setInterval(async () => {
    const health = await wahaAdapter.checkHealth();
    if (!health.healthy && env.ADMIN_ALERT_EMAIL) {
      const now = Date.now();
      if (now - lastAlertAt > ALERT_COOLDOWN_MS) {
        lastAlertAt = now;
        try {
          await smtpAdapter.send({
            jobId: `waha-alert-${now}`,
            projectId: "system",
            channel: "email",
            recipient: env.ADMIN_ALERT_EMAIL,
            subject: "[ALERT] Sesi WhatsApp (WAHA) Terputus",
            message: `Status sesi WAHA saat ini: ${health.status}. Segera buka Admin Console (/admin) untuk memindai ulang QR WhatsApp.`
          });
          console.warn(`[WAHA Monitor] Alert terkirim ke ${env.ADMIN_ALERT_EMAIL} (status: ${health.status})`);
        } catch (alertErr) {
          console.error("[WAHA Monitor] Gagal mengirim alert email:", alertErr);
        }
      }
    }
  }, 5 * 60 * 1000);

  return {
    whatsappWorker,
    emailWorker,
    stop: async () => {
      clearInterval(healthTimer);
      await Promise.all([whatsappWorker.close(), emailWorker.close()]);
    }
  };
}
