import { FastifyInstance } from "fastify";
import { z } from "zod";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getRedisConnection } from "../../db/redis";
import { WahaWhatsAppAdapter } from "../../adapters/whatsapp/waha.adapter";
import { IdempotencyService } from "../../core/services/idempotency.service";
import {
  NotificationInputError,
  NotificationService
} from "../../core/services/notification.service";
import { validateAttachmentMetaSync } from "../../core/services/ssrf.service";
import { getWaQuotaSnapshot } from "../../core/services/wa-quota.service";
import { normalizeWhatsAppRecipient } from "../../core/utils/phone";
import { removeNotificationJob } from "../../queue/notification.queue";
import { apiKeyMiddleware } from "../middlewares/api-key.middleware";
import { rateLimitMiddleware } from "../middlewares/rate-limit.middleware";

const logsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  channel: z.enum(["whatsapp", "email"]).optional(),
  status: z.enum(["queued", "scheduled", "processing", "sent", "failed", "cancelled"]).optional(),
  recipient: z.string().trim().max(255).optional()
});

const attachmentSchema = z.object({
  url: z.string().min(1, "URL attachment wajib diisi"),
  filename: z.string().min(1, "Nama file attachment wajib diisi"),
  mimetype: z.string().min(1, "Mimetype attachment wajib diisi")
});

const sharedOptionalFields = {
  template_slug: z.string().trim().min(1).max(80).optional(),
  variables: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
  attachment: attachmentSchema.optional(),
  schedule_at: z.string().datetime({ offset: true, message: "schedule_at harus berupa ISO datetime" }).optional(),
  priority: z.enum(["high", "normal", "low"]).optional(),
  bypass_quiet_hours: z.boolean().optional()
};

const notifyBodySchema = z
  .discriminatedUnion("channel", [
    z.object({
      channel: z.literal("whatsapp"),
      recipient: z.string().min(8, "Nomor WhatsApp tidak valid"),
      message: z.string().min(1, "Pesan tidak boleh kosong").max(4096).optional(),
      ...sharedOptionalFields
    }),
    z.object({
      channel: z.literal("email"),
      recipient: z.string().email("Alamat email tidak valid"),
      subject: z.string().min(1, "Subject email wajib diisi").max(255).optional(),
      message: z.string().min(1, "Pesan tidak boleh kosong").max(20000).optional(),
      html: z.string().max(50000).optional(),
      ...sharedOptionalFields
    })
  ])
  .superRefine((data, ctx) => {
    if (!data.message && !data.template_slug) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["message"],
        message: "Salah satu dari message atau template_slug wajib diisi"
      });
    }
    if (data.channel === "email" && !data.template_slug && !data.subject) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subject"],
        message: "Subject email wajib diisi"
      });
    }
  });

