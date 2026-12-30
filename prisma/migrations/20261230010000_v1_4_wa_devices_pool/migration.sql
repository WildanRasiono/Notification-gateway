-- CreateEnum
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WaDeviceRole') THEN
        CREATE TYPE "WaDeviceRole" AS ENUM ('ALL', 'INTERNAL', 'CLIENT_POOL', 'DEDICATED');
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'WaDeviceStatus') THEN
        CREATE TYPE "WaDeviceStatus" AS ENUM ('active', 'paused', 'cooldown');
    END IF;
END $$;

-- CreateTable
CREATE TABLE IF NOT EXISTS "wa_devices" (
    "id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "base_url" VARCHAR(255) NOT NULL,
    "api_key_enc" TEXT NOT NULL,
    "session_name" VARCHAR(80) NOT NULL DEFAULT 'default',
    "role" "WaDeviceRole" NOT NULL DEFAULT 'ALL',
    "assigned_project_id" UUID,
    "max_per_hour" INTEGER NOT NULL DEFAULT 60,
    "max_per_day" INTEGER NOT NULL DEFAULT 500,
    "status" "WaDeviceStatus" NOT NULL DEFAULT 'active',
    "last_used_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "wa_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX IF NOT EXISTS "wa_devices_status_role_idx" ON "wa_devices"("status", "role");
CREATE INDEX IF NOT EXISTS "wa_devices_assigned_project_id_idx" ON "wa_devices"("assigned_project_id");

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'wa_devices_assigned_project_id_fkey'
    ) THEN
        ALTER TABLE "wa_devices"
        ADD CONSTRAINT "wa_devices_assigned_project_id_fkey"
        FOREIGN KEY ("assigned_project_id") REFERENCES "projects"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;

-- AlterTable
ALTER TABLE "notification_logs"
ADD COLUMN IF NOT EXISTS "wa_device_id" UUID;

-- AddForeignKey
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'notification_logs_wa_device_id_fkey'
    ) THEN
        ALTER TABLE "notification_logs"
        ADD CONSTRAINT "notification_logs_wa_device_id_fkey"
        FOREIGN KEY ("wa_device_id") REFERENCES "wa_devices"("id")
        ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
