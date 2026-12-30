-- CreateEnum
CREATE TYPE "WebhookStatus" AS ENUM ('none', 'delivered', 'failed');

-- AlterTable
ALTER TABLE "projects"
ADD COLUMN "webhook_url" VARCHAR(500),
ADD COLUMN "webhook_secret_enc" TEXT,
ADD COLUMN "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- AlterTable
ALTER TABLE "notification_logs"
ADD COLUMN "webhook_status" "WebhookStatus" NOT NULL DEFAULT 'none';
