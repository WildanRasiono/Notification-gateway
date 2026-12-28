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

export class WahaWhatsAppAdapter implements NotificationProvider {
  readonly name = "waha";
  readonly channel = "whatsapp" as const;

  async send(payload: NotificationPayload): Promise<ProviderSendResult> {
    const env = getEnv();
    const chatId = payload.recipient.endsWith("@g.us")
      ? payload.recipient
      : `${payload.recipient}@c.us`;

    let endpoint = `${env.WAHA_BASE_URL}/api/sendText`;
    let requestBody: Record<string, unknown> = {
      session: env.WAHA_SESSION_NAME,
      chatId,
      text: payload.message
    };

    if (payload.attachment) {
      const downloaded = await downloadAttachmentSafe(payload.attachment);
      endpoint = `${env.WAHA_BASE_URL}/api/sendFile`;
      requestBody = {
        session: env.WAHA_SESSION_NAME,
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
        "X-Api-Key": env.WAHA_API_KEY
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
    const env = getEnv();
    const response = await fetch(
      `${env.WAHA_BASE_URL}/api/${encodeURIComponent(env.WAHA_SESSION_NAME)}/groups`,
      {
        method: "GET",
        headers: {
          "X-Api-Key": env.WAHA_API_KEY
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

  async checkHealth(): Promise<{ healthy: boolean; status: string }> {
    const env = getEnv();
    try {
      const response = await fetch(
        `${env.WAHA_BASE_URL}/api/sessions/${encodeURIComponent(env.WAHA_SESSION_NAME)}`,
        {
          headers: { "X-Api-Key": env.WAHA_API_KEY },
          signal: AbortSignal.timeout(5_000)
        }
      );

      if (!response.ok) {
        return { healthy: false, status: `HTTP_${response.status}` };
      }

      const data = (await response.json()) as { status?: string };
      const sessionStatus = data.status ?? "UNKNOWN";
      return {
        healthy: sessionStatus === "WORKING",
        status: sessionStatus
      };
    } catch {
      return { healthy: false, status: "UNREACHABLE" };
    }
  }
}
