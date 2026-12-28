import { FastifyReply, FastifyRequest } from "fastify";
import { getRedisConnection } from "../../db/redis";

/**
 * Fixed-window rate limiter per project berbasis Redis (window 60 detik).
 */
export async function rateLimitMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const project = request.project;
  if (!project) return;

  const redis = getRedisConnection();
  const minuteBucket = Math.floor(Date.now() / 60_000);
  const key = `ngw:rl:${project.id}:${minuteBucket}`;

  const currentCount = await redis.incr(key);
  if (currentCount === 1) {
    await redis.expire(key, 65);
  }

  if (currentCount > project.rateLimitPerMin) {
    const retryAfterSeconds = 60 - (Math.floor(Date.now() / 1000) % 60);
    reply.header("Retry-After", String(retryAfterSeconds));
    return reply.code(429).send({
      error: {
        code: "RATE_LIMIT_EXCEEDED",
        message: `Batas ${project.rateLimitPerMin} permintaan per menit untuk project "${project.name}" tercapai.`
      }
    });
  }
}
