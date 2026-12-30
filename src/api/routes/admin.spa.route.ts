import fs from "fs";
import path from "path";
import { FastifyInstance } from "fastify";

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".json": "application/json; charset=utf-8",
  ".woff2": "font/woff2"
};

export async function registerAdminSpaRoutes(app: FastifyInstance): Promise<void> {
  const distDir = path.resolve(process.cwd(), "web", "dist");
  const indexHtmlPath = path.join(distDir, "index.html");

  const serveFile = (filePath: string, reply: { header: (k: string, v: string) => unknown; code: (n: number) => { send: (b: unknown) => unknown } }) => {
    const ext = path.extname(filePath).toLowerCase();
    reply.header("Content-Type", MIME_TYPES[ext] ?? "application/octet-stream");
    if (ext === ".html") {
      reply.header("Cache-Control", "no-store");
    } else {
      reply.header("Cache-Control", "public, max-age=31536000, immutable");
    }
    return reply.code(200).send(fs.readFileSync(filePath));
  };

  app.get("/admin", async (_request, reply) => {
    if (!fs.existsSync(indexHtmlPath)) {
      return reply.code(503).send({
        error: {
          code: "ADMIN_SPA_NOT_BUILT",
          message: "Frontend Admin Dashboard belum di-build (web/dist/index.html tidak ditemukan)."
        }
      });
    }
    return serveFile(indexHtmlPath, reply);
  });

  app.get<{ Params: { "*": string } }>("/admin/*", async (request, reply) => {
    const wildcard = request.params["*"] || "";
    // Do not intercept Bull Board (/admin/queues)
    if (wildcard === "queues" || wildcard.startsWith("queues/")) {
      return reply.callNotFound();
    }

    const safeRelPath = path.normalize(wildcard).replace(/^(\.\.(\/|\\|$))+/, "");
    const candidatePath = path.resolve(distDir, safeRelPath);
    const relativeToDist = path.relative(distDir, candidatePath);
    const isInsideDist =
      relativeToDist !== "" &&
      !relativeToDist.startsWith("..") &&
      !path.isAbsolute(relativeToDist);

    if (
      safeRelPath &&
      isInsideDist &&
      fs.existsSync(candidatePath) &&
      fs.statSync(candidatePath).isFile()
    ) {
      return serveFile(candidatePath, reply);
    }

    if (!fs.existsSync(indexHtmlPath)) {
      return reply.code(503).send({
        error: {
          code: "ADMIN_SPA_NOT_BUILT",
          message: "Frontend Admin Dashboard belum di-build (web/dist/index.html tidak ditemukan)."
        }
      });
    }

    return serveFile(indexHtmlPath, reply);
  });
}
