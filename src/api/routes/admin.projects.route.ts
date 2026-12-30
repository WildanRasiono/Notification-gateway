import { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../../db/prisma";
import { generateApiKey } from "../../core/utils/crypto";
import { CryptoService } from "../../core/services/crypto.service";
import { validateWebhookUrlSync } from "../../core/services/webhook.service";
import { validateSmtpHost } from "../../core/services/ssrf.service";
import { isValidTimeHHMM, isValidTimezone } from "../../core/services/quiet-hours.service";
import { SmtpEmailAdapter } from "../../adapters/email/smtp.adapter";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function isValidUuid(id: string): boolean {
  return UUID_REGEX.test(id);
}

const optionalEmailSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? null : val),
  z.string().trim().email("Format smtp_from_email tidak valid").max(255).nullable().optional()
);

const smtpFieldsSchema = {
  smtp_host: z.string().trim().max(255).nullable().optional(),
  smtp_port: z.coerce.number().int().min(1).max(65535).nullable().optional(),
  smtp_secure: z.boolean().optional(),
  smtp_user: z.string().trim().max(255).nullable().optional(),
  smtp_pass: z.string().max(500).nullable().optional(),
  smtp_from_name: z.string().trim().max(120).nullable().optional(),
  smtp_from_email: optionalEmailSchema
};

const quietHoursFieldsSchema = {
  quiet_hours_enabled: z.boolean().optional(),
  quiet_hours_start: z
    .string()
    .trim()
    .refine((v) => isValidTimeHHMM(v), "Format quiet_hours_start harus HH:MM (mis. 08:00)")
    .optional(),
  quiet_hours_end: z
    .string()
    .trim()
    .refine((v) => isValidTimeHHMM(v), "Format quiet_hours_end harus HH:MM (mis. 20:00)")
    .optional(),
  quiet_hours_tz: z
    .string()
    .trim()
    .max(64)
    .refine((v) => isValidTimezone(v), "Timezone IANA tidak valid (mis. Asia/Jakarta)")
    .optional()
};

const createProjectSchema = z.object({
  name: z.string().trim().min(2, "Nama project minimal 2 karakter").max(100),
  rate_limit_per_min: z.coerce.number().int().min(1).max(10000).default(30),
  webhook_url: z.string().trim().max(500).nullable().optional(),
  ...smtpFieldsSchema,
  ...quietHoursFieldsSchema
});

const updateProjectSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  rate_limit_per_min: z.coerce.number().int().min(1).max(10000).optional(),
  is_active: z.boolean().optional(),
  webhook_url: z.string().trim().max(500).nullable().optional(),
  ...smtpFieldsSchema,
  ...quietHoursFieldsSchema
});

const testSmtpSchema = z
  .object({
    smtp_host: z.string().trim().max(255).optional(),
    smtp_port: z.coerce.number().int().min(1).max(65535).optional(),
    smtp_secure: z.boolean().optional(),
    smtp_user: z.string().trim().max(255).optional(),
    smtp_pass: z.string().max(500).optional()
  })
  .optional();

