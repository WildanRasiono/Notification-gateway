import crypto from "crypto";
import type Redis from "ioredis";
import { getEnv } from "../../config/env";

export const ADMIN_SESSION_COOKIE = "ngw_admin_session";
export const LOGIN_RATE_LIMIT_MAX = 10;
export const LOGIN_RATE_LIMIT_WINDOW_SECONDS = 900;

const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const REMEMBER_ME_TTL_SECONDS = 604800; // 7 days
const REVOKED_PREFIX = "ngw:admin_revoked:";
const REVOKED_BEFORE_KEY = "ngw:admin_revoked_before";

interface AdminSessionPayload {
  u: string;
  jti: string;
  iat: number;
  exp: number;
}

export interface VerifiedAdminSession {
  username: string;
  jti?: string;
  iat?: number;
  exp: number;
}

function signPayload(payloadBase64Url: string): string {
  const { ADMIN_SESSION_SECRET } = getEnv();
  return crypto
    .createHmac("sha256", ADMIN_SESSION_SECRET)
    .update(payloadBase64Url)
    .digest("base64url");
}

export function createAdminSessionToken(
  username: string,
  rememberMe = false
): { token: string; maxAgeSeconds: number; jti: string } {
  const maxAgeSeconds = rememberMe ? REMEMBER_ME_TTL_SECONDS : DEFAULT_TTL_SECONDS;
  const now = Date.now();
  const jti = crypto.randomUUID();
  const payload: AdminSessionPayload = {
    u: username,
    jti,
    iat: now,
    exp: now + maxAgeSeconds * 1000
  };
  const payloadBase64Url = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signatureBase64Url = signPayload(payloadBase64Url);

  return {
    token: `${payloadBase64Url}.${signatureBase64Url}`,
    maxAgeSeconds,
    jti
  };
}

export function verifyAdminSessionToken(token: string): VerifiedAdminSession | null {
  if (!token || typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [payloadBase64Url, signatureBase64Url] = parts;
  if (!payloadBase64Url || !signatureBase64Url) return null;

  const expectedSignature = signPayload(payloadBase64Url);
  const sigBuf = Buffer.from(signatureBase64Url, "utf8");
  const expectedBuf = Buffer.from(expectedSignature, "utf8");

  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  try {
    const decoded = JSON.parse(
      Buffer.from(payloadBase64Url, "base64url").toString("utf8")
    ) as Partial<AdminSessionPayload>;

    if (
      typeof decoded.u !== "string" ||
      decoded.u.length === 0 ||
      typeof decoded.exp !== "number" ||
      !Number.isFinite(decoded.exp)
    ) {
      return null;
    }

    if (Date.now() > decoded.exp) {
      return null;
    }

    return {
      username: decoded.u,
      jti: typeof decoded.jti === "string" ? decoded.jti : undefined,
      iat: typeof decoded.iat === "number" ? decoded.iat : undefined,
      exp: decoded.exp
    };
  } catch {
    return null;
  }
}

export async function revokeAdminSession(
  redis: Redis,
  jti: string | undefined,
  expMs: number
): Promise<void> {
  if (!jti) return;
  const remainingSec = Math.max(60, Math.ceil((expMs - Date.now()) / 1000));
  await redis.set(`${REVOKED_PREFIX}${jti}`, "1", "EX", remainingSec);
}

export async function revokeAllAdminSessions(redis: Redis): Promise<void> {
  await redis.set(REVOKED_BEFORE_KEY, String(Date.now()), "EX", REMEMBER_ME_TTL_SECONDS + 3600);
}

export async function isAdminSessionRevoked(
  redis: Redis,
  session: VerifiedAdminSession
): Promise<boolean> {
  const [jtiRevoked, revokedBeforeRaw] = await Promise.all([
    session.jti ? redis.get(`${REVOKED_PREFIX}${session.jti}`) : Promise.resolve(null),
    redis.get(REVOKED_BEFORE_KEY)
  ]);

  if (jtiRevoked !== null) {
    return true;
  }
  if (revokedBeforeRaw !== null) {
    const revokedBefore = Number(revokedBeforeRaw);
    if (Number.isFinite(revokedBefore) && (session.iat ?? 0) <= revokedBefore) {
      return true;
    }
  }
  return false;
}

export async function isLoginIpRateLimited(redis: Redis, ip: string): Promise<boolean> {
  const current = Number((await redis.get(`login_rl:${ip}`)) ?? 0);
  return current >= LOGIN_RATE_LIMIT_MAX;
}

export async function recordFailedLoginAttempt(redis: Redis, ip: string): Promise<number> {
  const rlKey = `login_rl:${ip}`;
  const count = await redis.incr(rlKey);
  const ttl = count === 1 ? -1 : await redis.ttl(rlKey);
  if (count === 1 || ttl === -1) {
    await redis.expire(rlKey, LOGIN_RATE_LIMIT_WINDOW_SECONDS);
  }
  return count;
}

export async function clearLoginRateLimit(redis: Redis, ip: string): Promise<void> {
  if (typeof redis.del === "function") {
    await redis.del(`login_rl:${ip}`);
  }
}

export function parseCookieHeader(cookieHeader: string | undefined, name: string): string | null {
  if (!cookieHeader) return null;

  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const trimmed = pair.trim();
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    if (key !== name) continue;

    const rawValue = trimmed.slice(eqIdx + 1).trim();
    try {
      return decodeURIComponent(rawValue);
    } catch {
      return rawValue;
    }
  }

  return null;
}
