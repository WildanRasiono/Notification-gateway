import Fastify, { FastifyError } from "fastify";
import swagger from "@fastify/swagger";
import swaggerUi from "@fastify/swagger-ui";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { FastifyAdapter } from "@bull-board/fastify";

import { getEnv } from "./config/env";
import { prisma } from "./db/prisma";
import { getRedisConnection } from "./db/redis";
import {
  getDeadLetterQueue,
  getEmailQueue,
  getWhatsappQueue
} from "./queue/notification.queue";
import { adminBasicAuthMiddleware } from "./api/middlewares/basic-auth.middleware";
import { registerHealthRoutes } from "./api/routes/health.route";
import { registerNotifyRoutes } from "./api/routes/notify.route";
import { registerAdminProjectsRoutes } from "./api/routes/admin.projects.route";
import { registerAdminTemplatesRoutes } from "./api/routes/admin.templates.route";
import { registerAdminLogsRoutes } from "./api/routes/admin.logs.route";
import { registerAdminWahaRoutes } from "./api/routes/admin.waha.route";
import { registerAdminWaDevicesRoutes } from "./api/routes/admin.wa-devices.route";
import { registerAdminAuthRoutes } from "./api/routes/admin.auth.route";
import { registerAdminSpaRoutes } from "./api/routes/admin.spa.route";

export async function buildServer() {
  const env = getEnv();
  const app = Fastify({
    trustProxy: true,
    logger: {
      level: env.LOG_LEVEL
    }
  });

  // Security headers (defense-in-depth alongside Nginx)
  app.addHook("onSend", async (request, reply, payload) => {
    if (!reply.getHeader("x-content-type-options")) {
      reply.header("X-Content-Type-Options", "nosniff");
    }
    if (!reply.getHeader("x-frame-options")) {
      reply.header("X-Frame-Options", "SAMEORIGIN");
    }
    if (!reply.getHeader("referrer-policy")) {
      reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    }
    if (request.url.startsWith("/api/") && !reply.getHeader("cache-control")) {
      reply.header("Cache-Control", "no-store");
    }
    return payload;
  });

  // 1. OpenAPI / Swagger Documentation (terproteksi Basic Auth)
  await app.register(swagger, {
    openapi: {
      info: {
        title: "Multi-Tenant Notification Gateway API",
        description: "REST API terpusat untuk notifikasi WhatsApp & Email berbasis antrean.",
        version: "1.4.0"
      }
    }
  });

  await app.register(async (docsScope) => {
    docsScope.addHook("onRequest", adminBasicAuthMiddleware);
    await docsScope.register(swaggerUi, {
      routePrefix: "/docs",
      uiConfig: { docExpansion: "list" }
    });
  });

  // 2. Bull Board Queue Dashboard (terproteksi Basic Auth)
  const serverAdapter = new FastifyAdapter();
  serverAdapter.setBasePath("/admin/queues");

  createBullBoard({
    queues: [
      new BullMQAdapter(getWhatsappQueue()),
      new BullMQAdapter(getEmailQueue()),
      new BullMQAdapter(getDeadLetterQueue())
    ],
    serverAdapter
  });

  await app.register(
    async (adminScope) => {
      adminScope.addHook("onRequest", adminBasicAuthMiddleware);
      await adminScope.register(serverAdapter.registerPlugin());
    },
    { prefix: "/admin/queues" }
  );

  // 3. Public API Routes
  await registerHealthRoutes(app);
  await registerNotifyRoutes(app);

  // 4. Admin Auth Routes (/api/admin/auth/* - menangani autentikasi sendiri)
  await registerAdminAuthRoutes(app);

  // 5. Admin API Routes (terproteksi Session Cookie / Basic Auth)
  await app.register(async (adminApiScope) => {
    adminApiScope.addHook("onRequest", adminBasicAuthMiddleware);
    await registerAdminProjectsRoutes(adminApiScope);
    await registerAdminTemplatesRoutes(adminApiScope);
    await registerAdminLogsRoutes(adminApiScope);
    await registerAdminWahaRoutes(adminApiScope);
    await registerAdminWaDevicesRoutes(adminApiScope);
  });

  // 6. Admin Dashboard Static SPA (/admin) - publik agar halaman Login SPA dapat dimuat
  await app.register(async (adminSpaScope) => {
    await registerAdminSpaRoutes(adminSpaScope);
  });

  // Global error handler
  app.setErrorHandler((error: FastifyError, _request, reply) => {
    app.log.error(error);
    const statusCode = error.statusCode && error.statusCode >= 400 ? error.statusCode : 500;
    return reply.code(statusCode).send({
      error: {
        code: statusCode === 500 ? "INTERNAL_SERVER_ERROR" : "REQUEST_ERROR",
        message: statusCode === 500 ? "Terjadi kesalahan internal pada server." : error.message
      }
    });
  });

  return app;
}

async function main() {
  const env = getEnv();
  const app = await buildServer();

  const shutdown = async (signal: string) => {
    app.log.info(`Menerima ${signal}, menghentikan Gateway API dengan aman...`);
    await app.close();
    await prisma.$disconnect();
    getRedisConnection().disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  await app.listen({ port: env.PORT, host: "0.0.0.0" });
  app.log.info(`Notification Gateway API berjalan di port ${env.PORT}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error("Gagal menjalankan Gateway API:", err);
    process.exit(1);
  });
}
