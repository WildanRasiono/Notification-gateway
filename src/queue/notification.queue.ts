import { Queue } from "bullmq";
import { createBullMqConnection } from "../db/redis";
import { ChannelType, NotificationPayload } from "../core/interfaces/notification-provider";

export const WHATSAPP_QUEUE_NAME = "notifications-whatsapp";
export const EMAIL_QUEUE_NAME = "notifications-email";
export const DEAD_LETTER_QUEUE_NAME = "notifications-dlq";

let whatsappQueue: Queue<NotificationPayload> | null = null;
let emailQueue: Queue<NotificationPayload> | null = null;
let dlqQueue: Queue<NotificationPayload & { failedReason: string }> | null = null;

const defaultJobOptions = {
  attempts: 3,
  backoff: {
    type: "exponential" as const,
    delay: 10_000 // 10s -> 20s -> 40s (atau kelipatan eksponensial)
  },
  removeOnComplete: { count: 1000 },
  removeOnFail: { count: 500 }
};

export function getWhatsappQueue(): Queue<NotificationPayload> {
  if (!whatsappQueue) {
    whatsappQueue = new Queue<NotificationPayload>(WHATSAPP_QUEUE_NAME, {
      connection: createBullMqConnection(),
      defaultJobOptions
    });
  }
  return whatsappQueue;
}

export function getEmailQueue(): Queue<NotificationPayload> {
  if (!emailQueue) {
    emailQueue = new Queue<NotificationPayload>(EMAIL_QUEUE_NAME, {
      connection: createBullMqConnection(),
      defaultJobOptions
    });
  }
  return emailQueue;
}

export function getDeadLetterQueue(): Queue<NotificationPayload & { failedReason: string }> {
  if (!dlqQueue) {
    dlqQueue = new Queue<NotificationPayload & { failedReason: string }>(
      DEAD_LETTER_QUEUE_NAME,
      {
        connection: createBullMqConnection(),
        defaultJobOptions: {
          removeOnComplete: false,
          removeOnFail: false
        }
      }
    );
  }
  return dlqQueue;
}

export async function enqueueNotificationJob(
  payload: NotificationPayload,
  options?: { delayMs?: number }
): Promise<void> {
  const delay = options?.delayMs && options.delayMs > 0 ? options.delayMs : undefined;
  const jobOptions = delay !== undefined ? { jobId: payload.jobId, delay } : { jobId: payload.jobId };

  if (payload.channel === "whatsapp") {
    await getWhatsappQueue().add("send-whatsapp", payload, jobOptions);
  } else {
    await getEmailQueue().add("send-email", payload, jobOptions);
  }
}

export async function removeNotificationJob(
  channel: ChannelType,
  jobId: string
): Promise<boolean> {
  const queue = channel === "whatsapp" ? getWhatsappQueue() : getEmailQueue();
  const job = await queue.getJob(jobId);
  if (!job) {
    return false;
  }
  await job.remove();
  return true;
}
