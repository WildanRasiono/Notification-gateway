import { describe, it, expect, vi } from "vitest";
import type Redis from "ioredis";
import { generateTotpCode, verifyTotpCode } from "../src/core/services/totp.service";
import {
  createAdminSessionToken,
  isAdminSessionRevoked,
  revokeAdminSession,
  revokeAllAdminSessions,
  verifyAdminSessionToken
} from "../src/core/services/admin-session.service";

describe("TOTP 2FA Service (RFC 6238)", () => {
  // RFC 6238 SHA-1 test secret ("12345678901234567890" in Base32)
  const SECRET = "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ";

  it("generates and verifies 6-digit TOTP codes with ±1 step drift tolerance", () => {
    const nowMs = 1_700_000_000_000;
    const codeNow = generateTotpCode(SECRET, nowMs);
    expect(codeNow).toMatch(/^\d{6}$/);

    expect(verifyTotpCode(SECRET, codeNow, nowMs)).toBe(true);
    expect(verifyTotpCode(SECRET, codeNow, nowMs + 30_000)).toBe(true);
    expect(verifyTotpCode(SECRET, codeNow, nowMs - 30_000)).toBe(true);
    expect(verifyTotpCode(SECRET, codeNow, nowMs + 90_000)).toBe(false);
    expect(verifyTotpCode(SECRET, "000000", nowMs)).toBe(false);
    expect(verifyTotpCode(SECRET, "abc123", nowMs)).toBe(false);
  });
});

describe("Admin Session Revocation (jti & Logout-All)", () => {
  function createMockRedis() {
    const store = new Map<string, string>();
    return {
      get: vi.fn(async (k: string) => store.get(k) ?? null),
      set: vi.fn(async (k: string, v: string) => {
        store.set(k, v);
        return "OK";
      })
    } as unknown as Redis;
  }

  it("revokes individual session jti on logout", async () => {
    const redis = createMockRedis();
    const { token } = createAdminSessionToken("admin", false);
    const session = verifyAdminSessionToken(token)!;
    expect(session.jti).toBeTruthy();

    expect(await isAdminSessionRevoked(redis, session)).toBe(false);
    await revokeAdminSession(redis, session.jti, session.exp);
    expect(await isAdminSessionRevoked(redis, session)).toBe(true);
  });

  it("revokes all existing sessions via revokeAllAdminSessions", async () => {
    const redis = createMockRedis();
    const { token } = createAdminSessionToken("admin", true);
    const session = verifyAdminSessionToken(token)!;

    expect(await isAdminSessionRevoked(redis, session)).toBe(false);
    await revokeAllAdminSessions(redis);
    expect(await isAdminSessionRevoked(redis, session)).toBe(true);
  });
});
