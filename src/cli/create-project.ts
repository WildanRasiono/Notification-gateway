import "dotenv/config";
import { prisma } from "../db/prisma";
import { generateApiKey } from "../core/utils/crypto";

/**
 * CLI Helper untuk mendaftarkan project client baru (mis. Helpdesk Internal).
 * - Lokal dev : npm run project:create -- "Helpdesk Internal" 60
 * - Docker    : docker compose exec gateway-api node dist/cli/create-project.js "Helpdesk Internal" 60
 */
async function main() {
  const name = process.argv[2];
  const rateLimitPerMin = Number(process.argv[3] ?? 30);

  if (!name || Number.isNaN(rateLimitPerMin) || rateLimitPerMin <= 0) {
    console.error('Penggunaan: node dist/cli/create-project.js "<Nama Project>" [rateLimitPerMin]');
    process.exit(1);
  }

  const { rawKey, keyPrefix, keyHash } = generateApiKey();

  const project = await prisma.project.create({
    data: {
      name,
      apiKeyPrefix: keyPrefix,
      apiKeyHash: keyHash,
      rateLimitPerMin
    }
  });

  console.log("\nProject berhasil didaftarkan:");
  console.log(`- ID          : ${project.id}`);
  console.log(`- Nama        : ${project.name}`);
  console.log(`- Rate Limit  : ${project.rateLimitPerMin} req/menit`);
  console.log(`- X-API-Key   : ${rawKey}`);
  console.log("\nPENTING: Simpan X-API-Key di atas sekarang juga. Hanya hash-nya yang disimpan di database.\n");
}

main()
  .catch((err) => {
    console.error("Gagal membuat project:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
