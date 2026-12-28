import crypto from "crypto";
import { FastifyReply, FastifyRequest } from "fastify";
import { getEnv } from "../../config/env";
import {
  ADMIN_SESSION_COOKIE,
  parseCookieHeader,
  verifyAdminSessionToken
} from "../../core/services/admin-session.service";

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export async function adminBasicAuthMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const env = getEnv();

  const sessionToken = parseCookieHeader(request.headers.cookie, ADMIN_SESSION_COOKIE);
  if (sessionToken) {
    const session = verifyAdminSessionToken(sessionToken);
    if (session && safeEqual(session.username, env.ADMIN_BASIC_USER)) {
      return;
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
        return;
      }
    }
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
