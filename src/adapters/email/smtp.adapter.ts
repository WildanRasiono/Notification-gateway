import nodemailer, { Transporter } from "nodemailer";
import { getEnv } from "../../config/env";
import {
  NotificationPayload,
  NotificationProvider,
  ProviderSendResult
} from "../../core/interfaces/notification-provider";
import { CryptoService } from "../../core/services/crypto.service";
import {
  downloadAttachmentSafe,
  validateSmtpHost
} from "../../core/services/ssrf.service";
import { prisma } from "../../db/prisma";

export interface ResolvedSmtpConfig {
  transporter: Transporter;
  fromName: string;
  fromEmail: string;
}

export interface SmtpVerifyConfig {
  host: string;
  port: number;
  secure: boolean;
  user?: string;
  pass?: string;
}

export class SmtpEmailAdapter implements NotificationProvider {
  readonly name = "smtp";
  readonly channel = "email" as const;
  private transporter: Transporter | null = null;
  private readonly cryptoService = new CryptoService();

  private getTransporter(): Transporter {
    if (this.transporter) return this.transporter;
    const env = getEnv();
    this.transporter = nodemailer.createTransport({
      host: env.SMTP_HOST,
      port: env.SMTP_PORT,
      secure: env.SMTP_SECURE,
      auth: env.SMTP_USER
        ? {
            user: env.SMTP_USER,
            pass: env.SMTP_PASS
          }
        : undefined
    });
    return this.transporter;
  }

  async resolveProjectSmtpConfig(projectId: string): Promise<ResolvedSmtpConfig> {
    const env = getEnv();

    if (!projectId || projectId === "system") {
      return {
        transporter: this.getTransporter(),
        fromName: env.SMTP_FROM_NAME,
        fromEmail: env.SMTP_FROM_EMAIL
      };
    }

    const project = await prisma.project.findUnique({
      where: { id: projectId },
      select: {
        smtpHost: true,
        smtpPort: true,
        smtpSecure: true,
        smtpUser: true,
        smtpPassEnc: true,
        smtpFromName: true,
        smtpFromEmail: true
      }
    });

    if (!project?.smtpHost) {
      return {
        transporter: this.getTransporter(),
        fromName: env.SMTP_FROM_NAME,
        fromEmail: env.SMTP_FROM_EMAIL
      };
    }

    const hostCheck = await validateSmtpHost(project.smtpHost);
    if (!hostCheck.valid) {
      throw new Error(hostCheck.reason);
    }

    const pass = project.smtpPassEnc
      ? this.cryptoService.decrypt(project.smtpPassEnc)
      : undefined;

    const transporter = nodemailer.createTransport({
      host: project.smtpHost,
      port: project.smtpPort ?? (project.smtpSecure ? 465 : 587),
      secure: project.smtpSecure,
      auth: project.smtpUser
        ? {
            user: project.smtpUser,
            pass
          }
        : undefined
    });

    return {
      transporter,
      fromName: project.smtpFromName || env.SMTP_FROM_NAME,
      fromEmail: project.smtpFromEmail || env.SMTP_FROM_EMAIL
    };
  }

  async send(payload: NotificationPayload): Promise<ProviderSendResult> {
    const { transporter, fromName, fromEmail } =
      await this.resolveProjectSmtpConfig(payload.projectId);

    const attachments = payload.attachment
      ? await downloadAttachmentSafe(payload.attachment).then((downloaded) => [
          {
            filename: downloaded.filename,
            content: downloaded.buffer,
            contentType: downloaded.mimetype
          }
        ])
      : undefined;

    const info = await transporter.sendMail({
      from: `"${fromName}" <${fromEmail}>`,
      to: payload.recipient,
      subject: payload.subject ?? "Notifikasi Sistem",
      text: payload.message,
      html: payload.html,
      attachments
    });

    return {
      provider: this.name,
      externalId: info.messageId
    };
  }

  async verifyConnection(config: SmtpVerifyConfig): Promise<void> {
    const hostCheck = await validateSmtpHost(config.host);
    if (!hostCheck.valid) {
      throw new Error(hostCheck.reason);
    }

    const transporter = nodemailer.createTransport({
      host: config.host,
      port: config.port,
      secure: config.secure,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 10_000,
      auth: config.user
        ? {
            user: config.user,
            pass: config.pass
          }
        : undefined
    });

    try {
      await transporter.verify();
    } finally {
      transporter.close();
    }
  }
}
