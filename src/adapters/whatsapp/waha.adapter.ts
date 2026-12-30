import { getEnv } from "../../config/env";
import {
  NotificationPayload,
  NotificationProvider,
  ProviderSendResult
} from "../../core/interfaces/notification-provider";
import { downloadAttachmentSafe } from "../../core/services/ssrf.service";

interface WahaGroupRaw {
  id?: string | { _serialized?: string };
  name?: string;
  subject?: string;
}

export interface WahaTargetConfig {
  baseUrl: string;
  apiKey: string;
  sessionName: string;
}

export class WahaWhatsAppAdapter implements NotificationProvider {
  readonly name = "waha";
  readonly channel = "whatsapp" as const;

  constructor(private readonly target?: WahaTargetConfig) {}

  private getConfig(): WahaTargetConfig {
    if (this.target) return this.target;
    const env = getEnv();
    return {
      baseUrl: env.WAHA_BASE_URL,
      apiKey: env.WAHA_API_KEY,
      sessionName: env.WAHA_SESSION_NAME
    };
  }

  async send(payload: NotificationPayload): Promise<ProviderSendResult> {
    const cfg = this.getConfig();
    const chatId = payload.recipient.endsWith("@g.us")
      ? payload.recipient
      : `${payload.recipient}@c.us`;

    let endpoint = `${cfg.baseUrl}/api/sendText`;
    let requestBody: Record<string, unknown> = {
      session: cfg.sessionName,
      chatId,
      text: payload.message
    };

    if (payload.attachment) {
      const downloaded = await downloadAttachmentSafe(payload.attachment);
      endpoint = `${cfg.baseUrl}/api/sendFile`;
      requestBody = {
        session: cfg.sessionName,
        chatId,
        file: {
          mimetype: downloaded.mimetype,
          filename: downloaded.filename,
          data: downloaded.buffer.toString("base64")
        },
        caption: payload.message
      };
    }

    const response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Api-Key": cfg.apiKey
      },
      body: JSON.stringify(requestBody),
      signal: AbortSignal.timeout(15_000)
    });

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(`WAHA HTTP ${response.status}: ${errBody.slice(0, 200)}`);
    }

    const data = (await response.json().catch(() => ({}))) as { id?: string };
    return {
      provider: this.name,
      externalId: data.id
    };
  }

  async listGroups(): Promise<Array<{ id: string; name: string }>> {
    const cfg = this.getConfig();
    const response = await fetch(
      `${cfg.baseUrl}/api/${encodeURIComponent(cfg.sessionName)}/groups`,
      {
        method: "GET",
        headers: {
          "X-Api-Key": cfg.apiKey
        },
        signal: AbortSignal.timeout(15_000)
      }
    );

    if (!response.ok) {
      const errBody = await response.text().catch(() => "");
      throw new Error(`WAHA HTTP ${response.status}: ${errBody.slice(0, 200)}`);
    }

    const data = (await response.json().catch(() => [])) as unknown;
    if (!Array.isArray(data)) {
      return [];
    }

    return data
      .map((item: WahaGroupRaw) => {
        const rawId =
          typeof item?.id === "string"
            ? item.id
            : item?.id?._serialized ?? "";
        const id = String(rawId).trim();
        if (!id) return null;
        const name = String(item?.name || item?.subject || id);
        return { id, name };
      })
      .filter((group): group is { id: string; name: string } => group !== null);
  }

  async checkHealth(): Promise<{ healthy: boolean; status: string; me?: { id?: string; pushName?: string } | null }> {
    const cfg = this.getConfig();
    try {
      const response = await fetch(
        `${cfg.baseUrl}/api/sessions/${encodeURIComponent(cfg.sessionName)}`,
        {
          headers: { "X-Api-Key": cfg.apiKey },
          signal: AbortSignal.timeout(5_000)
        }
      );

      if (!response.ok) {
        return { healthy: false, status: `HTTP_${response.status}`, me: null };
      }

      const data = (await response.json()) as {
        status?: string;
        me?: { id?: string; pushName?: string } | null;
      };
      const sessionStatus = data.status ?? "UNKNOWN";
      return {
        healthy: sessionStatus === "WORKING",
        status: sessionStatus,
        me: data.me ?? null
      };
    } catch {
      return { healthy: false, status: "UNREACHABLE", me: null };
    }
  }

  async restartSession(): Promise<{ ok: boolean; status?: number; message?: string }> {
    const cfg = this.getConfig();
    const res = await fetch(
      `${cfg.baseUrl}/api/sessions/${encodeURIComponent(cfg.sessionName)}/restart`,
      {
        method: "POST",
        headers: { "X-Api-Key": cfg.apiKey },
        signal: AbortSignal.timeout(10_000)
      }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return { ok: false, status: res.status, message: text.slice(0, 200) };
    }
    return { ok: true };
  }

  async fetchQrImage(): Promise<
    { ok: true; contentType: string; buffer: Buffer } | { ok: false; status: number; message: string }
  > {
    const cfg = this.getConfig();
    const res = await fetch(
      `${cfg.baseUrl}/api/${encodeURIComponent(cfg.sessionName)}/auth/qr?format=image`,
      {
        headers: { "X-Api-Key": cfg.apiKey, Accept: "image/png" },
        signal: AbortSignal.timeout(10_000)
      }
    );
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      return {
        ok: false,
        status: res.status,
        message: `QR belum tersedia (HTTP ${res.status}): ${text.slice(0, 150)}`
      };
    }
    const contentType = res.headers.get("content-type") ?? "image/png";
    const buffer = Buffer.from(await res.arrayBuffer());
    return { ok: true, contentType, buffer };
  }
}
