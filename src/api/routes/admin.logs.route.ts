import { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../../db/prisma";
import { getRedisConnection } from "../../db/redis";
import { IdempotencyService } from "../../core/services/idempotency.service";
import { NotificationInputError, NotificationService } from "../../core/services/notification.service";
import { NotificationAttachment } from "../../core/interfaces/notification-provider";
import { normalizeWhatsAppRecipient } from "../../core/utils/phone";
import { enqueueNotificationJob, removeNotificationJob } from "../../queue/notification.queue";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const logsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  project_id: z.string().uuid().optional(),
  channel: z.enum(["whatsapp", "email"]).optional(),
  status: z.enum(["queued", "processing", "sent", "failed", "scheduled", "cancelled"]).optional(),
  recipient: z.string().trim().max(255).optional()
});

const attachmentSchema = z.object({
  url: z.string().url("URL attachment tidak valid"),
  filename: z.string().trim().min(1, "Filename attachment wajib diisi").max(255),
  mimetype: z.string().trim().min(1, "Mimetype attachment wajib diisi").max(120)
});

const variablesSchema = z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]));

const testSendSchema = z
  .discriminatedUnion("channel", [
    z.object({
      project_id: z.string().uuid("project_id harus berupa UUID valid"),
      channel: z.literal("whatsapp"),
      recipient: z.string().min(8, "Nomor WhatsApp atau ID grup tidak valid"),
      message: z.string().min(1, "Pesan tidak boleh kosong").max(4096).optional(),
      template_slug: z.string().trim().min(1).max(80).optional(),
      variables: variablesSchema.optional(),
      attachment: attachmentSchema.optional(),
      schedule_at: z.string().trim().min(1).optional()
    }),
    z.object({
      project_id: z.string().uuid("project_id harus berupa UUID valid"),
      channel: z.literal("email"),
      recipient: z.string().email("Alamat email tidak valid"),
      subject: z.string().min(1, "Subject email wajib diisi").max(255).optional(),
      message: z.string().min(1, "Pesan tidak boleh kosong").max(20000).optional(),
      html: z.string().max(50000).optional(),
      template_slug: z.string().trim().min(1).max(80).optional(),
      variables: variablesSchema.optional(),
      attachment: attachmentSchema.optional(),
      schedule_at: z.string().trim().min(1).optional()
    })
  ])
  .superRefine((val, ctx) => {
    if (!val.template_slug && !val.message) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["message"],
        message: "Pesan tidak boleh kosong jika template_slug tidak diisi"
      });
    }
    if (val.channel === "email" && !val.template_slug && !val.subject) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subject"],
        message: "Subject email wajib diisi jika template_slug tidak diisi"
      });
    }
  });

