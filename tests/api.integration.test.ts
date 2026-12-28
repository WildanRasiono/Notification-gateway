import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { hashApiKey } from "../src/core/utils/crypto";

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
import { buildServer } from "../src/server";

const ADMIN_AUTH = "Basic " + Buffer.from("admin:test_admin_pass_123").toString("base64");
const VALID_API_KEY = "ngw_live_test_key_1234567890";
const VALID_PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Helpdesk Internal",
  apiKeyPrefix: "ngw_live_tes",
  apiKeyHash: hashApiKey(VALID_API_KEY),
  rateLimitPerMin: 2,
  isActive: true,
  webhookUrl: null,
  webhookSecretEnc: null,
  createdAt: new Date(),
  updatedAt: new Date()
};

describe("Public API Regression & Admin API Integration", () => {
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
  });

  it("Public API returns 401 when X-API-Key is missing", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      payload: { channel: "whatsapp", recipient: "081234567890", message: "Hi" }
    });
    expect(res.statusCode).toBe(401);
  });

  it("Public API returns 400 on invalid WhatsApp phone number", async () => {
    vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: { channel: "whatsapp", recipient: "12345", message: "Hi" }
    });
    expect(res.statusCode).toBe(400);
  });

  it("Public API returns 202, enforces idempotency, and returns 429 on rate limit", async () => {
    vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);
    vi.mocked(prisma.notificationLog.create).mockResolvedValue({
      id: "22222222-2222-4222-8222-222222222222"
    } as never);

    // 1st request -> 202 queued
    const res1 = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY, "idempotency-key": "idem-001" },
      payload: { channel: "whatsapp", recipient: "081234567890", message: "Halo" }
    });
    expect(res1.statusCode).toBe(202);
    expect(res1.json()).toMatchObject({
      job_id: "22222222-2222-4222-8222-222222222222",
      status: "queued"
    });

    // 2nd request with same Idempotency-Key -> 202 duplicate_ignored
    const res2 = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY, "idempotency-key": "idem-001" },
      payload: { channel: "whatsapp", recipient: "081234567890", message: "Halo" }
    });
    expect(res2.statusCode).toBe(202);
    expect(res2.json()).toMatchObject({
      job_id: "22222222-2222-4222-8222-222222222222",
      status: "duplicate_ignored"
    });

    // 3rd request exceeds rateLimitPerMin=2 -> 429 with Retry-After
    const res3 = await app.inject({
      method: "POST",
      url: "/api/v1/notify",
      headers: { "x-api-key": VALID_API_KEY },
      payload: { channel: "whatsapp", recipient: "081234567890", message: "Halo 3" }
    });
    expect(res3.statusCode).toBe(429);
    expect(res3.headers["retry-after"]).toBeDefined();
  });

  it("Admin API returns 401 without Basic Auth", async () => {
    const res = await app.inject({ method: "GET", url: "/api/admin/projects" });
    expect(res.statusCode).toBe(401);
  });

  it("Admin API creates project (1x plaintext key & webhook secret), rotates key, and toggles is_active", async () => {
    vi.mocked(prisma.project.create).mockImplementation(async ({ data }) => ({
      id: VALID_PROJECT.id,
      name: data.name,
      apiKeyPrefix: data.apiKeyPrefix,
      rateLimitPerMin: data.rateLimitPerMin,
      isActive: true,
      webhookUrl: data.webhookUrl ?? null,
      webhookSecretEnc: data.webhookSecretEnc ?? null,
      createdAt: new Date(),
      updatedAt: new Date()
    }) as never);

    // Reject SSRF webhook_url
    const ssrfRes = await app.inject({
      method: "POST",
      url: "/api/admin/projects",
      headers: { authorization: ADMIN_AUTH },
      payload: { name: "Bad", webhook_url: "https://127.0.0.1/hook" }
    });
    expect(ssrfRes.statusCode).toBe(400);

    // Valid create
    const createRes = await app.inject({
      method: "POST",
      url: "/api/admin/projects",
      headers: { authorization: ADMIN_AUTH },
      payload: {
        name: "SaaS App",
        rate_limit_per_min: 50,
        webhook_url: "https://hooks.example.com/notify"
      }
    });
    expect(createRes.statusCode).toBe(201);
    const created = createRes.json();
    expect(created.api_key).toMatch(/^ngw_live_/);
    expect(created.webhook_secret).toMatch(/^whsec_/);

    // Toggle is_active
    vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);
    vi.mocked(prisma.project.update).mockResolvedValue({
      ...VALID_PROJECT,
      isActive: false
    } as never);

    const patchRes = await app.inject({
      method: "PATCH",
      url: `/api/admin/projects/${VALID_PROJECT.id}`,
      headers: { authorization: ADMIN_AUTH },
      payload: { is_active: false }
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().is_active).toBe(false);

    // Rotate key
    vi.mocked(prisma.project.update).mockImplementation(async ({ data }) => ({
      ...VALID_PROJECT,
      apiKeyPrefix: data.apiKeyPrefix,
      updatedAt: new Date()
    }) as never);

    const rotRes = await app.inject({
      method: "POST",
      url: `/api/admin/projects/${VALID_PROJECT.id}/rotate-key`,
      headers: { authorization: ADMIN_AUTH },
      payload: {}
    });
    expect(rotRes.statusCode).toBe(200);
    expect(rotRes.json().api_key).toMatch(/^ngw_live_/);
  });

  it("Admin API manual retry only allows failed logs", async () => {
    vi.mocked(prisma.notificationLog.findUnique).mockResolvedValue({
      id: "33333333-3333-4333-8333-333333333333",
      status: "sent"
    } as never);

    const rejectRes = await app.inject({
      method: "POST",
      url: "/api/admin/logs/33333333-3333-4333-8333-333333333333/retry",
      headers: { authorization: ADMIN_AUTH },
      payload: {}
    });
    expect(rejectRes.statusCode).toBe(400);

    vi.mocked(prisma.notificationLog.findUnique).mockResolvedValue({
      id: "44444444-4444-4444-8444-444444444444",
      projectId: VALID_PROJECT.id,
      channel: "email",
      recipient: "a@b.com",
      subject: "Hi",
      messagePreview: "Body",
      status: "failed"
    } as never);
    vi.mocked(prisma.notificationLog.update).mockResolvedValue({} as never);

    const okRes = await app.inject({
      method: "POST",
      url: "/api/admin/logs/44444444-4444-4444-8444-444444444444/retry",
      headers: { authorization: ADMIN_AUTH },
      payload: {}
    });
    expect(okRes.statusCode).toBe(202);
    expect(okRes.json().status).toBe("queued");
  });
});