export async function registerAdminProjectsRoutes(app: FastifyInstance): Promise<void> {
  const cryptoService = new CryptoService();

  // 1. GET /api/admin/projects
  app.get("/api/admin/projects", async (_request, reply) => {
    const projects = await prisma.project.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        name: true,
        apiKeyPrefix: true,
        rateLimitPerMin: true,
        isActive: true,
        webhookUrl: true,
        webhookSecretEnc: true,
        smtpHost: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { logs: true } }
      }
    });

    return reply.code(200).send({
      data: projects.map((p) => ({
        id: p.id,
        name: p.name,
        api_key_prefix: p.apiKeyPrefix,
        rate_limit_per_min: p.rateLimitPerMin,
        is_active: p.isActive,
        webhook_url: p.webhookUrl,
        has_webhook_secret: Boolean(p.webhookSecretEnc),
        has_custom_smtp: Boolean(p.smtpHost),
        total_logs: p._count.logs,
        created_at: p.createdAt.toISOString(),
        updated_at: p.updatedAt.toISOString()
      }))
    });
  });

  // 1b. GET /api/admin/projects/:id
  app.get<{ Params: { id: string } }>("/api/admin/projects/:id", async (request, reply) => {
    if (!isValidUuid(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
      });
    }
    const project = await prisma.project.findUnique({
      where: { id: request.params.id },
      select: {
        id: true,
        name: true,
        apiKeyPrefix: true,
        rateLimitPerMin: true,
        isActive: true,
        webhookUrl: true,
        webhookSecretEnc: true,
        smtpHost: true,
        smtpPort: true,
        smtpSecure: true,
        smtpUser: true,
        smtpPassEnc: true,
        smtpFromName: true,
        smtpFromEmail: true,
        quietHoursEnabled: true,
        quietHoursStart: true,
        quietHoursEnd: true,
        quietHoursTz: true,
        createdAt: true,
        updatedAt: true,
        _count: { select: { logs: true } }
      }
    });

    if (!project) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
      });
    }

    return reply.code(200).send({
      id: project.id,
      name: project.name,
      api_key_prefix: project.apiKeyPrefix,
      rate_limit_per_min: project.rateLimitPerMin,
      is_active: project.isActive,
      webhook_url: project.webhookUrl,
      has_webhook_secret: Boolean(project.webhookSecretEnc),
      has_custom_smtp: Boolean(project.smtpHost),
      smtp_host: project.smtpHost,
      smtp_port: project.smtpPort,
      smtp_secure: project.smtpSecure,
      smtp_user: project.smtpUser,
      smtp_from_name: project.smtpFromName,
      smtp_from_email: project.smtpFromEmail,
      has_smtp_pass: Boolean(project.smtpPassEnc),
      quiet_hours_enabled: project.quietHoursEnabled,
      quiet_hours_start: project.quietHoursStart,
      quiet_hours_end: project.quietHoursEnd,
      quiet_hours_tz: project.quietHoursTz,
      total_logs: project._count.logs,
      created_at: project.createdAt.toISOString(),
      updated_at: project.updatedAt.toISOString()
    });
  });

  // 2. POST /api/admin/projects
  app.post("/api/admin/projects", async (request, reply) => {
    const parsed = createProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const { name, rate_limit_per_min } = parsed.data;
    const rawWebhookUrl = parsed.data.webhook_url?.trim() || null;
    const smtpHost = parsed.data.smtp_host?.trim() || null;

    if (smtpHost) {
      const smtpCheck = await validateSmtpHost(smtpHost);
      if (!smtpCheck.valid) {
        return reply.code(400).send({
          error: { code: "INVALID_SMTP_HOST", message: smtpCheck.reason }
        });
      }
    }

    let webhookSecretPlain: string | null = null;
    let webhookSecretEnc: string | null = null;

    if (rawWebhookUrl) {
      const check = validateWebhookUrlSync(rawWebhookUrl);
      if (!check.valid) {
        return reply.code(400).send({
          error: { code: "INVALID_WEBHOOK_URL", message: check.reason }
        });
      }
      webhookSecretPlain = CryptoService.generateWebhookSecret();
      webhookSecretEnc = cryptoService.encrypt(webhookSecretPlain);
    }

    const smtpPassEnc =
      smtpHost && parsed.data.smtp_pass ? cryptoService.encrypt(parsed.data.smtp_pass) : null;

    const { rawKey, keyPrefix, keyHash } = generateApiKey();

    const project = await prisma.project.create({
      data: {
        name,
        apiKeyPrefix: keyPrefix,
        apiKeyHash: keyHash,
        rateLimitPerMin: rate_limit_per_min,
        webhookUrl: rawWebhookUrl,
        webhookSecretEnc,
        smtpHost,
        smtpPort: smtpHost ? (parsed.data.smtp_port ?? null) : null,
        smtpSecure: smtpHost ? (parsed.data.smtp_secure ?? false) : false,
        smtpUser: smtpHost ? (parsed.data.smtp_user?.trim() || null) : null,
        smtpPassEnc,
        smtpFromName: smtpHost ? (parsed.data.smtp_from_name?.trim() || null) : null,
        smtpFromEmail: smtpHost ? (parsed.data.smtp_from_email?.trim() || null) : null,
        quietHoursEnabled: parsed.data.quiet_hours_enabled ?? false,
        quietHoursStart: parsed.data.quiet_hours_start ?? "08:00",
        quietHoursEnd: parsed.data.quiet_hours_end ?? "20:00",
        quietHoursTz: parsed.data.quiet_hours_tz ?? "Asia/Jakarta"
      }
    });

    return reply.code(201).send({
      id: project.id,
      name: project.name,
      api_key_prefix: project.apiKeyPrefix,
      api_key: rawKey,
      rate_limit_per_min: project.rateLimitPerMin,
      is_active: project.isActive,
      webhook_url: project.webhookUrl,
      webhook_secret: webhookSecretPlain,
      has_custom_smtp: Boolean(project.smtpHost),
      created_at: project.createdAt.toISOString()
    });
  });

  // 3. PATCH /api/admin/projects/:id
  app.patch<{ Params: { id: string } }>("/api/admin/projects/:id", async (request, reply) => {
    if (!isValidUuid(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
      });
    }
    const parsed = updateProjectSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const existing = await prisma.project.findUnique({ where: { id: request.params.id } });
    if (!existing) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
      });
    }

    const updateData: {
      name?: string;
      rateLimitPerMin?: number;
      isActive?: boolean;
      webhookUrl?: string | null;
      webhookSecretEnc?: string | null;
      smtpHost?: string | null;
      smtpPort?: number | null;
      smtpSecure?: boolean;
      smtpUser?: string | null;
      smtpPassEnc?: string | null;
      smtpFromName?: string | null;
      smtpFromEmail?: string | null;
      quietHoursEnabled?: boolean;
      quietHoursStart?: string;
      quietHoursEnd?: string;
      quietHoursTz?: string;
    } = {};

    if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
    if (parsed.data.rate_limit_per_min !== undefined) {
      updateData.rateLimitPerMin = parsed.data.rate_limit_per_min;
    }
    if (parsed.data.is_active !== undefined) updateData.isActive = parsed.data.is_active;

    let newWebhookSecret: string | null = null;
    if (parsed.data.webhook_url !== undefined) {
      const normalizedUrl = parsed.data.webhook_url?.trim() || null;
      if (normalizedUrl === null) {
        updateData.webhookUrl = null;
        updateData.webhookSecretEnc = null;
      } else {
        const check = validateWebhookUrlSync(normalizedUrl);
        if (!check.valid) {
          return reply.code(400).send({
            error: { code: "INVALID_WEBHOOK_URL", message: check.reason }
          });
        }
        updateData.webhookUrl = normalizedUrl;
        if (!existing.webhookSecretEnc) {
          newWebhookSecret = CryptoService.generateWebhookSecret();
          updateData.webhookSecretEnc = cryptoService.encrypt(newWebhookSecret);
        }
      }
    }

    let clearingSmtp = false;
    if (parsed.data.smtp_host !== undefined) {
      const normalizedSmtpHost = parsed.data.smtp_host?.trim() || null;
      if (normalizedSmtpHost === null) {
        clearingSmtp = true;
        updateData.smtpHost = null;
        updateData.smtpPort = null;
        updateData.smtpSecure = false;
        updateData.smtpUser = null;
        updateData.smtpPassEnc = null;
        updateData.smtpFromName = null;
        updateData.smtpFromEmail = null;
      } else {
        const smtpCheck = await validateSmtpHost(normalizedSmtpHost);
        if (!smtpCheck.valid) {
          return reply.code(400).send({
            error: { code: "INVALID_SMTP_HOST", message: smtpCheck.reason }
          });
        }
        updateData.smtpHost = normalizedSmtpHost;
      }
    }

    if (!clearingSmtp) {
      if (parsed.data.smtp_port !== undefined) updateData.smtpPort = parsed.data.smtp_port ?? null;
      if (parsed.data.smtp_secure !== undefined) updateData.smtpSecure = parsed.data.smtp_secure;
      if (parsed.data.smtp_user !== undefined) {
        updateData.smtpUser = parsed.data.smtp_user?.trim() || null;
      }
      if (parsed.data.smtp_pass !== undefined && parsed.data.smtp_pass !== null && parsed.data.smtp_pass !== "") {
        updateData.smtpPassEnc = cryptoService.encrypt(parsed.data.smtp_pass);
      }
      if (parsed.data.smtp_from_name !== undefined) {
        updateData.smtpFromName = parsed.data.smtp_from_name?.trim() || null;
      }
      if (parsed.data.smtp_from_email !== undefined) {
        updateData.smtpFromEmail = parsed.data.smtp_from_email?.trim() || null;
      }
    }

    if (parsed.data.quiet_hours_enabled !== undefined) {
      updateData.quietHoursEnabled = parsed.data.quiet_hours_enabled;
    }
    if (parsed.data.quiet_hours_start !== undefined) {
      updateData.quietHoursStart = parsed.data.quiet_hours_start;
    }
    if (parsed.data.quiet_hours_end !== undefined) {
      updateData.quietHoursEnd = parsed.data.quiet_hours_end;
    }
    if (parsed.data.quiet_hours_tz !== undefined) {
      updateData.quietHoursTz = parsed.data.quiet_hours_tz;
    }

    const updated = await prisma.project.update({
      where: { id: request.params.id },
      data: updateData
    });

    return reply.code(200).send({
      id: updated.id,
      name: updated.name,
      api_key_prefix: updated.apiKeyPrefix,
      rate_limit_per_min: updated.rateLimitPerMin,
      is_active: updated.isActive,
      webhook_url: updated.webhookUrl,
      has_webhook_secret: Boolean(updated.webhookSecretEnc),
      has_custom_smtp: Boolean(updated.smtpHost),
      quiet_hours_enabled: updated.quietHoursEnabled,
      quiet_hours_start: updated.quietHoursStart,
      quiet_hours_end: updated.quietHoursEnd,
      quiet_hours_tz: updated.quietHoursTz,
      ...(newWebhookSecret ? { webhook_secret: newWebhookSecret } : {}),
      updated_at: updated.updatedAt.toISOString()
    });
  });

  // 4. DELETE /api/admin/projects/:id (soft-deactivate if logs exist, otherwise delete)
  app.delete<{ Params: { id: string } }>("/api/admin/projects/:id", async (request, reply) => {
    if (!isValidUuid(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
      });
    }
    const existing = await prisma.project.findUnique({
      where: { id: request.params.id },
      include: { _count: { select: { logs: true } } }
    });
    if (!existing) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
      });
    }

    if (existing._count.logs > 0) {
      await prisma.project.update({
        where: { id: request.params.id },
        data: { isActive: false }
      });
      return reply.code(200).send({
        id: existing.id,
        deleted: false,
        deactivated: true,
        message: "Project dinonaktifkan karena memiliki riwayat log."
      });
    }

    await prisma.project.delete({ where: { id: request.params.id } });
    return reply.code(200).send({ id: existing.id, deleted: true });
  });

  // 5. POST /api/admin/projects/:id/rotate-key
  app.post<{ Params: { id: string } }>("/api/admin/projects/:id/rotate-key", async (request, reply) => {
    if (!isValidUuid(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
      });
    }
    const existing = await prisma.project.findUnique({ where: { id: request.params.id } });
    if (!existing) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
      });
    }

    const { rawKey, keyPrefix, keyHash } = generateApiKey();
    let newWebhookSecret: string | null = null;
    let webhookSecretEnc = existing.webhookSecretEnc;

    if (existing.webhookUrl) {
      newWebhookSecret = CryptoService.generateWebhookSecret();
      webhookSecretEnc = cryptoService.encrypt(newWebhookSecret);
    }

    const updated = await prisma.project.update({
      where: { id: request.params.id },
      data: {
        apiKeyPrefix: keyPrefix,
        apiKeyHash: keyHash,
        webhookSecretEnc
      }
    });

    return reply.code(200).send({
      id: updated.id,
      name: updated.name,
      api_key_prefix: updated.apiKeyPrefix,
      api_key: rawKey,
      ...(newWebhookSecret ? { webhook_secret: newWebhookSecret } : {}),
      updated_at: updated.updatedAt.toISOString()
    });
  });

  // 6. POST /api/admin/projects/:id/test-smtp
  app.post<{ Params: { id: string } }>("/api/admin/projects/:id/test-smtp", async (request, reply) => {
    if (!isValidUuid(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
      });
    }
    const parsed = testSmtpSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const project = await prisma.project.findUnique({ where: { id: request.params.id } });
    if (!project) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
      });
    }

    const overrides = parsed.data;
    const host = overrides?.smtp_host?.trim() || project.smtpHost;
    if (!host) {
      return reply.code(400).send({
        error: { code: "SMTP_NOT_CONFIGURED", message: "SMTP host belum dikonfigurasi untuk project ini." }
      });
    }

    const secure = overrides?.smtp_secure ?? project.smtpSecure ?? false;
    const port = overrides?.smtp_port ?? project.smtpPort ?? (secure ? 465 : 587);
    const user =
      overrides?.smtp_user !== undefined
        ? overrides.smtp_user.trim() || undefined
        : project.smtpUser ?? undefined;
    const pass =
      overrides?.smtp_pass !== undefined && overrides.smtp_pass !== ""
        ? overrides.smtp_pass
        : project.smtpPassEnc
          ? cryptoService.decrypt(project.smtpPassEnc)
          : undefined;

    try {
      await new SmtpEmailAdapter().verifyConnection({ host, port, secure, user, pass });
      return reply.code(200).send({ ok: true, message: "SMTP connection verified" });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal memverifikasi koneksi SMTP.";
      return reply.code(400).send({
        error: { code: "SMTP_VERIFICATION_FAILED", message }
      });
    }
  });
}
