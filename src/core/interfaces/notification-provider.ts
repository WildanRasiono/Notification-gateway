export type ChannelType = "whatsapp" | "email";
export type NotificationPriority = "high" | "normal" | "low";

export interface NotificationAttachment {
  url: string;
  filename: string;
  mimetype: string;
}

export interface NotificationPayload {
  jobId: string;
  projectId: string;
  channel: ChannelType;
  recipient: string;
  subject?: string;
  message: string;
  html?: string;
  attachment?: NotificationAttachment;
}

export interface ProviderSendResult {
  provider: string;
  externalId?: string;
}

/**
 * Adapter Pattern Interface:
 * Semua provider notifikasi (WAHA, Meta Cloud API, SMTP Relay, Resend, dll.)
 * wajib mengimplementasikan kontrak ini agar inti queue tidak terikat pada vendor.
 */
export interface NotificationProvider {
  readonly name: string;
  readonly channel: ChannelType;
  send(payload: NotificationPayload): Promise<ProviderSendResult>;
  checkHealth?(): Promise<{ healthy: boolean; status: string }>;
}
