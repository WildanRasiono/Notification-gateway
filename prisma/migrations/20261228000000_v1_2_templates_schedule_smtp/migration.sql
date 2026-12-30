-- AlterEnum
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'scheduled';
ALTER TYPE "NotificationStatus" ADD VALUE IF NOT EXISTS 'cancelled';

-- AlterTable
ALTER TABLE "projects"
ADD COLUMN IF NOT EXISTS "smtp_host" VARCHAR(255),
ADD COLUMN IF NOT EXISTS "smtp_port" INTEGER,
ADD COLUMN IF NOT EXISTS "smtp_secure" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "smtp_user" VARCHAR(255),
ADD COLUMN IF NOT EXISTS "smtp_pass_enc" TEXT,
ADD COLUMN IF NOT EXISTS "smtp_from_name" VARCHAR(120),
ADD COLUMN IF NOT EXISTS "smtp_from_email" VARCHAR(255);

-- CreateTable
CREATE TABLE IF NOT EXISTS "message_templates" (
    "id" UUID NOT NULL,
    "project_id" UUID NOT NULL,
    "slug" VARCHAR(80) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "subject_template" VARCHAR(255),
    "body_template" TEXT NOT NULL,
    "html_template" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "message_templates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "message_templates_project_id_idx" ON "message_templates"("project_id");

-- CreateIndex
CREATE UNIQUE INDEX IF NOT EXISTS "message_templates_project_id_slug_key" ON "message_templates"("project_id", "slug");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'message_templates_project_id_fkey'
    ) THEN
        ALTER TABLE "message_templates"
        ADD CONSTRAINT "message_templates_project_id_fkey"
        FOREIGN KEY ("project_id") REFERENCES "projects"("id")
        ON DELETE CASCADE ON UPDATE CASCADE;
    END IF;
END $$;

-- AlterTable
ALTER TABLE "notification_logs"
ADD COLUMN IF NOT EXISTS "template_slug" VARCHAR(80),
ADD COLUMN IF NOT EXISTS "scheduled_at" TIMESTAMPTZ(6),
ADD COLUMN IF NOT EXISTS "payload_json" JSONB;
