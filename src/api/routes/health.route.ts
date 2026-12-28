import { FastifyInstance } from "fastify";
import { prisma } from "../../db/prisma";
import { getRedisConnection } from "../../db/redis";
import { WahaWhatsAppAdapter } from "../../adapters/whatsapp/waha.adapter";

export async function registerHealthRoutes(app: FastifyInstance): Promise<void> {
  const waha = new WahaWhatsAppAdapter();

  app.get(
    "/health",
    {
      schema: {
        tags: ["System"],
        summary: "Cek kesehatan Database, Redis, dan sesi WAHA"
      }
    },
    async (_request, reply) => {
      let dbStatus = "down";
      let redisStatus = "down";

      try {
        await prisma.$queryRaw`SELECT 1`;
        dbStatus = "up";
      } catch {
        dbStatus = "down";
      }

      try {
        const pong = await getRedisConnection().ping();
        redisStatus = pong === "PONG" ? "up" : "down";
      } catch {
        redisStatus = "down";
      }

      const wahaHealth = await waha.checkHealth();
      const coreHealthy = dbStatus === "up" && redisStatus === "up";

      return reply.code(coreHealthy ? 200 : 503).send({
        status: coreHealthy ? (wahaHealth.healthy ? "ok" : "degraded") : "error",
        services: {
          database: dbStatus,
          redis: redisStatus,
          waha_session: wahaHealth.status
        }
      });
    }
  );
}
