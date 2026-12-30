import { FastifyInstance } from "fastify";
import { z } from "zod";
import { prisma } from "../../db/prisma";

const SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const listTemplatesQuerySchema = z.object({
  channel: z.enum(["whatsapp", "email"]).optional()
});

const createTemplateSchema = z
  .object({
    slug: z
      .string()
      .trim()
      .min(1, "Slug wajib diisi")
      .max(80)
      .regex(SLUG_REGEX, "Slug harus berupa kebab-case (huruf kecil, angka, dan tanda hubung)"),
    name: z.string().trim().min(1, "Nama template wajib diisi").max(120),
    channel: z.enum(["whatsapp", "email"]),
    subject_template: z.string().trim().max(255).nullable().optional(),
    body_template: z.string().min(1, "body_template wajib diisi").max(20000),
    html_template: z.string().max(50000).nullable().optional()
  })
  .superRefine((data, ctx) => {
    if (data.channel === "email" && !data.subject_template?.trim()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["subject_template"],
        message: "subject_template wajib diisi untuk channel email"
      });
    }
  });

const updateTemplateSchema = z.object({
  name: z.string().trim().min(1, "Nama template tidak boleh kosong").max(120).optional(),
  subject_template: z.string().trim().max(255).nullable().optional(),
  body_template: z.string().min(1, "body_template tidak boleh kosong").max(20000).optional(),
  html_template: z.string().max(50000).nullable().optional()
});

function formatTemplate(template: {
  id: string;
  projectId: string;
  slug: string;
  name: string;
  channel: "whatsapp" | "email";
  subjectTemplate: string | null;
  bodyTemplate: string;
  htmlTemplate: string | null;
  createdAt: Date;
  updatedAt: Date;
}) {
  return {
    id: template.id,
    project_id: template.projectId,
    slug: template.slug,
    name: template.name,
    channel: template.channel,
    subject_template: template.subjectTemplate,
    body_template: template.bodyTemplate,
    html_template: template.htmlTemplate,
    created_at: template.createdAt.toISOString(),
    updated_at: template.updatedAt.toISOString()
  };
}

export async function registerAdminTemplatesRoutes(app: FastifyInstance): Promise<void> {
  // GET /api/admin/projects/:id/templates
  app.get<{ Params: { id: string } }>(
    "/api/admin/projects/:id/templates",
    async (request, reply) => {
      if (!UUID_REGEX.test(request.params.id)) {
        return reply.code(400).send({
          error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
        });
      }
      const parsedQuery = listTemplatesQuerySchema.safeParse(request.query ?? {});
      if (!parsedQuery.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: parsedQuery.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const project = await prisma.project.findUnique({
        where: { id: request.params.id },
        select: { id: true }
      });
      if (!project) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
        });
      }

      const templates = await prisma.messageTemplate.findMany({
        where: {
          projectId: project.id,
          ...(parsedQuery.data.channel ? { channel: parsedQuery.data.channel } : {})
        },
        orderBy: { createdAt: "desc" }
      });

      return reply.code(200).send({
        data: templates.map(formatTemplate)
      });
    }
  );

  // POST /api/admin/projects/:id/templates
  app.post<{ Params: { id: string } }>(
    "/api/admin/projects/:id/templates",
    async (request, reply) => {
      if (!UUID_REGEX.test(request.params.id)) {
        return reply.code(400).send({
          error: { code: "INVALID_ID", message: "Format ID project harus UUID valid." }
        });
      }
      const parsed = createTemplateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const project = await prisma.project.findUnique({
        where: { id: request.params.id },
        select: { id: true }
      });
      if (!project) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Project tidak ditemukan." }
        });
      }

      const existing = await prisma.messageTemplate.findUnique({
        where: {
          projectId_slug: {
            projectId: project.id,
            slug: parsed.data.slug
          }
        },
        select: { id: true }
      });
      if (existing) {
        return reply.code(409).send({
          error: {
            code: "DUPLICATE_SLUG",
            message: `Slug template '${parsed.data.slug}' sudah digunakan pada project ini.`
          }
        });
      }

      const created = await prisma.messageTemplate.create({
        data: {
          projectId: project.id,
          slug: parsed.data.slug,
          name: parsed.data.name,
          channel: parsed.data.channel,
          subjectTemplate: parsed.data.subject_template?.trim() || null,
          bodyTemplate: parsed.data.body_template,
          htmlTemplate: parsed.data.html_template ?? null
        }
      });

      return reply.code(201).send(formatTemplate(created));
    }
  );

  // PATCH /api/admin/templates/:template_id
  app.patch<{ Params: { template_id: string } }>(
    "/api/admin/templates/:template_id",
    async (request, reply) => {
      if (!UUID_REGEX.test(request.params.template_id)) {
        return reply.code(400).send({
          error: { code: "INVALID_ID", message: "Format template_id harus UUID valid." }
        });
      }
      const parsed = updateTemplateSchema.safeParse(request.body);
      if (!parsed.success) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")
          }
        });
      }

      const existing = await prisma.messageTemplate.findUnique({
        where: { id: request.params.template_id }
      });
      if (!existing) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Template tidak ditemukan." }
        });
      }

      if (
        existing.channel === "email" &&
        parsed.data.subject_template !== undefined &&
        !parsed.data.subject_template?.trim()
      ) {
        return reply.code(400).send({
          error: {
            code: "VALIDATION_ERROR",
            message: "subject_template wajib diisi untuk channel email"
          }
        });
      }

      const updated = await prisma.messageTemplate.update({
        where: { id: existing.id },
        data: {
          ...(parsed.data.name !== undefined ? { name: parsed.data.name } : {}),
          ...(parsed.data.subject_template !== undefined
            ? { subjectTemplate: parsed.data.subject_template?.trim() || null }
            : {}),
          ...(parsed.data.body_template !== undefined
            ? { bodyTemplate: parsed.data.body_template }
            : {}),
          ...(parsed.data.html_template !== undefined
            ? { htmlTemplate: parsed.data.html_template }
            : {})
        }
      });

      return reply.code(200).send(formatTemplate(updated));
    }
  );

  // DELETE /api/admin/templates/:template_id
  app.delete<{ Params: { template_id: string } }>(
    "/api/admin/templates/:template_id",
    async (request, reply) => {
      if (!UUID_REGEX.test(request.params.template_id)) {
        return reply.code(400).send({
          error: { code: "INVALID_ID", message: "Format template_id harus UUID valid." }
        });
      }
      const existing = await prisma.messageTemplate.findUnique({
        where: { id: request.params.template_id },
        select: { id: true }
      });
      if (!existing) {
        return reply.code(404).send({
          error: { code: "NOT_FOUND", message: "Template tidak ditemukan." }
        });
      }

      await prisma.messageTemplate.delete({
        where: { id: existing.id }
      });

      return reply.code(200).send({ deleted: true });
    }
  );
}
