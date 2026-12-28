import { describe, expect, it, vi, beforeEach } from "vitest";
import {
  isBlockedIp,
  validateWebhookUrlSync,
  WebhookService
} from "../src/core/services/webhook.service";
import { CryptoService } from "../src/core/services/crypto.service";

vi.mock("../src/db/prisma", () => ({
  prisma: {
    project: {
      findUnique: vi.fn()
    },
    notificationLog: {
      update: vi.fn()
    }
  }
}));

import { prisma } from "../src/db/prisma";

describe("WebhookService Anti-SSRF & Non-Blocking Delivery", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.DATABASE_URL = "postgresql://u:p@localhost:5432/db";
    process.env.REDIS_URL = "redis://localhost:6379";
    process.env.ADMIN_BASIC_USER = "admin";
    process.env.ADMIN_BASIC_PASS = "test_admin_pass_123";
    process.env.WAHA_API_KEY = "test_waha_key";
    process.env.SMTP_HOST = "smtp.example.com";
    process.env.SMTP_FROM_EMAIL = "noreply@example.com";
    process.env.WEBHOOK_TIMEOUT_MS = "1000";
    process.env.WEBHOOK_MAX_RETRIES = "1";
  });

  it("blocks private, loopback, CGNAT, and link-local IPs", () => {
    expect(isBlockedIp("127.0.0.1")).toBe(true);
    expect(isBlockedIp("10.0.0.5")).toBe(true);
    expect(isBlockedIp("172.16.0.1")).toBe(true);
    expect(isBlockedIp("192.168.1.10")).toBe(true);
    expect(isBlockedIp("100.64.0.1")).toBe(true);
    expect(isBlockedIp("169.254.169.254")).toBe(true);
    expect(isBlockedIp("::1")).toBe(true);
    expect(isBlockedIp("8.8.8.8")).toBe(false);
  });

  it("rejects non-HTTPS and internal Docker/localhost webhook URLs", () => {
    expect(validateWebhookUrlSync("http://example.com/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://localhost/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://postgres:5432/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://redis/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://waha:3000/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://169.254.169.254/latest").valid).toBe(false);
    expect(validateWebhookUrlSync("https://100.64.1.2/hook").valid).toBe(false);
    expect(validateWebhookUrlSync("https://hooks.example.com/notify").valid).toBe(true);
  });

  it("handles webhook failure non-blockingly without mutating primary sent status", async () => {
    const cryptoSvc = new CryptoService("test_app_encryption_key_minimum_32_characters_long");
    const encSecret = cryptoSvc.encrypt("whsec_dummy");

    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      webhookUrl: "https://8.8.8.8/webhook",
      webhookSecretEnc: encSecret
    } as never);
    vi.mocked(prisma.notificationLog.update).mockResolvedValue({} as never);

    const failingFetch = vi.fn().mockRejectedValue(new Error("ECONNREFUSED"));
    const svc = new WebhookService(cryptoSvc, failingFetch as unknown as typeof fetch);

    const result = await svc.dispatchForJob({
      jobId: "job-1",
      projectId: "proj-1",
      channel: "email",
      recipient: "user@example.com",
      status: "sent",
      attempts: 1,
      errorMessage: null
    });

    expect(result).toBe("failed");
    expect(prisma.notificationLog.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: { webhookStatus: "failed" }
    });
  });

  it("sends X-Gateway-Timestamp and X-Gateway-Signature signed over timestamp + '.' + raw_body", async () => {
    const cryptoSvc = new CryptoService("test_app_encryption_key_minimum_32_characters_long");
    const plainSecret = "whsec_replay_test_secret";
    const encSecret = cryptoSvc.encrypt(plainSecret);

    vi.mocked(prisma.project.findUnique).mockResolvedValue({
      webhookUrl: "https://8.8.8.8/webhook",
      webhookSecretEnc: encSecret
    } as never);
    vi.mocked(prisma.notificationLog.update).mockResolvedValue({} as never);

    let capturedHeaders: Record<string, string> = {};
    let capturedBody = "";
    const okFetch = vi.fn(async (_url: string, init?: RequestInit) => {
      capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
      capturedBody = String(init?.body ?? "");
      return new Response("ok", { status: 200 });
    });

    const svc = new WebhookService(cryptoSvc, okFetch as unknown as typeof fetch);
    const result = await svc.dispatchForJob({
      jobId: "job-2",
      projectId: "proj-1",
      channel: "whatsapp",
      recipient: "6281234567890",
      status: "sent",
      attempts: 1,
      errorMessage: null
    });

    expect(result).toBe("delivered");
    const parsedBody = JSON.parse(capturedBody) as { event: string; status: string };
    expect(parsedBody.event).toBe("notification.sent");
    expect(parsedBody.status).toBe("sent");

    const ts = capturedHeaders["X-Gateway-Timestamp"];
    const sig = capturedHeaders["X-Gateway-Signature"];
    expect(ts).toMatch(/^\d+$/);
    expect(sig).toMatch(/^sha256=[0-9a-f]{64}$/);
    expect(cryptoSvc.verifySignature(`${ts}.${capturedBody}`, plainSecret, sig)).toBe(true);
    expect(cryptoSvc.verifySignature(capturedBody, plainSecret, sig)).toBe(false);
  });
});
