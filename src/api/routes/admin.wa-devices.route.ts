import { FastifyInstance } from "fastify";
import { z } from "zod";
import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { getRedisConnection } from "../../db/redis";
import { CryptoService } from "../../core/services/crypto.service";
import {
  getDeviceQuotaSnapshot,
  validateWahaBaseUrl
} from "../../core/services/wa-device-pool.service";
import { WahaWhatsAppAdapter } from "../../adapters/whatsapp/waha.adapter";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const createDeviceSchema = z.object({
  name: z.string().trim().min(2, "Nama device minimal 2 karakter").max(100),
  base_url: z.string().trim().min(1, "base_url WAHA wajib diisi").max(255),
  api_key: z.string().min(1, "api_key WAHA wajib diisi").max(500),
  session_name: z.string().trim().min(1).max(80).default("default"),
  role: z.enum(["ALL", "INTERNAL", "CLIENT_POOL", "DEDICATED"]).default("ALL"),
  assigned_project_id: z.string().uuid().nullable().optional(),
  max_per_hour: z.coerce.number().int().min(0).max(10000).default(60),
  max_per_day: z.coerce.number().int().min(0).max(100000).default(500),
  status: z.enum(["active", "paused", "cooldown"]).default("active")
});

const updateDeviceSchema = z.object({
  name: z.string().trim().min(2).max(100).optional(),
  base_url: z.string().trim().min(1).max(255).optional(),
  api_key: z.string().min(1).max(500).optional(),
  session_name: z.string().trim().min(1).max(80).optional(),
  role: z.enum(["ALL", "INTERNAL", "CLIENT_POOL", "DEDICATED"]).optional(),
  assigned_project_id: z.string().uuid().nullable().optional(),
  max_per_hour: z.coerce.number().int().min(0).max(10000).optional(),
  max_per_day: z.coerce.number().int().min(0).max(100000).optional(),
  status: z.enum(["active", "paused", "cooldown"]).optional()
});

