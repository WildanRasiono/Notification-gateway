import crypto from "crypto";
import { FastifyReply, FastifyRequest } from "fastify";
import { getEnv } from "../../config/env";
import { getRedisConnection } from "../../db/redis";
import {
  ADMIN_SESSION_COOKIE,
  clearLoginRateLimit,
  isAdminSessionRevoked,
  isLoginIpRateLimited,
  parseCookieHeader,
  recordFailedLoginAttempt,
  verifyAdminSessionToken
} from "../../core/services/admin-session.service";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

const MUTATING_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

function isSameOriginAllowed(request: FastifyRequest): boolean {
  const host = request.headers.host?.toLowerCase();
  if (!host) return true;

  const origin = request.headers.origin;
  if (typeof origin === "string" && origin.trim()) {
    try {
      return new URL(origin).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  const referer = request.headers.referer;
  if (typeof referer === "string" && referer.trim()) {
    try {
      return new URL(referer).host.toLowerCase() === host;
    } catch {
      return false;
    }
  }

  const fetchSite = request.headers["sec-fetch-site"];
  if (typeof fetchSite === "string" && fetchSite.trim()) {
    return fetchSite === "same-origin" || fetchSite === "none";
  }

  return true;
}

export async function adminBasicAuthMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const env = getEnv();
  const redis = getRedisConnection();

  const sessionToken = parseCookieHeader(request.headers.cookie, ADMIN_SESSION_COOKIE);
  if (sessionToken) {
    const session = verifyAdminSessionToken(sessionToken);
    if (
      session &&
      safeEqual(session.username, env.ADMIN_BASIC_USER) &&
      !(await isAdminSessionRevoked(redis, session))
    ) {
      if (MUTATING_METHODS.has(request.method.toUpperCase()) && !isSameOriginAllowed(request)) {
        return reply.code(403).send({
          error: {
            code: "CSRF_ORIGIN_MISMATCH",
            message: "Permintaan cross-origin ditolak."
          }
        });
      }
      return;
    }
  }

  const authHeader = request.headers.authorization;
  if (env.ADMIN_ALLOW_BASIC_AUTH && authHeader && authHeader.startsWith("Basic ")) {
    if (await isLoginIpRateLimited(redis, request.ip)) {
      return reply.code(429).send({
        error: {
          code: "TOO_MANY_REQUESTS",
          message: "Terlalu banyak percobaan autentikasi gagal. Coba lagi dalam 15 menit."
        }
      });
    }

    const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
    const separatorIndex = decoded.indexOf(":");
    if (separatorIndex !== -1) {
      const user = decoded.slice(0, separatorIndex);
      const pass = decoded.slice(separatorIndex + 1);
      if (safeEqual(user, env.ADMIN_BASIC_USER) && safeEqual(pass, env.ADMIN_BASIC_PASS)) {
        await clearLoginRateLimit(redis, request.ip);
        return;
      }
    }

    await recordFailedLoginAttempt(redis, request.ip);
  }

  const isHtmlNavigation =
    request.method === "GET" &&
    (request.headers.accept ?? "").includes("text/html") &&
    !request.url.startsWith("/api/");

  if (isHtmlNavigation) {
    return reply.redirect("/admin");
  }

  return reply.code(401).send({
    error: { code: "ADMIN_AUTH_REQUIRED", message: "Autentikasi admin diperlukan." }
  });
}
