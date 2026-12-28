import { FastifyInstance } from "fastify";
import { WahaWhatsAppAdapter } from "../../adapters/whatsapp/waha.adapter";
import { getEnv } from "../../config/env";

export async function registerAdminWahaRoutes(app: FastifyInstance): Promise<void> {
  // 9. GET /api/admin/waha/status
  app.get("/api/admin/waha/status", async (_request, reply) => {
    const env = getEnv();
    try {
      const res = await fetch(
        `${env.WAHA_BASE_URL}/api/sessions/${encodeURIComponent(env.WAHA_SESSION_NAME)}`,
        {
          headers: { "X-Api-Key": env.WAHA_API_KEY },
          signal: AbortSignal.timeout(5_000)
        }
      );

      if (res.status === 404) {
        return reply.code(200).send({
          session: env.WAHA_SESSION_NAME,
          status: "STOPPED",
          healthy: false,
          me: null
        });
      }

      if (!res.ok) {
        return reply.code(502).send({
          error: { code: "WAHA_ERROR", message: `WAHA mengembalikan HTTP ${res.status}` }
        });
      }

      const data = (await res.json()) as {
        status?: string;
        me?: { id?: string; pushName?: string } | null;
      };
      const status = data.status ?? "UNKNOWN";
      return reply.code(200).send({
        session: env.WAHA_SESSION_NAME,
        status,
        healthy: status === "WORKING",
        me: data.me ?? null
      });
    } catch {
      return reply.code(200).send({
        session: env.WAHA_SESSION_NAME,
        status: "UNREACHABLE",
        healthy: false,
        me: null
      });
    }
  });

  // 10. GET /api/admin/waha/qr
  app.get("/api/admin/waha/qr", async (_request, reply) => {
    const env = getEnv();
    try {
      const res = await fetch(
        `${env.WAHA_BASE_URL}/api/${encodeURIComponent(env.WAHA_SESSION_NAME)}/auth/qr?format=image`,
        {
          headers: {
            "X-Api-Key": env.WAHA_API_KEY,
            Accept: "image/png"
          },
          signal: AbortSignal.timeout(8_000)
        }
      );

      if (!res.ok) {
        return reply.code(res.status === 404 ? 404 : 502).send({
          error: {
            code: "WAHA_QR_UNAVAILABLE",
            message: `QR belum tersedia (WAHA HTTP ${res.status}). Pastikan sesi berada di status SCAN_QR_CODE.`
          }
        });
      }

      const arrayBuffer = await res.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      const contentType = res.headers.get("content-type") || "image/png";
      reply.header("Content-Type", contentType);
      reply.header("Cache-Control", "no-store");
      return reply.code(200).send(buffer);
    } catch {
      return reply.code(502).send({
        error: { code: "WAHA_UNREACHABLE", message: "Tidak dapat menghubungi container WAHA." }
      });
    }
  });

  // 11. POST /api/admin/waha/restart (supports optional { action: "restart" | "logout" })
  app.post("/api/admin/waha/restart", async (request, reply) => {
    const env = getEnv();
    const body = (request.body ?? {}) as { action?: string };
    const action = body.action === "logout" ? "logout" : "restart";

    try {
      // Ensure session exists first if restarting from STOPPED/404
      if (action === "restart") {
        await fetch(`${env.WAHA_BASE_URL}/api/sessions/start`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Api-Key": env.WAHA_API_KEY
          },
          body: JSON.stringify({ name: env.WAHA_SESSION_NAME }),
          signal: AbortSignal.timeout(10_000)
        }).catch(() => undefined);
      }

      const endpoint =
        action === "logout"
          ? `${env.WAHA_BASE_URL}/api/sessions/${encodeURIComponent(env.WAHA_SESSION_NAME)}/logout`
          : `${env.WAHA_BASE_URL}/api/sessions/${encodeURIComponent(env.WAHA_SESSION_NAME)}/restart`;

      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "X-Api-Key": env.WAHA_API_KEY },
        signal: AbortSignal.timeout(10_000)
      });

      if (!res.ok) {
        const text = await res.text().catch(() => "");
        return reply.code(502).send({
          error: {
            code: "WAHA_ACTION_FAILED",
            message: `WAHA ${action} gagal (HTTP ${res.status}): ${text.slice(0, 150)}`
          }
        });
      }

      return reply.code(200).send({
        session: env.WAHA_SESSION_NAME,
        action,
        status: "ok"
      });
    } catch {
      return reply.code(502).send({
        error: { code: "WAHA_UNREACHABLE", message: "Tidak dapat menghubungi container WAHA." }
      });
    }
  });

  // 12. GET /api/admin/waha/groups
  app.get("/api/admin/waha/groups", async (_request, reply) => {
    try {
      const adapter = new WahaWhatsAppAdapter();
      const groups = await adapter.listGroups();
      return reply.code(200).send({ data: groups });
    } catch (err) {
      return reply.code(502).send({
        error: {
          code: "WAHA_GROUPS_ERROR",
          message:
            err instanceof Error
              ? err.message
              : "Gagal mengambil daftar grup dari WAHA."
        }
      });
    }
  });
}
