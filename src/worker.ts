import { getEnv } from "./config/env";
import { prisma } from "./db/prisma";
import { startNotificationWorkers } from "./queue/notification.worker";

async function main() {
  const env = getEnv();
  console.log(`[Worker] Memulai Notification Worker (env: ${env.NODE_ENV})...`);

  const workers = startNotificationWorkers();
  console.log("[Worker] WhatsApp Worker (concurrency=1) & Email Worker (concurrency=5) aktif.");

  const shutdown = async (signal: string) => {
    console.log(`[Worker] Menerima ${signal}, menutup worker dengan aman...`);
    await workers.stop();
    await prisma.$disconnect();
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
}

main().catch((err) => {
  console.error("[Worker] Gagal memulai worker:", err);
  process.exit(1);
});
