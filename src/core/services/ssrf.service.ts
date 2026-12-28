import dns from "dns/promises";
import net from "net";
import { getEnv } from "../../config/env";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "postgres",
  "redis",
  "waha",
  "gateway-api",
  "gateway-worker",
  "host.docker.internal",
  "metadata.google.internal"
]);

export const ALLOWED_ATTACHMENT_MIMETYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/gif"
]);

function ipv4ToInt(ip: string): number {
  const parts = ip.split(".").map((p) => Number(p));
  return (((parts[0] << 24) >>> 0) + ((parts[1] << 16) >>> 0) + ((parts[2] << 8) >>> 0) + parts[3]) >>> 0;
}

function isInCidr(ipInt: number, baseIp: string, prefixLen: number): boolean {
  const mask = prefixLen === 0 ? 0 : (~0 << (32 - prefixLen)) >>> 0;
  return (ipInt & mask) === (ipv4ToInt(baseIp) & mask);
}

export function isBlockedIp(ip: string): boolean {
  const normalized = ip.toLowerCase().trim();
  if (normalized.startsWith("::ffff:")) {
    return isBlockedIp(normalized.slice(7));
  }

  if (net.isIPv4(normalized)) {
    const ipInt = ipv4ToInt(normalized);
    return (
      isInCidr(ipInt, "0.0.0.0", 8) ||
      isInCidr(ipInt, "127.0.0.0", 8) ||
      isInCidr(ipInt, "10.0.0.0", 8) ||
      isInCidr(ipInt, "100.64.0.0", 10) ||
      isInCidr(ipInt, "169.254.0.0", 16) ||
      isInCidr(ipInt, "172.16.0.0", 12) ||
      isInCidr(ipInt, "192.168.0.0", 16)
    );
  }

  if (net.isIPv6(normalized)) {
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe80")
    );
  }

  return true;
}

function isBlockedHostname(hostname: string): boolean {
  return (
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    (net.isIP(hostname) === 0 && !hostname.includes("."))
  );
}

export function validateHttpsUrlSync(
  rawUrl: string
): { valid: true; url: URL } | { valid: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { valid: false, reason: "Format URL tidak valid." };
  }

  if (parsed.protocol !== "https:") {
    return { valid: false, reason: "URL wajib menggunakan protokol https://." };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!hostname) {
    return { valid: false, reason: "Hostname URL tidak valid." };
  }

  if (isBlockedHostname(hostname)) {
    return { valid: false, reason: `Hostname internal '${hostname}' diblokir oleh proteksi anti-SSRF.` };
  }

  if (net.isIP(hostname) !== 0 && isBlockedIp(hostname)) {
    return { valid: false, reason: `Alamat IP privat/loopback '${hostname}' diblokir oleh proteksi anti-SSRF.` };
  }

  return { valid: true, url: parsed };
}

export async function validateHttpsUrl(
  rawUrl: string
): Promise<{ valid: true; url: URL } | { valid: false; reason: string }> {
  const syncCheck = validateHttpsUrlSync(rawUrl);
  if (!syncCheck.valid) return syncCheck;

  const hostname = syncCheck.url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (net.isIP(hostname) === 0) {
    try {
      const addresses = await dns.lookup(hostname, { all: true });
      for (const addr of addresses) {
        if (isBlockedIp(addr.address)) {
          return {
            valid: false,
            reason: `DNS '${hostname}' mengarah ke IP terlarang (${addr.address}).`
          };
        }
      }
    } catch {
      return { valid: false, reason: `Hostname '${hostname}' gagal di-resolve via DNS.` };
    }
  }

  return syncCheck;
}

export async function validateSmtpHost(
  host: string
): Promise<{ valid: true } | { valid: false; reason: string }> {
  const hostname = host.toLowerCase().trim().replace(/^\[|\]$/g, "");
  if (!hostname) {
    return { valid: false, reason: "Hostname SMTP tidak boleh kosong." };
  }

  if (isBlockedHostname(hostname)) {
    return { valid: false, reason: `Hostname SMTP internal '${hostname}' diblokir oleh proteksi anti-SSRF.` };
  }

  if (net.isIP(hostname) !== 0) {
    if (isBlockedIp(hostname)) {
      return { valid: false, reason: `Alamat IP SMTP privat/loopback '${hostname}' diblokir oleh proteksi anti-SSRF.` };
    }
    return { valid: true };
  }

  try {
    const addresses = await dns.lookup(hostname, { all: true });
    for (const addr of addresses) {
      if (isBlockedIp(addr.address)) {
        return {
          valid: false,
          reason: `DNS SMTP '${hostname}' mengarah ke IP terlarang (${addr.address}).`
        };
      }
    }
  } catch {
    return { valid: false, reason: `Hostname SMTP '${hostname}' gagal di-resolve via DNS.` };
  }

  return { valid: true };
}

export function validateAttachmentMetaSync(att: {
  url: string;
  filename: string;
  mimetype: string;
}): { valid: true; url: URL; filename: string; mimetype: string } | { valid: false; reason: string } {
  const urlCheck = validateHttpsUrlSync(att.url);
  if (!urlCheck.valid) {
    return urlCheck;
  }

  const mimetype = att.mimetype.trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIMETYPES.has(mimetype)) {
    return {
      valid: false,
      reason: `Mimetype attachment '${att.mimetype}' tidak diizinkan.`
    };
  }

  const baseName = att.filename.split(/[/\\]/).pop() ?? "";
  const sanitizedFilename = baseName.replace(/[\x00-\x1f\x7f]/g, "").trim();
  if (!sanitizedFilename || sanitizedFilename === "." || sanitizedFilename === "..") {
    return {
      valid: false,
      reason: "Nama file attachment tidak boleh kosong atau tidak valid."
    };
  }

  return {
    valid: true,
    url: urlCheck.url,
    filename: sanitizedFilename,
    mimetype
  };
}

export async function downloadAttachmentSafe(
  att: { url: string; filename: string; mimetype: string },
  opts?: { maxBytes?: number; timeoutMs?: number; fetchImpl?: typeof fetch }
): Promise<{ buffer: Buffer; mimetype: string; filename: string }> {
  const metaCheck = validateAttachmentMetaSync(att);
  if (!metaCheck.valid) {
    throw new Error(metaCheck.reason);
  }

  const dnsCheck = await validateHttpsUrl(att.url);
  if (!dnsCheck.valid) {
    throw new Error(dnsCheck.reason);
  }

  const maxBytes = opts?.maxBytes ?? getEnv().ATTACHMENT_MAX_BYTES;
  const timeoutMs = opts?.timeoutMs ?? getEnv().ATTACHMENT_TIMEOUT_MS;
  const fetchImpl = opts?.fetchImpl ?? fetch;

  const res = await fetchImpl(att.url, {
    method: "GET",
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs)
  });

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw new Error(`Gagal mengunduh attachment: HTTP ${res.status}.`);
  }

  const contentLengthHeader = res.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`Ukuran attachment (${contentLength} bytes) melebihi batas maksimal ${maxBytes} bytes.`);
    }
  }

  if (!res.body) {
    throw new Error("Response attachment tidak memiliki body.");
  }

  const reader = res.body.getReader();
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          throw new Error(`Ukuran attachment melebihi batas maksimal ${maxBytes} bytes.`);
        }
        chunks.push(Buffer.from(value));
      }
    }
  } finally {
    reader.releaseLock();
  }

  return {
    buffer: Buffer.concat(chunks, totalBytes),
    mimetype: metaCheck.mimetype,
    filename: metaCheck.filename
  };
}