export async function registerNotifyRoutes(app: FastifyInstance): Promise<void> {
  const idempotencyService = new IdempotencyService(getRedisConnection());
  const notificationService = new NotificationService(idempotencyService);

  app.post(
    "/api/v1/notify",
    {
      preHandler: [apiKeyMiddleware, rateLimitMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Kirim notifikasi WhatsApp atau Email secara asynchronous",
        headers: {
          type: "object",
          properties: {
            "x-api-key": { type: "string" },
            "idempotency-key": { type: "string", maxLength: 128 }
          }
        },
        body: {
          type: "object",
          required: ["channel", "recipient"],
          properties: {
            channel: { type: "string", enum: ["whatsapp", "email"] },
            recipient: { type: "string" },
            subject: { type: "string" },
            message: { type: "string" },
            html: { type: "string" },
            template_slug: { type: "string" },
            variables: { type: "object", additionalProperties: true },
            attachment: {
              type: "object",
              required: ["url", "filename", "mimetype"],
              properties: {
                url: { type: "string" },
                filename: { type: "string" },
                mimetype: { type: "string" }
              }
            },
            schedule_at: { type: "string" },
            priority: { type: "string", enum: ["high", "normal", "low"] },
            bypass_quiet_hours: { type: "boolean" }
          }
        },
        response: {
          202: {
            type: "object",
            properties: {
              job_id: { type: "string" },
              status: { type: "string", enum: ["queued", "scheduled", "duplicate_ignored"] },
              channel: { type: "string", enum: ["whatsapp", "email"] },
              priority: { type: "string", enum: ["high", "normal", "low"] },
              scheduled_at: { type: "string" }
            }
          },
          400: {
            type: "object",
            properties: {
              error: {
                type: "object",
                properties: {
                  code: { type: "string" },
                  message: { type: "string" }
                }
              }
            }
          }
        }
      }
    },
    async (request, reply) => {
      const parsed = notifyBodySchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const data = parsed.data;
      let recipient = data.recipient.trim();

      if (data.channel === "whatsapp") {
        const normalized = normalizeWhatsAppRecipient(recipient);
        if (!normalized) {
          return reply.code(400).send({
            error: {
              code: "INVALID_PHONE_NUMBER",
              message:
                "Nomor WhatsApp harus berupa 10-15 digit (mis. 6281234567890 atau 081234567890) atau ID grup (@g.us)."
            }
          });
        }
        recipient = normalized.recipient;
      }

      let normalizedAttachment = data.attachment;
      if (data.attachment) {
        const attCheck = validateAttachmentMetaSync(data.attachment);
        if (!attCheck.valid) {
          return reply.code(400).send({
            error: {
              code: "INVALID_ATTACHMENT",
              message: attCheck.reason
            }
          });
        }
        normalizedAttachment = {
          url: attCheck.url.toString(),
          filename: attCheck.filename,
          mimetype: attCheck.mimetype
        };
      }

      const rawIdempKey = request.headers["idempotency-key"];
      const idempotencyKey =
        typeof rawIdempKey === "string" && rawIdempKey.trim().length > 0
          ? rawIdempKey.trim().slice(0, 128)
          : undefined;

      try {
        const result = await notificationService.enqueue({
          projectId: request.project!.id,
          idempotencyKey,
          channel: data.channel,
          recipient,
          subject: data.channel === "email" ? data.subject : undefined,
          message: data.message,
          html: data.channel === "email" ? data.html : undefined,
          templateSlug: data.template_slug,
          variables: data.variables,
          attachment: normalizedAttachment,
          scheduleAt: data.schedule_at,
          priority: data.priority,
          bypassQuietHours: data.bypass_quiet_hours
        });

        return reply.code(202).send({
          job_id: result.jobId,
          status: result.status,
          channel: result.channel,
          ...(result.priority ? { priority: result.priority } : {}),
          ...(result.scheduledAt ? { scheduled_at: result.scheduledAt } : {})
        });
      } catch (err) {
        if (err instanceof NotificationInputError) {
          return reply.code(400).send({
            error: {
              code: err.code,
              message: err.message
            }
          });
        }
        throw err;
      }
    }
  );

  app.get<{ Params: { job_id: string } }>(
    "/api/v1/notify/:job_id",
    {
      preHandler: [apiKeyMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Cek status pengiriman notifikasi berdasarkan job_id",
        params: {
          type: "object",
          required: ["job_id"],
          properties: {
            job_id: { type: "string", format: "uuid" }
          }
        }
      }
    },
    async (request, reply) => {
      const log = await notificationService.getStatus(request.project!.id, request.params.job_id);
      if (!log) {
        return reply.code(404).send({
          error: {
            code: "NOT_FOUND",
            message: "Job notifikasi tidak ditemukan untuk project ini."
          }
        });
      }

      return reply.code(200).send({
        job_id: log.id,
        channel: log.channel,
        recipient: log.recipient,
        status: log.status,
        attempts: log.attempts,
        template_slug: log.templateSlug,
        scheduled_at: log.scheduledAt ? log.scheduledAt.toISOString() : null,
        created_at: log.createdAt.toISOString(),
        sent_at: log.sentAt ? log.sentAt.toISOString() : null,
        error_message: log.errorMessage
      });
    }
  );

  app.post<{ Params: { job_id: string } }>(
    "/api/v1/notify/:job_id/cancel",
    {
      preHandler: [apiKeyMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Batalkan notifikasi terjadwal berdasarkan job_id",
        params: {
          type: "object",
          required: ["job_id"],
          properties: {
            job_id: { type: "string", format: "uuid" }
          }
        }
      }
    },
    async (request, reply) => {
      const log = await prisma.notificationLog.findFirst({
        where: {
          id: request.params.job_id,
          projectId: request.project!.id
        }
      });

      if (!log) {
        return reply.code(404).send({
          error: {
            code: "NOT_FOUND",
            message: "Job notifikasi tidak ditemukan untuk project ini."
          }
        });
      }

      if (log.status !== "scheduled") {
        return reply.code(400).send({
          error: {
            code: "INVALID_CANCEL_STATE",
            message: `Hanya notifikasi berstatus 'scheduled' yang dapat dibatalkan (status saat ini: '${log.status}').`
          }
        });
      }

      await removeNotificationJob(log.channel, log.id);

      await prisma.notificationLog.update({
        where: { id: log.id },
        data: { status: "cancelled" }
      });

      return reply.code(200).send({
        job_id: log.id,
        status: "cancelled"
      });
    }
  );

  app.get(
    "/api/v1/logs",
    {
      preHandler: [apiKeyMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Daftar log notifikasi milik project terautentikasi",
        querystring: {
          type: "object",
          properties: {
            page: { type: "integer", minimum: 1, default: 1 },
            limit: { type: "integer", minimum: 1, maximum: 100, default: 20 },
            channel: { type: "string", enum: ["whatsapp", "email"] },
            status: {
              type: "string",
              enum: ["queued", "scheduled", "processing", "sent", "failed", "cancelled"]
            },
            recipient: { type: "string" }
          }
        }
      }
    },
    async (request, reply) => {
      const parsed = logsQuerySchema.safeParse(request.query);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const { page, limit, channel, status, recipient } = parsed.data;
      const where: Record<string, unknown> = {
        projectId: request.project!.id
      };
      if (channel) where.channel = channel;
      if (status) where.status = status;
      if (recipient) {
        where.recipient = { contains: recipient, mode: "insensitive" };
      }

      const [total, items] = await Promise.all([
        prisma.notificationLog.count({ where }),
        prisma.notificationLog.findMany({
          where,
          orderBy: { createdAt: "desc" },
          skip: (page - 1) * limit,
          take: limit
        })
      ]);

      return reply.code(200).send({
        data: items.map((log) => ({
          job_id: log.id,
          channel: log.channel,
          provider: log.provider,
          recipient: log.recipient,
          subject: log.subject,
          message_preview: log.messagePreview,
          status: log.status,
          priority: log.priority,
          attempts: log.attempts,
          template_slug: log.templateSlug,
          scheduled_at: log.scheduledAt ? log.scheduledAt.toISOString() : null,
          created_at: log.createdAt.toISOString(),
          sent_at: log.sentAt ? log.sentAt.toISOString() : null,
          error_message: log.errorMessage
        })),
        pagination: {
          page,
          limit,
          total,
          total_pages: Math.max(1, Math.ceil(total / limit))
        }
      });
    }
  );

  // Batch Enqueue (maks 50 item per request)
  const batchNotifySchema = z.object({
    items: z
      .array(z.record(z.string(), z.unknown()))
      .min(1, "Minimal 1 item notifikasi diperlukan")
      .max(50, "Maksimal 50 item per batch request")
  });

  app.post(
    "/api/v1/notify/batch",
    {
      preHandler: [apiKeyMiddleware, rateLimitMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Kirim hingga 50 notifikasi dalam 1 batch request secara asynchronous"
      }
    },
    async (request, reply) => {
      const outer = batchNotifySchema.safeParse(request.body);
      if (!outer.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: outer.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const results: Array<Record<string, unknown>> = [];
      let accepted = 0;
      let failed = 0;

      for (let idx = 0; idx < outer.data.items.length; idx++) {
        const rawItem = outer.data.items[idx];
        const itemIdempRaw =
          typeof rawItem.idempotency_key === "string" && rawItem.idempotency_key.trim().length > 0
            ? rawItem.idempotency_key.trim().slice(0, 128)
            : undefined;

        const parsedItem = notifyBodySchema.safeParse(rawItem);
        if (!parsedItem.success) {
          failed++;
          results.push({
            index: idx,
            ok: false,
            error: {
              code: "VALIDATION_ERROR",
              message: parsedItem.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
            }
          });
          continue;
        }

        const data = parsedItem.data;
        let recipient = data.recipient.trim();
        if (data.channel === "whatsapp") {
          const normalized = normalizeWhatsAppRecipient(recipient);
          if (!normalized) {
            failed++;
            results.push({
              index: idx,
              ok: false,
              error: {
                code: "INVALID_PHONE_NUMBER",
                message: "Nomor WhatsApp atau ID grup (@g.us) tidak valid."
              }
            });
            continue;
          }
          recipient = normalized.recipient;
        }

        let normalizedAttachment = data.attachment;
        if (data.attachment) {
          const attCheck = validateAttachmentMetaSync(data.attachment);
          if (!attCheck.valid) {
            failed++;
            results.push({
              index: idx,
              ok: false,
              error: {
                code: "INVALID_ATTACHMENT",
                message: attCheck.reason
              }
            });
            continue;
          }
          normalizedAttachment = {
            url: attCheck.url.toString(),
            filename: attCheck.filename,
            mimetype: attCheck.mimetype
          };
        }

        try {
          const enqueued = await notificationService.enqueue({
            projectId: request.project!.id,
            idempotencyKey: itemIdempRaw,
            channel: data.channel,
            recipient,
            subject: data.channel === "email" ? data.subject : undefined,
            message: data.message,
            html: data.channel === "email" ? data.html : undefined,
            templateSlug: data.template_slug,
            variables: data.variables,
            attachment: normalizedAttachment,
            scheduleAt: data.schedule_at,
            priority: data.priority,
            bypassQuietHours: data.bypass_quiet_hours
          });
          accepted++;
          results.push({
            index: idx,
            ok: true,
            job_id: enqueued.jobId,
            status: enqueued.status,
            channel: enqueued.channel,
            ...(enqueued.priority ? { priority: enqueued.priority } : {}),
            ...(enqueued.scheduledAt ? { scheduled_at: enqueued.scheduledAt } : {})
          });
        } catch (err) {
          failed++;
          const code = err instanceof NotificationInputError ? err.code : "ENQUEUE_ERROR";
          const message = err instanceof Error ? err.message : "Gagal memproses item batch.";
          results.push({
            index: idx,
            ok: false,
            error: { code, message }
          });
        }
      }

      return reply.code(202).send({
        total: outer.data.items.length,
        accepted,
        failed,
        results
      });
    }
  );

  // Safe read-only channel readiness status (zero tenant leakage)
  app.get(
    "/api/v1/status",
    {
      preHandler: [apiKeyMiddleware],
      schema: {
        tags: ["Notifications"],
        summary: "Cek kesiapan kanal WhatsApp & Email untuk client app (read-only)"
      }
    },
    async (_request, reply) => {
      const env = getEnv();
      const wahaAdapter = new WahaWhatsAppAdapter();
      const [wahaHealth, quota] = await Promise.all([
        wahaAdapter.checkHealth(),
        getWaQuotaSnapshot(getRedisConnection(), env.WAHA_MAX_PER_HOUR, env.WAHA_MAX_PER_DAY)
      ]);

      return reply.code(200).send({
        whatsapp: {
          status: wahaHealth.healthy ? "working" : "offline",
          quota
        },
        email: {
          status: "ready"
        }
      });
    }
  );
}
