import dns from "dns/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  downloadAttachmentSafe,
  validateAttachmentMetaSync,
  validateSmtpHost
} from "../src/core/services/ssrf.service";

describe("SSRF Service", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("validateAttachmentMetaSync", () => {
    it("rejects http:// URLs", () => {
      const res = validateAttachmentMetaSync({
        url: "http://cdn.example.com/file.pdf",
        filename: "file.pdf",
        mimetype: "application/pdf"
      });
      expect(res.valid).toBe(false);
    });

    it("rejects private, loopback, and NetBird (100.64.0.0/10) IPs and internal hostnames", () => {
      const blockedUrls = [
        "https://127.0.0.1/secret.pdf",
        "https://10.0.0.5/secret.pdf",
        "https://172.16.0.1/secret.pdf",
        "https://192.168.1.10/secret.pdf",
        "https://100.64.0.1/secret.pdf",
        "https://100.100.10.20/secret.pdf",
        "https://localhost/secret.pdf",
        "https://redis/secret.pdf",
        "https://service.internal/secret.pdf"
      ];

      for (const url of blockedUrls) {
        const res = validateAttachmentMetaSync({
          url,
          filename: "secret.pdf",
          mimetype: "application/pdf"
        });
        expect(res.valid, `Expected ${url} to be rejected`).toBe(false);
      }
    });

    it("rejects MIME types outside the allowlist", () => {
      const res = validateAttachmentMetaSync({
        url: "https://cdn.example.com/payload.html",
        filename: "payload.html",
        mimetype: "text/html"
      });
      expect(res.valid).toBe(false);
    });

    it("allows valid HTTPS URL, allowed MIME type, and valid filename", () => {
      const res = validateAttachmentMetaSync({
        url: "https://cdn.example.com/files/invoice.pdf",
        filename: "invoice.pdf",
        mimetype: "Application/PDF"
      });
      expect(res.valid).toBe(true);
      if (res.valid) {
        expect(res.mimetype).toBe("application/pdf");
        expect(res.filename).toBe("invoice.pdf");
        expect(res.url.toString()).toBe("https://cdn.example.com/files/invoice.pdf");
      }
    });
  });

  describe("validateSmtpHost", () => {
    it("rejects localhost, redis, 127.0.0.1, and 100.64.x.x", async () => {
      const blockedHosts = ["localhost", "redis", "127.0.0.1", "100.64.0.1", "100.64.25.10"];
      for (const host of blockedHosts) {
        const res = await validateSmtpHost(host);
        expect(res.valid, `Expected SMTP host ${host} to be rejected`).toBe(false);
      }
    });

    it("allows public SMTP host resolving to public IP", async () => {
      vi.spyOn(dns, "lookup").mockResolvedValue([
        { address: "93.184.216.34", family: 4 }
      ] as never);

      const res = await validateSmtpHost("smtp.example.com");
      expect(res).toEqual({ valid: true });
    });
  });

  describe("downloadAttachmentSafe", () => {
    it("rejects attachment when Content-Length exceeds maxBytes", async () => {
      vi.spyOn(dns, "lookup").mockResolvedValue([
        { address: "93.184.216.34", family: 4 }
      ] as never);

      const cancelMock = vi.fn(async () => undefined);
      const mockFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": "2048" }),
        body: { cancel: cancelMock }
      })) as unknown as typeof fetch;

      await expect(
        downloadAttachmentSafe(
          {
            url: "https://cdn.example.com/large.pdf",
            filename: "large.pdf",
            mimetype: "application/pdf"
          },
          { maxBytes: 1024, timeoutMs: 5000, fetchImpl: mockFetch }
        )
      ).rejects.toThrow(/melebihi batas maksimal 1024 bytes/);

      expect(cancelMock).toHaveBeenCalled();
    });

    it("rejects attachment when streamed body exceeds maxBytes without Content-Length", async () => {
      vi.spyOn(dns, "lookup").mockResolvedValue([
        { address: "93.184.216.34", family: 4 }
      ] as never);

      const chunk = new Uint8Array(600).fill(65);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(chunk);
          controller.enqueue(chunk);
          controller.close();
        }
      });

      const mockFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers(),
        body: stream
      })) as unknown as typeof fetch;

      await expect(
        downloadAttachmentSafe(
          {
            url: "https://cdn.example.com/stream.png",
            filename: "stream.png",
            mimetype: "image/png"
          },
          { maxBytes: 1000, timeoutMs: 5000, fetchImpl: mockFetch }
        )
      ).rejects.toThrow(/melebihi batas maksimal 1000 bytes/);
    });

    it("downloads valid attachment within maxBytes", async () => {
      vi.spyOn(dns, "lookup").mockResolvedValue([
        { address: "93.184.216.34", family: 4 }
      ] as never);

      const payload = Buffer.from("PDF_DATA");
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(payload);
          controller.close();
        }
      });

      const mockFetch = vi.fn(async () => ({
        ok: true,
        status: 200,
        headers: new Headers({ "content-length": String(payload.byteLength) }),
        body: stream
      })) as unknown as typeof fetch;

      const result = await downloadAttachmentSafe(
        {
          url: "https://cdn.example.com/ok.pdf",
          filename: "ok.pdf",
          mimetype: "application/pdf"
        },
        { maxBytes: 1024, timeoutMs: 5000, fetchImpl: mockFetch }
      );

      expect(result.buffer.equals(payload)).toBe(true);
      expect(result.filename).toBe("ok.pdf");
      expect(result.mimetype).toBe("application/pdf");
    });
  });
});
