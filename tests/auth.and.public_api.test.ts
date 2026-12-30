import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { FastifyInstance } from "fastify";
import { hashApiKey } from "../src/core/utils/crypto";

// Mock DB, Redis, and BullMQ queues before importing buildServer
const mockRedisStore = new Map<string, string>();
const mockRateCounters = new Map<string, number>();

vi.mock("../src/db/redis", () => ({
  getRedisConnection: () => ({
    get: vi.fn(async (k: string) => {
      if (mockRedisStore.has(k)) return mockRedisStore.get(k)!;
      if (mockRateCounters.has(k)) return String(mockRateCounters.get(k)!);
      return null;
    }),
    set: vi.fn(async (k: string, v: string) => {
      mockRedisStore.set(k, v);
      return "OK";
    }),
    del: vi.fn(async (k: string) => {
      const existed = mockRedisStore.delete(k) || mockRateCounters.delete(k);
      return existed ? 1 : 0;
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
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  verifyAdminSessionToken
} from "../src/core/services/admin-session.service";

const VALID_API_KEY = "ngw_live_test_key_1234567890";
const VALID_PROJECT = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "Helpdesk Internal",
  apiKeyPrefix: "ngw_live_tes",
  apiKeyHash: hashApiKey(VALID_API_KEY),
  rateLimitPerMin: 10,
  isActive: true,
  webhookUrl: null,
  webhookSecretEnc: null,
  createdAt: new Date(),
  updatedAt: new Date()
};

describe("Admin Session Token & Auth/Public API Integration", () => {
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
    process.env.ADMIN_SESSION_SECRET = "test_admin_session_secret_minimum_32_chars_long";
    app = await buildServer();
  });

  beforeEach(() => {
    vi.clearAllMocks();
    mockRedisStore.clear();
    mockRateCounters.clear();
  });

  describe("createAdminSessionToken & verifyAdminSessionToken", () => {
    it("accepts a valid token and returns username and exp", () => {
      const { token, maxAgeSeconds } = createAdminSessionToken("admin");
      expect(maxAgeSeconds).toBe(86400);

      const verified = verifyAdminSessionToken(token);
      expect(verified).not.toBeNull();
      expect(verified?.username).toBe("admin");
      expect(typeof verified?.exp).toBe("number");
    });

    it("rejects tampered tokens", () => {
      const { token } = createAdminSessionToken("admin");
      const [payload, sig] = token.split(".");
      const tamperedPayload = Buffer.from(
        JSON.stringify({ u: "superadmin", exp: Date.now() + 86400 * 1000 }),
        "utf8"
      ).toString("base64url");

      expect(verifyAdminSessionToken(`${tamperedPayload}.${sig}`)).toBeNull();

      const flippedSig =
        sig.slice(0, -1) + (sig.endsWith("a") ? "b" : "a");
      expect(verifyAdminSessionToken(`${payload}.${flippedSig}`)).toBeNull();
      expect(verifyAdminSessionToken("invalid-token")).toBeNull();
    });

    it("rejects expired tokens", () => {
      vi.useFakeTimers();
      try {
        const start = new Date("2026-12-28T00:00:00.000Z");
        vi.setSystemTime(start);

        const { token, maxAgeSeconds } = createAdminSessionToken("admin");
        expect(verifyAdminSessionToken(token)).not.toBeNull();

        vi.setSystemTime(new Date(start.getTime() + (maxAgeSeconds + 1) * 1000));
        expect(verifyAdminSessionToken(token)).toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });

    it("uses ADMIN_SESSION_SECRET independently of APP_ENCRYPTION_KEY", async () => {
      const { token } = createAdminSessionToken("admin");

      // Changing APP_ENCRYPTION_KEY should NOT invalidate the session token
      const originalEnc = process.env.APP_ENCRYPTION_KEY;
      process.env.APP_ENCRYPTION_KEY = "another_encryption_key_minimum_32_characters_long";
      expect(verifyAdminSessionToken(token)).not.toBeNull();
      process.env.APP_ENCRYPTION_KEY = originalEnc;

      // Signing with APP_ENCRYPTION_KEY instead of ADMIN_SESSION_SECRET must be rejected
      const crypto = await import("crypto");
      const payloadB64 = token.split(".")[0];
      const wrongSig = crypto
        .createHmac("sha256", process.env.APP_ENCRYPTION_KEY!)
        .update(payloadB64)
        .digest("base64url");
      expect(verifyAdminSessionToken(`${payloadB64}.${wrongSig}`)).toBeNull();
    });
  });

  describe("Admin SPA & Cookie Session Auth", () => {
    it("GET /admin returns 200 or 503 without WWW-Authenticate header (never 401)", async () => {
      const res = await app.inject({ method: "GET", url: "/admin" });
      expect([200, 503]).toContain(res.statusCode);
      expect(res.statusCode).not.toBe(401);
      expect(res.headers["www-authenticate"]).toBeUndefined();
    });

    it("GET /api/admin/projects without cookie/BasicAuth returns 401 without WWW-Authenticate", async () => {
      const res = await app.inject({ method: "GET", url: "/api/admin/projects" });
      expect(res.statusCode).toBe(401);
      expect(res.headers["www-authenticate"]).toBeUndefined();
    });

    it("POST /api/admin/auth/login sets ngw_admin_session cookie that grants access to /me and /projects", async () => {
      const loginRes = await app.inject({
        method: "POST",
        url: "/api/admin/auth/login",
        payload: {
          username: "admin",
          password: "test_admin_pass_123"
        }
      });

      expect(loginRes.statusCode).toBe(200);
      expect(loginRes.json()).toEqual({ authenticated: true, username: "admin" });

      const setCookie = loginRes.headers["set-cookie"];
      const cookieStr = Array.isArray(setCookie) ? setCookie[0] : setCookie;
      expect(cookieStr).toBeDefined();
      expect(cookieStr).toContain(`${ADMIN_SESSION_COOKIE}=`);

      const cookiePair = cookieStr!.split(";")[0];

      const meRes = await app.inject({
        method: "GET",
        url: "/api/admin/auth/me",
        headers: { cookie: cookiePair }
      });
      expect(meRes.statusCode).toBe(200);
      expect(meRes.json()).toEqual({ authenticated: true, username: "admin" });

      vi.mocked(prisma.project.findMany).mockResolvedValue([
        { ...VALID_PROJECT, smtpHost: null, _count: { logs: 0 } }
      ] as never);
      const projectsRes = await app.inject({
        method: "GET",
        url: "/api/admin/projects",
        headers: { cookie: cookiePair }
      });
      expect(projectsRes.statusCode).toBe(200);
      expect(projectsRes.json().data).toHaveLength(1);
    });
  });

  describe("Public API Bearer Auth & Job Cancellation", () => {
    it("POST /api/v1/notify and GET /api/v1/logs accept Authorization: Bearer <api_key>", async () => {
      vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);
      vi.mocked(prisma.notificationLog.create).mockResolvedValue({
        id: "55555555-5555-4555-8555-555555555555"
      } as never);

      const notifyRes = await app.inject({
        method: "POST",
        url: "/api/v1/notify",
        headers: { authorization: `Bearer ${VALID_API_KEY}` },
        payload: { channel: "whatsapp", recipient: "081234567890", message: "Halo Bearer" }
      });
      expect(notifyRes.statusCode).toBe(202);
      expect(notifyRes.json()).toMatchObject({
        job_id: "55555555-5555-4555-8555-555555555555",
        status: "queued"
      });

      vi.mocked(prisma.notificationLog.findMany).mockResolvedValue([] as never);
      vi.mocked(prisma.notificationLog.count).mockResolvedValue(0 as never);

      const logsRes = await app.inject({
        method: "GET",
        url: "/api/v1/logs",
        headers: { authorization: `Bearer ${VALID_API_KEY}` }
      });
      expect(logsRes.statusCode).toBe(200);
      expect(logsRes.json().data).toEqual([]);
    });

    it("POST /api/v1/notify/:job_id/cancel cancels a scheduled job and rejects an already sent job", async () => {
      vi.mocked(prisma.project.findUnique).mockResolvedValue(VALID_PROJECT as never);

      const scheduledJobId = "66666666-6666-4666-8666-666666666666";
      vi.mocked(prisma.notificationLog.findFirst).mockResolvedValueOnce({
        id: scheduledJobId,
        projectId: VALID_PROJECT.id,
        channel: "whatsapp",
        status: "scheduled"
      } as never);
      vi.mocked(prisma.notificationLog.update).mockResolvedValue({
        id: scheduledJobId,
        status: "cancelled"
      } as never);

      const cancelOkRes = await app.inject({
        method: "POST",
        url: `/api/v1/notify/${scheduledJobId}/cancel`,
        headers: { "x-api-key": VALID_API_KEY }
      });
      expect(cancelOkRes.statusCode).toBe(200);
      expect(cancelOkRes.json()).toEqual({
        job_id: scheduledJobId,
        status: "cancelled"
      });

      const sentJobId = "77777777-7777-4777-8777-777777777777";
      vi.mocked(prisma.notificationLog.findFirst).mockResolvedValueOnce({
        id: sentJobId,
        projectId: VALID_PROJECT.id,
        channel: "whatsapp",
        status: "sent"
      } as never);

      const cancelSentRes = await app.inject({
        method: "POST",
        url: `/api/v1/notify/${sentJobId}/cancel`,
        headers: { "x-api-key": VALID_API_KEY }
      });
      expect(cancelSentRes.statusCode).toBe(400);
      expect(cancelSentRes.json().error.code).toBe("INVALID_CANCEL_STATE");
    });

    it("GET /api/v1/wa/groups returns 404 (removed for tenant isolation)", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/wa/groups",
        headers: { "x-api-key": VALID_API_KEY }
      });
      expect(res.statusCode).toBe(404);
    });

    it("blocks cross-origin CSRF mutating requests on cookie-authenticated admin routes", async () => {
      const { token } = createAdminSessionToken("admin", false);
      const res = await app.inject({
        method: "POST",
        url: "/api/admin/projects",
        headers: {
          host: "notify.example.com",
          origin: "https://evil.example.net",
          cookie: `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`
        },
        payload: { name: "Evil Project" }
      });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("CSRF_ORIGIN_MISMATCH");
    });

    it("rejects non-UUID params on admin routes with 400 INVALID_ID", async () => {
      const { token } = createAdminSessionToken("admin", false);
      const res = await app.inject({
        method: "GET",
        url: "/api/admin/projects/not-a-valid-uuid",
        headers: {
          cookie: `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`
        }
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe("INVALID_ID");
    });

    it("sets defense-in-depth security headers and no-store on /api/ responses", async () => {
      const res = await app.inject({
        method: "GET",
        url: "/api/v1/status",
        headers: { "x-api-key": VALID_API_KEY }
      });
      expect(res.statusCode).toBe(200);
      expect(res.headers["x-content-type-options"]).toBe("nosniff");
      expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
      expect(res.headers["referrer-policy"]).toBe("strict-origin-when-cross-origin");
      expect(res.headers["cache-control"]).toBe("no-store");
      const body = res.json();
      expect(["working", "offline"]).toContain(body.whatsapp.status);
      expect(body.email.status).toBe("ready");
      expect(body.whatsapp.quota).toEqual({
        hour_used: 0,
        hour_limit: 0,
        day_used: 0,
        day_limit: 0
      });
    });

    it("POST /api/v1/notify/batch validates and enqueues multiple notifications", async () => {
      vi.mocked(prisma.notificationLog.create).mockResolvedValue({
        id: "88888888-8888-4888-8888-888888888888"
      } as never);

      const res = await app.inject({
        method: "POST",
        url: "/api/v1/notify/batch",
        headers: { "x-api-key": VALID_API_KEY },
        payload: {
          items: [
            {
              channel: "whatsapp",
              recipient: "081234567890",
              message: "OTP 123456",
              priority: "high",
              idempotency_key: "batch-otp-1"
            },
            {
              channel: "whatsapp",
              recipient: "abcdefghij", // invalid phone (non-digits, >= 8 chars)
              message: "Should fail"
            }
          ]
        }
      });

      expect(res.statusCode).toBe(202);
      const body = res.json();
      expect(body.total).toBe(2);
      expect(body.accepted).toBe(1);
      expect(body.failed).toBe(1);
      expect(body.results[0].ok).toBe(true);
      expect(body.results[0].priority).toBe("high");
      expect(body.results[1].ok).toBe(false);
      expect(body.results[1].error.code).toBe("INVALID_PHONE_NUMBER");
    });

    it("revokes session token server-side on logout and rate-limits failed Basic Auth", async () => {
      const { token } = createAdminSessionToken("admin", false);
      const cookie = `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(token)}`;

      const beforeLogout = await app.inject({
        method: "GET",
        url: "/api/admin/auth/me",
        headers: { cookie }
      });
      expect(beforeLogout.statusCode).toBe(200);

      const logoutRes = await app.inject({
        method: "POST",
        url: "/api/admin/auth/logout",
        headers: { cookie }
      });
      expect(logoutRes.statusCode).toBe(200);

      // Reusing stolen/old cookie after logout must be rejected (401)
      const afterLogout = await app.inject({
        method: "GET",
        url: "/api/admin/auth/me",
        headers: { cookie }
      });
      expect(afterLogout.statusCode).toBe(401);

      // Brute-forcing Authorization: Basic must hit 429 after 10 failures
      const badBasic = "Basic " + Buffer.from("admin:wrongpassword").toString("base64");
      for (let i = 0; i < 10; i++) {
        const failRes = await app.inject({
          method: "GET",
          url: "/api/admin/projects",
          headers: { authorization: badBasic }
        });
        expect(failRes.statusCode).toBe(401);
      }

      const lockedRes = await app.inject({
        method: "GET",
        url: "/api/admin/projects",
        headers: { authorization: badBasic }
      });
      expect(lockedRes.statusCode).toBe(429);
      expect(lockedRes.json().error.code).toBe("TOO_MANY_REQUESTS");
    });
  });
});
