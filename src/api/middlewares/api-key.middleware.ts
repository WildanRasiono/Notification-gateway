import { FastifyReply, FastifyRequest } from "fastify";
import { prisma } from "../../db/prisma";
import { hashApiKey } from "../../core/utils/crypto";

export interface AuthenticatedProject {
  id: string;
  name: string;
  rateLimitPerMin: number;
}

declare module "fastify" {
  interface FastifyRequest {
    project?: AuthenticatedProject;
  }
}

function extractApiKey(headers: FastifyRequest["headers"]): string | null {
  const rawApiKey = headers["x-api-key"];
  if (typeof rawApiKey === "string" && rawApiKey.trim()) {
    return rawApiKey.trim();
  }

  const rawAuth = headers.authorization;
  if (typeof rawAuth === "string") {
    const match = /^bearer\s+(.+)$/i.exec(rawAuth.trim());
    if (match && match[1].trim()) {
      return match[1].trim();
    }
  }

  return null;
}

export async function apiKeyMiddleware(
  request: FastifyRequest,
  reply: FastifyReply
): Promise<void> {
  const rawKey = extractApiKey(request.headers);
  if (!rawKey) {
    return reply.code(401).send({
      error: {
        code: "UNAUTHORIZED",
        message: "Header X-API-Key atau Authorization: Bearer wajib disertakan."
      }
    });
  }

  const keyHash = hashApiKey(rawKey);
  const project = await prisma.project.findUnique({
    where: { apiKeyHash: keyHash },
    select: {
      id: true,
      name: true,
      rateLimitPerMin: true,
      isActive: true
    }
  });

  if (!project || !project.isActive) {
    return reply.code(401).send({
      error: {
        code: "INVALID_API_KEY",
        message: "API key tidak valid atau project sedang dinonaktifkan."
      }
    });
  }

  request.project = {
    id: project.id,
    name: project.name,
    rateLimitPerMin: project.rateLimitPerMin
  };
}
