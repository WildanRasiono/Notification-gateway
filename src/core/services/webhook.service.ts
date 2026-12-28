import { getEnv } from "../../config/env";
import { prisma } from "../../db/prisma";
import { CryptoService } from "./crypto.service";
import {
  isBlockedIp,
  validateHttpsUrl,
  validateHttpsUrlSync
} from "./ssrf.service";

export { isBlockedIp };
export const validateWebhookUrlSync = validateHttpsUrlSync;
export const validateWebhookUrl = validateHttpsUrl;

export interface WebhookEventPayload {
  event: "notification.sent" | "notification.failed";
  job_id: string;
  project_id: string;
  channel: string;
  recipient: string;
  status: "sent" | "failed";
  attempts: number;
  error_message: string | null;
  timestamp: string;
}

export class WebhookService {
  constructor(
    private readonly cryptoService: CryptoService = new CryptoService(),
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  async dispatchForJob(params: {
    jobId: string;
    projectId: string;
    channel: string;
    recipient: string;
    status: "sent" | "failed";
    attempts: number;
    errorMessage: string | null;
  }): Promise<"none" | "delivered" | "failed"> {
    try {
      const project = await prisma.project.findUnique({
        where: { id: params.projectId },
        select: { webhookUrl: true, webhookSecretEnc: true }
      });

      if (!project?.webhookUrl) {
        return "none";
      }

      const check = await validateWebhookUrl(project.webhookUrl);
      if (!check.valid) {
        await prisma.notificationLog.update({
          where: { id: params.jobId },
          data: { webhookStatus: "failed" }
        });
        return "failed";
      }

      const payloadObj: WebhookEventPayload = {
        event: params.status === "sent" ? "notification.sent" : "notification.failed",
        job_id: params.jobId,
        project_id: params.projectId,
        channel: params.channel,
        recipient: params.recipient,
        status: params.status,
        attempts: params.attempts,
        error_message: params.errorMessage,
        timestamp: new Date().toISOString()
      };
      const bodyStr = JSON.stringify(payloadObj);
      const timestamp = Math.floor(Date.now() / 1000).toString();

      const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "User-Agent": "NotificationGateway-Webhook/1.2",
        "X-Gateway-Timestamp": timestamp
      };

      if (project.webhookSecretEnc) {
        const plainSecret = this.cryptoService.decrypt(project.webhookSecretEnc);
        headers["X-Gateway-Signature"] = this.cryptoService.signPayload(
          `${timestamp}.${bodyStr}`,
          plainSecret
        );
      }

      const env = getEnv();
      const maxAttempts = env.WEBHOOK_MAX_RETRIES + 1;
      let delivered = false;

      for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        try {
          const res = await this.fetchImpl(project.webhookUrl, {
            method: "POST",
            headers,
            body: bodyStr,
            signal: AbortSignal.timeout(env.WEBHOOK_TIMEOUT_MS)
          });
          if (res.ok) {
            delivered = true;
            break;
          }
        } catch {
          // Non-blocking: retry up to maxAttempts
        }
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 500 * attempt));
        }
      }

      const finalStatus = delivered ? "delivered" : "failed";
      await prisma.notificationLog.update({
        where: { id: params.jobId },
        data: { webhookStatus: finalStatus }
      });
      return finalStatus;
    } catch {
      // Never throw or mutate primary notification status
      try {
        await prisma.notificationLog.update({
          where: { id: params.jobId },
          data: { webhookStatus: "failed" }
        });
      } catch {
        // ignore secondary DB error
      }
      return "failed";
    }
  }
}