export async function registerAdminLogsRoutes(app: FastifyInstance): Promise<void> {
  const idempotencyService = new IdempotencyService(getRedisConnection());
  const notificationService = new NotificationService(idempotencyService);

  // 6. GET /api/admin/logs
  app.get("/api/admin/logs", async (request, reply) => {
    const parsed = logsQuerySchema.safeParse(request.query);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const { page, limit, project_id, channel, status, recipient } = parsed.data;
    const where: Record<string, unknown> = {};
    if (project_id) where.projectId = project_id;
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
        take: limit,
        include: {
          project: { select: { id: true, name: true } }
        }
      })
    ]);

    return reply.code(200).send({
      data: items.map((log) => ({
        id: log.id,
        project_id: log.projectId,
        project_name: log.project.name,
        channel: log.channel,
        provider: log.provider,
        recipient: log.recipient,
        subject: log.subject,
        message_preview: log.messagePreview,
        status: log.status,
        webhook_status: log.webhookStatus,
        attempts: log.attempts,
        error_message: log.errorMessage,
        template_slug: log.templateSlug,
        scheduled_at: log.scheduledAt ? log.scheduledAt.toISOString() : null,
        created_at: log.createdAt.toISOString(),
        sent_at: log.sentAt ? log.sentAt.toISOString() : null
      })),
      pagination: {
        page,
        limit,
        total,
        total_pages: Math.max(1, Math.ceil(total / limit))
      }
    });
  });

  // 7. POST /api/admin/logs/:id/retry
  app.post<{ Params: { id: string } }>("/api/admin/logs/:id/retry", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID log harus UUID valid." }
      });
    }
    const log = await prisma.notificationLog.findUnique({
      where: { id: request.params.id }
    });

    if (!log) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Log notifikasi tidak ditemukan." }
      });
    }

    if (log.status !== "failed") {
      return reply.code(400).send({
        error: {
          code: "INVALID_RETRY_STATE",
          message: `Hanya log berstatus 'failed' yang dapat di-retry (status saat ini: '${log.status}').`
        }
      });
    }

    const savedPayload =
      log.payloadJson && typeof log.payloadJson === "object" && !Array.isArray(log.payloadJson)
        ? (log.payloadJson as Record<string, unknown>)
        : null;

    const message =
      typeof savedPayload?.message === "string" && savedPayload.message.length > 0
        ? savedPayload.message
        : log.messagePreview;
    const subject =
      typeof savedPayload?.subject === "string"
        ? savedPayload.subject
        : log.subject ?? undefined;
    const html = typeof savedPayload?.html === "string" ? savedPayload.html : undefined;

    let attachment: NotificationAttachment | undefined;
    const rawAtt = savedPayload?.attachment;
    if (rawAtt && typeof rawAtt === "object" && !Array.isArray(rawAtt)) {
      const attObj = rawAtt as Record<string, unknown>;
      if (
        typeof attObj.url === "string" &&
        typeof attObj.filename === "string" &&
        typeof attObj.mimetype === "string"
      ) {
        attachment = {
          url: attObj.url,
          filename: attObj.filename,
          mimetype: attObj.mimetype
        };
      }
    }

    await prisma.notificationLog.update({
      where: { id: log.id },
      data: {
        status: "queued",
        errorMessage: null,
        webhookStatus: "none"
      }
    });

    await removeNotificationJob(log.channel, log.id);

    await enqueueNotificationJob({
      jobId: log.id,
      projectId: log.projectId,
      channel: log.channel,
      recipient: log.recipient,
      subject,
      message,
      html,
      attachment
    });

    return reply.code(202).send({
      job_id: log.id,
      status: "queued",
      channel: log.channel
    });
  });

  // 7b. POST /api/admin/logs/:job_id/cancel
  app.post<{ Params: { job_id: string } }>("/api/admin/logs/:job_id/cancel", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.job_id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format job_id harus UUID valid." }
      });
    }
    const log = await prisma.notificationLog.findUnique({
      where: { id: request.params.job_id }
    });

    if (!log) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Log notifikasi tidak ditemukan." }
      });
    }

    if (log.status !== "scheduled") {
      return reply.code(400).send({
        error: {
          code: "INVALID_CANCEL_STATE",
          message: `Hanya log berstatus 'scheduled' yang dapat dibatalkan (status saat ini: '${log.status}').`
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
  });

  // 8. POST /api/admin/test-send
  app.post("/api/admin/test-send", async (request, reply) => {
    const parsed = testSendSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const data = parsed.data;
    const project = await prisma.project.findUnique({ where: { id: data.project_id } });
    if (!project || !project.isActive) {
      return reply.code(404).send({
        error: { code: "PROJECT_NOT_FOUND", message: "Project tidak ditemukan atau tidak aktif." }
      });
    }

    let recipient = data.recipient.trim();
    if (data.channel === "whatsapp") {
      const normalized = normalizeWhatsAppRecipient(recipient);
      if (!normalized) {
        return reply.code(400).send({
          error: {
            code: "INVALID_PHONE_NUMBER",
            message:
              "Penerima WhatsApp harus berupa nomor 10-15 digit (mis. 6281234567890) atau ID grup (@g.us)."
          }
        });
      }
      recipient = normalized.recipient;
    }

    try {
      const result = await notificationService.enqueue({
        projectId: project.id,
        channel: data.channel,
        recipient,
        subject: data.channel === "email" ? data.subject : undefined,
        message: data.message,
        html: data.channel === "email" ? data.html : undefined,
        templateSlug: data.template_slug,
        variables: data.variables,
        attachment: data.attachment,
        scheduleAt: data.schedule_at
      });

      return reply.code(202).send({
        job_id: result.jobId,
        status: result.status,
        channel: result.channel,
        ...(result.scheduledAt ? { scheduled_at: result.scheduledAt } : {})
      });
    } catch (err) {
      if (err instanceof NotificationInputError) {
        const statusCode = err.code === "TEMPLATE_NOT_FOUND" ? 404 : 400;
        return reply.code(statusCode).send({
          error: { code: err.code, message: err.message }
        });
      }
      throw err;
    }
  });
}
