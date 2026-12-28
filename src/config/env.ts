import dotenv from "dotenv";
import { z } from "zod";

dotenv.config();

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace"]).default("info"),

  DATABASE_URL: z.string().min(1, "DATABASE_URL wajib diisi"),
  REDIS_URL: z.string().min(1, "REDIS_URL wajib diisi"),

  ADMIN_BASIC_USER: z.string().min(1).default("admin"),
  ADMIN_BASIC_PASS: z.string().min(8, "ADMIN_BASIC_PASS minimal 8 karakter"),
  ADMIN_ALERT_EMAIL: z.string().email().optional().or(z.literal("")),

  WAHA_BASE_URL: z.string().url().default("http://waha:3000"),
  WAHA_API_KEY: z.string().min(1, "WAHA_API_KEY wajib diisi"),
  WAHA_SESSION_NAME: z.string().min(1).default("default"),
  WAHA_MIN_DELAY_MS: z.coerce.number().int().min(500).default(2500),
  WAHA_MAX_DELAY_MS: z.coerce.number().int().min(500).default(5000),

  SMTP_HOST: z.string().min(1, "SMTP_HOST wajib diisi"),
  SMTP_PORT: z.coerce.number().int().positive().default(587),
  SMTP_SECURE: z
    .string()
    .transform((v) => v === "true")
    .default("false"),
  SMTP_USER: z.string().default(""),
  SMTP_PASS: z.string().default(""),
  SMTP_FROM_NAME: z.string().default("Internal Notification Gateway"),
  SMTP_FROM_EMAIL: z.string().email("SMTP_FROM_EMAIL harus berupa alamat email valid"),

  APP_ENCRYPTION_KEY: z
    .string()
    .min(32, "APP_ENCRYPTION_KEY minimal 32 karakter (atau 64 hex)")
    .default("dev_only_fallback_encryption_key_32_chars_min"),
  ADMIN_SESSION_SECRET: z
    .string()
    .min(32, "ADMIN_SESSION_SECRET minimal 32 karakter (atau 64 hex)")
    .default("dev_only_fallback_session_secret_32_chars_min"),
  WEBHOOK_TIMEOUT_MS: z.coerce.number().int().min(1000).max(30000).default(5000),
  WEBHOOK_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

  ATTACHMENT_MAX_BYTES: z.coerce.number().int().positive().default(10485760),
  ATTACHMENT_TIMEOUT_MS: z.coerce.number().int().positive().default(10000),
  LOG_PAYLOAD_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(14)
}).refine((data) => data.WAHA_MAX_DELAY_MS >= data.WAHA_MIN_DELAY_MS, {
  message: "WAHA_MAX_DELAY_MS harus >= WAHA_MIN_DELAY_MS",
  path: ["WAHA_MAX_DELAY_MS"]
});

export type EnvConfig = z.infer<typeof envSchema>;

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (cachedEnv) return cachedEnv;
  const parsed = envSchema.safeParse(process.env);
  if (!parsed.success) {
    const formatted = parsed.error.issues
      .map((i) => `- ${i.path.join(".")}: ${i.message}`)
      .join("\n");
    throw new Error(`Konfigurasi environment tidak valid:\n${formatted}`);
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}
