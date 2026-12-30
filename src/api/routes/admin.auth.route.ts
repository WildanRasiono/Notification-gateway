import crypto from "crypto";
import { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { getEnv } from "../../config/env";
import { getRedisConnection } from "../../db/redis";
import {
  ADMIN_SESSION_COOKIE,
  clearLoginRateLimit,
  createAdminSessionToken,
  isAdminSessionRevoked,
  isLoginIpRateLimited,
  parseCookieHeader,
  recordFailedLoginAttempt,
  revokeAdminSession,
  revokeAllAdminSessions,
  verifyAdminSessionToken
} from "../../core/services/admin-session.service";
import { verifyTotpCode } from "../../core/services/totp.service";
import { adminBasicAuthMiddleware } from "../middlewares/basic-auth.middleware";

const loginSchema = z.object({
  username: z.string().min(1, "Username wajib diisi"),
  password: z.string().min(1, "Password wajib diisi"),
  remember_me: z.boolean().optional(),
  totp_code: z.string().trim().optional()
});

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function buildSessionCookieHeader(
  _request: FastifyRequest,
  value: string,
  maxAgeSeconds: number
): string {
  const isSecure = getEnv().NODE_ENV === "production";
  const parts = [
    `${ADMIN_SESSION_COOKIE}=${encodeURIComponent(value)}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

export async function registerAdminAuthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/admin/auth/config", async (_request, reply) => {
    const env = getEnv();
    return reply.code(200).send({
      totp_required: Boolean(env.ADMIN_TOTP_SECRET)
    });
  });

  app.post("/api/admin/auth/login", async (request, reply) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Payload login tidak valid."
        }
      });
    }

    const redis = getRedisConnection();
    if (await isLoginIpRateLimited(redis, request.ip)) {
      return reply.code(429).send({
        error: {
          code: "TOO_MANY_REQUESTS",
          message: "Terlalu banyak percobaan login gagal. Coba lagi dalam 15 menit."
        }
      });
    }

    const env = getEnv();
    const userOk = safeEqual(parsed.data.username, env.ADMIN_BASIC_USER);
    const passOk = safeEqual(parsed.data.password, env.ADMIN_BASIC_PASS);

    if (!userOk || !passOk) {
      await recordFailedLoginAttempt(redis, request.ip);
      return reply.code(401).send({
        error: {
          code: "ADMIN_AUTH_INVALID",
          message: "Username atau password admin salah."
        }
      });
    }

    if (env.ADMIN_TOTP_SECRET) {
      const code = parsed.data.totp_code ?? "";
      if (!verifyTotpCode(env.ADMIN_TOTP_SECRET, code)) {
        await recordFailedLoginAttempt(redis, request.ip);
        return reply.code(401).send({
          error: {
            code: "ADMIN_TOTP_INVALID",
            message: "Kode 2FA (TOTP 6 digit) tidak valid atau kedaluwarsa."
          }
        });
      }
    }

    await clearLoginRateLimit(redis, request.ip);

    const { token, maxAgeSeconds } = createAdminSessionToken(
      env.ADMIN_BASIC_USER,
      Boolean(parsed.data.remember_me)
    );
    reply.header("Set-Cookie", buildSessionCookieHeader(request, token, maxAgeSeconds));

    return reply.code(200).send({
      authenticated: true,
      username: env.ADMIN_BASIC_USER
    });
  });

  app.post("/api/admin/auth/logout", async (request, reply) => {
    const sessionToken = parseCookieHeader(request.headers.cookie, ADMIN_SESSION_COOKIE);
    if (sessionToken) {
      const session = verifyAdminSessionToken(sessionToken);
      if (session) {
        await revokeAdminSession(getRedisConnection(), session.jti, session.exp);
      }
    }
    reply.header("Set-Cookie", buildSessionCookieHeader(request, "", 0));
    return reply.code(200).send({ authenticated: false });
  });

  app.post(
    "/api/admin/auth/logout-all",
    { preHandler: [adminBasicAuthMiddleware] },
    async (request, reply) => {
      await revokeAllAdminSessions(getRedisConnection());
      reply.header("Set-Cookie", buildSessionCookieHeader(request, "", 0));
      return reply.code(200).send({ authenticated: false, revoked_all: true });
    }
  );

  app.get("/api/admin/auth/me", async (request, reply) => {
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
        return reply.code(200).send({
          authenticated: true,
          username: session.username
        });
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
          return reply.code(200).send({
            authenticated: true,
            username: env.ADMIN_BASIC_USER
          });
        }
      }
      await recordFailedLoginAttempt(redis, request.ip);
    }

    return reply.code(401).send({
      error: {
        code: "ADMIN_AUTH_REQUIRED",
        message: "Belum login."
      }
    });
  });
}
