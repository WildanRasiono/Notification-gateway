import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { hashApiKey } from "../src/core/utils/crypto";
import { normalizeWhatsAppRecipient } from "../src/core/utils/phone";
import { computeRandomDelayMs } from "../src/queue/notification.worker";

// Mock DB, Redis, and BullMQ queues before importing buildServer
const mockRedisStore = new Map<string, string>();
const mockRateCounters = new Map<string, number>();

vi.mock("../src/db/redis", () => ({
  getRedisConnection: () => ({
    get: vi.fn(async (k: string) => mockRedisStore.get(k) ?? null),
    set: vi.fn(async (k: string, v: string) => {
      mockRedisStore.set(k, v);
      return "OK";
    }),
    incr: vi.fn(async (k: string) => {
      const next = (mockRateCounters.get(k) ?? 0) + 1;
      mockRateCounters.set(k, next);
      return next;
    }),
    expire: vi.fn(async () => 1),
    ttl: vi.fn(async () => 45),
    ping: vi.fn(async () => "PONG"),
    disconnect: vi.fn()
  }),
  createBullMqConnection: vi.fn()
}));

vi.mock("../src/queue/notification.queue", () => ({
  EMAIL_QUEUE_NAME: "email",
  WHATSAPP_QUEUE_NAME: "whatsapp",
  getWhatsappQueue: () => ({ name: "whatsapp", client: Promise.resolve({}) }),
  getEmailQueue: () => ({ name: "email", client: Promise.resolve({}) }),
  getDeadLetterQueue: () => ({ name: "dlq", client: Promise.resolve({}) }),
  enqueueNotificationJob: vi.fn(async () => undefined),
  removeNotificationJob: vi.fn(async () => undefined)
}));

vi.mock("@bull-board/api", () => ({ createBullBoard: vi.fn() }));
vi.mock("@bull-board/api/bullMQAdapter", () => ({ BullMQAdapter: vi.fn() }));
vi.mock("@bull-board/fastify", () => ({
  FastifyAdapter: vi.fn().mockImplementation(() => ({
    setBasePath: vi.fn(),
    registerPlugin: () => async () => undefined
  }))
}));

vi.mock("../src/db/prisma", () => ({
  prisma: {
    $queryRaw: vi.fn(async () => [{ "?column?": 1 }]),
    $disconnect: vi.fn(async () => undefined),
    project: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn()
    },
    messageTemplate: {
      findUnique: vi.fn(),
      findMany: vi.fn(),
      create: vi.fn(),
      update: vi.fn(),
      delete: vi.fn()
    },
    notificationLog: {
      create: vi.fn(),
      findFirst: vi.fn(),
      findUnique: vi.fn(),
      findMany: vi.fn(),
      count: vi.fn(),
      update: vi.fn()
    }
  }
}));

import { prisma } from "../src/db/prisma";
import { enqueueNotificationJob } from "../src/queue/notification.queue";
import { buildServer } from "../src/server";

const VALID_API_KEY = "ngw_live_test_key_v12_1234567890";
const VALID_PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "V1.2 Test Project",
  apiKeyPrefix: "ngw_live_tes",
  apiKeyHash: hashApiKey(VALID_API_KEY),
  rateLimitPerMin: 50,
  isActive: true,
  webhookUrl: null,
  webhookSecretEnc: null,
  smtpConfigEnc: null,
  createdAt: new Date(),
  updatedAt: new Date()
};

describe("v1.2 Features: WhatsApp Recipient & Anti-Ban Delay", () => {
  it("normalizeWhatsAppRecipient normalizes personal numbers, group IDs, and rejects invalid inputs", () => {
    expect(normalizeWhatsAppRecipient("081234567890")).toEqual({
      recipient: "6281234567890",
      isGroup: false
    });
    expect(normalizeWhatsAppRecipient("6281234567890")).toEqual({
      recipient: "6281234567890",
      isGroup: false
    });
    expect(normalizeWhatsAppRecipient("120363029182736451@g.us")).toEqual({
      recipient: "120363029182736451@g.us",
      isGroup: true
    });

    expect(normalizeWhatsAppRecipient("")).toBeNull();
    expect(normalizeWhatsAppRecipient("12345")).toBeNull();
    expect(normalizeWhatsAppRecipient("invalid@g.us")).toBeNull();
    expect(normalizeWhatsAppRecipient("6281234567890@c.us")).toEqual({
      recipient: "6281234567890",
      isGroup: false
    });
  });

  it("computeRandomDelayMs returns values inclusively within [2500, 5000]", () => {
    for (let i = 0; i < 200; i++) {
      const delay = computeRandomDelayMs(2500, 5000);
      expect(Number.isInteger(delay)).toBe(true);
      expect(delay).toBeGreaterThanOrEqual(2500);
      expect(delay).toBeLessThanOrEqual(5000);
    }
    expect(computeRandomDelayMs(3000, 3000)).toBe(3000);
  });
});

