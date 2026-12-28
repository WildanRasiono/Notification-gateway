import crypto from "crypto";
import { getEnv } from "../../config/env";

export const ADMIN_SESSION_COOKIE = "ngw_admin_session";

const DEFAULT_TTL_SECONDS = 86400; // 24 hours
const REMEMBER_ME_TTL_SECONDS = 604800; // 7 days

interface AdminSessionPayload {
  u: string;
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
): { token: string; maxAgeSeconds: number } {
  const maxAgeSeconds = rememberMe ? REMEMBER_ME_TTL_SECONDS : DEFAULT_TTL_SECONDS;
  const payload: AdminSessionPayload = {
    u: username,
    exp: Date.now() + maxAgeSeconds * 1000
  };
  const payloadBase64Url = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const signatureBase64Url = signPayload(payloadBase64Url);

  return {
    token: `${payloadBase64Url}.${signatureBase64Url}`,
    maxAgeSeconds
  };
}

export function verifyAdminSessionToken(token: string): { username: string; exp: number } | null {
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

    return { username: decoded.u, exp: decoded.exp };
  } catch {
    return null;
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
