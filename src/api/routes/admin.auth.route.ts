import crypto from "crypto";
import { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { getEnv } from "../../config/env";
import { getRedisConnection } from "../../db/redis";
import {
  ADMIN_SESSION_COOKIE,
  createAdminSessionToken,
  parseCookieHeader,
  verifyAdminSessionToken
} from "../../core/services/admin-session.service";

const LOGIN_RATE_LIMIT_MAX = 10;
const LOGIN_RATE_LIMIT_WINDOW_SECONDS = 900;

const loginSchema = z.object({
  username: z.string().min(1, "Username wajib diisi"),
  password: z.string().min(1, "Password wajib diisi"),
  remember_me: z.boolean().optional()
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
    const rlKey = `login_rl:${request.ip}`;
    const currentAttempts = Number((await redis.get(rlKey)) ?? 0);

    if (currentAttempts >= LOGIN_RATE_LIMIT_MAX) {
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
      const count = await redis.incr(rlKey);
      const ttl = count === 1 ? -1 : await redis.ttl(rlKey);
      if (count === 1 || ttl === -1) {
        await redis.expire(rlKey, LOGIN_RATE_LIMIT_WINDOW_SECONDS);
      }
      return reply.code(401).send({
        error: {
          code: "ADMIN_AUTH_INVALID",
          message: "Username atau password admin salah."
        }
      });
    }

    await redis.del(rlKey);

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
    reply.header("Set-Cookie", buildSessionCookieHeader(request, "", 0));
    return reply.code(200).send({ authenticated: false });
  });

  app.get("/api/admin/auth/me", async (request, reply) => {
    const env = getEnv();

    const sessionToken = parseCookieHeader(request.headers.cookie, ADMIN_SESSION_COOKIE);
    if (sessionToken) {
      const session = verifyAdminSessionToken(sessionToken);
      if (session && safeEqual(session.username, env.ADMIN_BASIC_USER)) {
        return reply.code(200).send({
          authenticated: true,
          username: session.username
        });
      }
    }

    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.startsWith("Basic ")) {
      const decoded = Buffer.from(authHeader.slice(6), "base64").toString("utf8");
      const separatorIndex = decoded.indexOf(":");
      if (separatorIndex !== -1) {
        const user = decoded.slice(0, separatorIndex);
        const pass = decoded.slice(separatorIndex + 1);
        if (safeEqual(user, env.ADMIN_BASIC_USER) && safeEqual(pass, env.ADMIN_BASIC_PASS)) {
          return reply.code(200).send({
            authenticated: true,
            username: env.ADMIN_BASIC_USER
          });
        }
      }
    }

    return reply.code(401).send({
      error: {
        code: "ADMIN_AUTH_REQUIRED",
        message: "Belum login."
      }
    });
  });
}