describe("v1.2 Features: Fastify POST /api/v1/notify Integration", () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
    process.env.REDIS_URL = "redis://localhost:6379";
    process.env.ADMIN_BASIC_USER = "admin";
    process.env.ADMIN_BASIC_PASS = "test_admin_pass_123";
    process.env.WAHA_API_KEY = "test_waha_key";
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_FROM_EMAIL = "noreply@example.com";
    process.env.APP_ENCRYPTION_KEY = "test_app_encryption_key_minimum_32_characters_long";
    app = await buildServer();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisStore.clear();
    mockRateCounters.clear();
    vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);
    vi.mocked(prisma.notificationLog.create).mockResolvedValue({
      id: "55555555-5555-4555-8555-555555555555"
    } as never);
  });

  it("maintains backward compatibility for personal WhatsApp and plain Email payloads", async () => {
    const waRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: { channel: "whatsapp", recipient: "081234567890", message: "Halo v1.2" }
    });
    expect(waRes.statusCode).toBe(202);
    expect(waRes.json()).toMatchObject({
      job_id: "55555555-5555-4555-8555-555555555555",
      status: "queued",
      channel: "whatsapp"
    });

    const emailRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "email",
        recipient: "user@example.com",
        subject: "Subject",
        message: "Body"
      }
    });
    expect(emailRes.statusCode).toBe(202);
    expect(emailRes.json()).toMatchObject({
      status: "queued",
      channel: "email"
    });
  });

  it("accepts WhatsApp group ID (@g.us)", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "120363029182736451@g.us",
        message: "Pengumuman grup"
      }
    });
    expect(res.statusCode).toBe(202);
    expect(vi.mocked(enqueueNotificationJob)).toHaveBeenCalledWith(
      expect.objectContaining({
        recipient: "120363029182736451@g.us",
        message: "Pengumuman grup"
      }),
      undefined
    );
  });

  it("renders template_slug with variables and rejects missing variables", async () => {
    vi.mocked(prisma.messageTemplate.findUnique).mockResolvedValue({
      id: "tpl-1",
      projectId: VALID_PROJECT.id,
      slug: "welcome",
      channel: "whatsapp",
      bodyTemplate: "Halo {{name}}, kode Anda {{code}}",
      subjectTemplate: null,
      htmlTemplate: null
    } as never);

    const okRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        template_slug: "welcome",
        variables: { name: "Budi", code: "9988" }
      }
    });
    expect(okRes.statusCode).toBe(202);
    expect(vi.mocked(enqueueNotificationJob)).toHaveBeenCalledWith(
      expect.objectContaining({
        message: "Halo Budi, kode Anda 9988"
      }),
      undefined
    );

    const missingVarRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        template_slug: "welcome",
        variables: { name: "Budi" }
      }
    });
    expect(missingVarRes.statusCode).toBe(400);
    expect(missingVarRes.json().error.code).toBe("MISSING_TEMPLATE_VARIABLES");
  });

  it("validates attachment anti-SSRF & allowlist and accepts valid attachment", async () => {
    const badRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        message: "Lampiran",
        attachment: {
          url: "https://127.0.0.1/secret.pdf",
          filename: "secret.pdf",
          mimetype: "application/pdf"
        }
      }
    });
    expect(badRes.statusCode).toBe(400);
    expect(badRes.json().error.code).toBe("INVALID_ATTACHMENT");

    const okRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        message: "Lampiran",
        attachment: {
          url: "https://cdn.example.com/invoice.pdf",
          filename: "invoice.pdf",
          mimetype: "application/pdf"
        }
      }
    });
    expect(okRes.statusCode).toBe(202);
  });

  it("validates schedule_at and queues scheduled notification with delayMs", async () => {
    const pastIso = new Date(Date.now() - 60_000).toISOString();
    const pastRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        message: "Masa lalu",
        schedule_at: pastIso
      }
    });
    expect(pastRes.statusCode).toBe(400);
    expect(pastRes.json().error.code).toBe("INVALID_SCHEDULE_AT");

    const futureIso = new Date(Date.now() + 3600_000).toISOString();
    const futureRes = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: {
        channel: "whatsapp",
        recipient: "081234567890",
        message: "Terjadwal",
        schedule_at: futureIso
      }
    });
    expect(futureRes.statusCode).toBe(202);
    expect(futureRes.json()).toMatchObject({
      status: "scheduled",
      channel: "whatsapp",
      scheduled_at: futureIso
    });
    expect(vi.mocked(enqueueNotificationJob)).toHaveBeenCalledWith(
      expect.objectContaining({ message: "Terjadwal" }),
      expect.objectContaining({ delayMs: expect.any(Number) })
    );
  });
});
