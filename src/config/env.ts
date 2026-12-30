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
  ADMIN_ALLOW_BASIC_AUTH: z
    .string()
    .transform((v) => v !== "false")
    .default("true"),
  ADMIN_TOTP_SECRET: z.string().trim().default(""),
  ADMIN_ALERT_EMAIL: z.string().email().optional().or(z.literal("")),

  WAHA_BASE_URL: z.string().url().default("http://waha:3000"),
  WAHA_API_KEY: z.string().min(1, "WAHA_API_KEY wajib diisi"),
  WAHA_SESSION_NAME: z.string().min(1).default("default"),
  WAHA_MIN_DELAY_MS: z.coerce.number().int().min(500).default(2500),
  WAHA_MAX_DELAY_MS: z.coerce.number().int().min(500).default(5000),
  WAHA_MAX_PER_HOUR: z.coerce.number().int().min(0).default(0),
  WAHA_MAX_PER_DAY: z.coerce.number().int().min(0).default(0),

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
}).superRefine((data, ctx) => {
  if (data.WAHA_MAX_DELAY_MS < data.WAHA_MIN_DELAY_MS) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: "WAHA_MAX_DELAY_MS harus >= WAHA_MIN_DELAY_MS",
      path: ["WAHA_MAX_DELAY_MS"]
    });
  }
  if (data.NODE_ENV === "production") {
    const isPlaceholder = (val: string) =>
      val.startsWith("dev_only_fallback_") ||
      val.toLowerCase().includes("replace_with") ||
      val.toLowerCase().includes("change_me");

    if (isPlaceholder(data.APP_ENCRYPTION_KEY)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "APP_ENCRYPTION_KEY wajib diisi secret acak di production (bukan default/placeholder)",
        path: ["APP_ENCRYPTION_KEY"]
      });
    }
    if (isPlaceholder(data.ADMIN_SESSION_SECRET)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "ADMIN_SESSION_SECRET wajib diisi secret acak di production (bukan default/placeholder)",
        path: ["ADMIN_SESSION_SECRET"]
      });
    }
    if (data.APP_ENCRYPTION_KEY === data.ADMIN_SESSION_SECRET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "ADMIN_SESSION_SECRET harus berbeda dari APP_ENCRYPTION_KEY di production",
        path: ["ADMIN_SESSION_SECRET"]
      });
    }
  }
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
