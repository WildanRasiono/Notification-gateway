-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationChannel') THEN
        CREATE TYPE "NotificationChannel" AS ENUM ('whatsapp', 'email');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'NotificationStatus') THEN
        CREATE TYPE "NotificationStatus" AS ENUM ('queued', 'processing', 'sent', 'failed');
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "projects" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "api_key_prefix" VARCHAR(12) NOT NULL,
    "api_key_hash" VARCHAR(64) NOT NULL,
    "rate_limit_per_min" INTEGER NOT NULL DEFAULT 30,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "projects_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE IF NOT EXISTS "notification_logs" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "idempotency_key" VARCHAR(128),
    "channel" "NotificationChannel" NOT NULL,
    "provider" VARCHAR(30) NOT NULL,
    "recipient" VARCHAR(255) NOT NULL,
    "subject" VARCHAR(255),
    "message_preview" VARCHAR(500) NOT NULL,
    "status" "NotificationStatus" NOT NULL DEFAULT 'queued',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(6),

    CONSTRAINT "notification_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "projects_api_key_hash_key" ON "projects"("api_key_hash");
CREATE INDEX IF NOT EXISTS "notification_logs_project_id_idx" ON "notification_logs"("project_id");
CREATE INDEX IF NOT EXISTS "notification_logs_status_idx" ON "notification_logs"("status");
CREATE INDEX IF NOT EXISTS "notification_logs_created_at_idx" ON "notification_logs"("created_at");
CREATE UNIQUE INDEX IF NOT EXISTS "notification_logs_project_id_idempotency_key_key" ON "notification_logs"("project_id", "idempotency_key");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'notification_logs_project_id_fkey'
    ) THEN
        ALTER TABLE "notification_logs"
        ADD CONSTRAINT "notification_logs_project_id_fkey"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;
    END IF;
END $$;