export async function registerAdminWaDevicesRoutes(app: FastifyInstance): Promise<void> {
  const cryptoService = new CryptoService();

  const buildAdapterForDevice = (dev: {
    baseUrl: string;
    apiKeyEnc: string;
    sessionName: string;
  }) =>
    new WahaWhatsAppAdapter({
      baseUrl: dev.baseUrl,
      apiKey: cryptoService.decrypt(dev.apiKeyEnc),
      sessionName: dev.sessionName
    });

  // GET /api/admin/wa-devices
  app.get<{ Querystring: { include_status?: string } }>(
    "/api/admin/wa-devices",
    async (request, reply) => {
      const includeStatus = request.query.include_status === "true";
      const redis = getRedisConnection();

      const devices = await prisma.waDevice.findMany({
        orderBy: { createdAt: "asc" },
        include: {
          assignedProject: { select: { id: true, name: true } }
        }
      });

      const data = await Promise.all(
        devices.map(async (d) => {
          const quota = await getDeviceQuotaSnapshot(redis, d.id, d.maxPerHour, d.maxPerDay);
          let liveStatus: { healthy: boolean; status: string; me?: { id?: string; pushName?: string } | null } | null = null;
          if (includeStatus) {
            liveStatus = await buildAdapterForDevice(d).checkHealth();
          }

          return {
            id: d.id,
            name: d.name,
            base_url: d.baseUrl,
            session_name: d.sessionName,
            role: d.role,
            assigned_project_id: d.assignedProjectId,
            assigned_project_name: d.assignedProject?.name ?? null,
            max_per_hour: d.maxPerHour,
            max_per_day: d.maxPerDay,
            status: d.status,
            quota,
            live: liveStatus,
            last_used_at: d.lastUsedAt ? d.lastUsedAt.toISOString() : null,
            created_at: d.createdAt.toISOString(),
            updated_at: d.updatedAt.toISOString()
          };
        })
      );

      return reply.code(200).send({ data });
    }
  );

  // POST /api/admin/wa-devices/seed-default — 1-click import default .env WAHA
  app.post("/api/admin/wa-devices/seed-default", async (_request, reply) => {
    const env = getEnv();
    const existing = await prisma.waDevice.findFirst({
      where: {
        baseUrl: env.WAHA_BASE_URL,
        sessionName: env.WAHA_SESSION_NAME
      }
    });
    if (existing) {
      return reply.code(200).send({
        seeded: false,
        id: existing.id,
        message: "WAHA default sudah terdaftar di pool."
      });
    }

    const created = await prisma.waDevice.create({
      data: {
        name: "WAHA Utama (Default)",
        baseUrl: env.WAHA_BASE_URL,
        apiKeyEnc: cryptoService.encrypt(env.WAHA_API_KEY),
        sessionName: env.WAHA_SESSION_NAME,
        role: "ALL",
        maxPerHour: env.WAHA_MAX_PER_HOUR > 0 ? env.WAHA_MAX_PER_HOUR : 60,
        maxPerDay: env.WAHA_MAX_PER_DAY > 0 ? env.WAHA_MAX_PER_DAY : 500,
        status: "active"
      }
    });

    return reply.code(201).send({
      seeded: true,
      id: created.id,
      name: created.name
    });
  });

  // POST /api/admin/wa-devices
  app.post("/api/admin/wa-devices", async (request, reply) => {
    const parsed = createDeviceSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const urlCheck = validateWahaBaseUrl(parsed.data.base_url);
    if (!urlCheck.valid) {
      return reply.code(400).send({
        error: { code: "INVALID_WAHA_URL", message: urlCheck.reason }
      });
    }

    if (parsed.data.role === "DEDICATED" && !parsed.data.assigned_project_id) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "assigned_project_id wajib dipilih jika role adalah DEDICATED."
        }
      });
    }

    const created = await prisma.waDevice.create({
      data: {
        name: parsed.data.name,
        baseUrl: urlCheck.normalizedUrl,
        apiKeyEnc: cryptoService.encrypt(parsed.data.api_key),
        sessionName: parsed.data.session_name,
        role: parsed.data.role,
        assignedProjectId:
          parsed.data.role === "DEDICATED" ? parsed.data.assigned_project_id ?? null : null,
        maxPerHour: parsed.data.max_per_hour,
        maxPerDay: parsed.data.max_per_day,
        status: parsed.data.status
      }
    });

    return reply.code(201).send({
      id: created.id,
      name: created.name,
      base_url: created.baseUrl,
      session_name: created.sessionName,
      role: created.role,
      assigned_project_id: created.assignedProjectId,
      max_per_hour: created.maxPerHour,
      max_per_day: created.maxPerDay,
      status: created.status,
      created_at: created.createdAt.toISOString()
    });
  });

  // PATCH /api/admin/wa-devices/:id
  app.patch<{ Params: { id: string } }>("/api/admin/wa-devices/:id", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }

    const parsed = updateDeviceSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
        }
      });
    }

    const existing = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!existing) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }

    const updateData: Record<string, unknown> = {};
    if (parsed.data.name !== undefined) updateData.name = parsed.data.name;
    if (parsed.data.base_url !== undefined) {
      const urlCheck = validateWahaBaseUrl(parsed.data.base_url);
      if (!urlCheck.valid) {
        return reply.code(400).send({
          error: { code: "INVALID_WAHA_URL", message: urlCheck.reason }
        });
      }
      updateData.baseUrl = urlCheck.normalizedUrl;
    }
    if (parsed.data.api_key !== undefined) {
      updateData.apiKeyEnc = cryptoService.encrypt(parsed.data.api_key);
    }
    if (parsed.data.session_name !== undefined) updateData.sessionName = parsed.data.session_name;
    if (parsed.data.role !== undefined) {
      updateData.role = parsed.data.role;
      if (parsed.data.role !== "DEDICATED") {
        updateData.assignedProjectId = null;
      }
    }
    if (parsed.data.assigned_project_id !== undefined) {
      updateData.assignedProjectId = parsed.data.assigned_project_id;
    }
    if (parsed.data.max_per_hour !== undefined) updateData.maxPerHour = parsed.data.max_per_hour;
    if (parsed.data.max_per_day !== undefined) updateData.maxPerDay = parsed.data.max_per_day;
    if (parsed.data.status !== undefined) updateData.status = parsed.data.status;

    const updated = await prisma.waDevice.update({
      where: { id: existing.id },
      data: updateData
    });

    return reply.code(200).send({
      id: updated.id,
      name: updated.name,
      base_url: updated.baseUrl,
      session_name: updated.sessionName,
      role: updated.role,
      assigned_project_id: updated.assignedProjectId,
      max_per_hour: updated.maxPerHour,
      max_per_day: updated.maxPerDay,
      status: updated.status,
      updated_at: updated.updatedAt.toISOString()
    });
  });

  // DELETE /api/admin/wa-devices/:id
  app.delete<{ Params: { id: string } }>("/api/admin/wa-devices/:id", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }
    const existing = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!existing) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }
    await prisma.waDevice.delete({ where: { id: existing.id } });
    return reply.code(200).send({ deleted: true });
  });

  // GET /api/admin/wa-devices/:id/status
  app.get<{ Params: { id: string } }>("/api/admin/wa-devices/:id/status", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }
    const device = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!device) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }
    const health = await buildAdapterForDevice(device).checkHealth();
    return reply.code(200).send({
      id: device.id,
      name: device.name,
      session: device.sessionName,
      status: health.status,
      healthy: health.healthy,
      me: health.me ?? null
    });
  });

  // GET /api/admin/wa-devices/:id/qr
  app.get<{ Params: { id: string } }>("/api/admin/wa-devices/:id/qr", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }
    const device = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!device) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }
    const qr = await buildAdapterForDevice(device).fetchQrImage();
    if (!qr.ok) {
      return reply.code(502).send({
        error: { code: "WAHA_QR_UNAVAILABLE", message: qr.message }
      });
    }
    reply.header("Content-Type", qr.contentType);
    reply.header("Cache-Control", "no-store");
    return reply.code(200).send(qr.buffer);
  });

  // POST /api/admin/wa-devices/:id/restart
  app.post<{ Params: { id: string } }>("/api/admin/wa-devices/:id/restart", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }
    const device = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!device) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }
    const res = await buildAdapterForDevice(device).restartSession();
    if (!res.ok) {
      return reply.code(502).send({
        error: { code: "WAHA_RESTART_FAILED", message: res.message ?? "Gagal merestart sesi WAHA." }
      });
    }
    return reply.code(200).send({ restarted: true });
  });

  // GET /api/admin/wa-devices/:id/groups
  app.get<{ Params: { id: string } }>("/api/admin/wa-devices/:id/groups", async (request, reply) => {
    if (!UUID_REGEX.test(request.params.id)) {
      return reply.code(400).send({
        error: { code: "INVALID_ID", message: "Format ID device harus UUID valid." }
      });
    }
    const device = await prisma.waDevice.findUnique({ where: { id: request.params.id } });
    if (!device) {
      return reply.code(404).send({
        error: { code: "NOT_FOUND", message: "WA device tidak ditemukan." }
      });
    }
    try {
      const groups = await buildAdapterForDevice(device).listGroups();
      return reply.code(200).send({ data: groups });
    } catch (err) {
      const message = err instanceof Error ? err.message : "Gagal mengambil daftar grup WA.";
      return reply.code(502).send({
        error: { code: "WAHA_GROUPS_ERROR", message }
      });
    }
  });
}
