import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";
import {
  ChannelType,
  NotificationAttachment
} from "../interfaces/notification-provider";
import { enqueueNotificationJob } from "../../queue/notification.queue";
import { IdempotencyService } from "./idempotency.service";
import {
  renderTemplateContent,
  TemplateValidationError
} from "./template.service";

export type NotificationInputErrorCode =
  | "TEMPLATE_NOT_FOUND"
  | "TEMPLATE_CHANNEL_MISMATCH"
  | "INVALID_SCHEDULE_AT"
  | "MISSING_TEMPLATE_VARIABLES"
  | "INVALID_ATTACHMENT";

export class NotificationInputError extends Error {
  public readonly code: NotificationInputErrorCode;

  constructor(code: NotificationInputErrorCode, message: string) {
    super(message);
    this.name = "NotificationInputError";
    this.code = code;
    Object.setPrototypeOf(this, NotificationInputError.prototype);
  }
}

export interface CreateNotificationInput {
  projectId: string;
  idempotencyKey?: string;
  channel: ChannelType;
  recipient: string;
  subject?: string;
  message?: string;
  html?: string;
  templateSlug?: string;
  variables?: Record<string, string | number | boolean>;
  attachment?: NotificationAttachment;
  scheduleAt?: string;
}

export interface CreateNotificationResult {
  jobId: string;
  status: "queued" | "scheduled" | "duplicate_ignored";
  channel: ChannelType;
  scheduledAt?: string;
}

const MAX_SCHEDULE_MS = 30 * 24 * 60 * 60 * 1000;

function validateAttachment(attachment: NotificationAttachment): void {
  if (!attachment.url || !attachment.filename || !attachment.mimetype) {
    throw new NotificationInputError(
      "INVALID_ATTACHMENT",
      "Attachment harus memiliki url, filename, dan mimetype"
    );
  }
  try {
    const parsedUrl = new URL(attachment.url);
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("Unsupported protocol");
    }
  } catch {
    throw new NotificationInputError(
      "INVALID_ATTACHMENT",
      "URL attachment harus berupa http atau https yang valid"
    );
  }
}

export class NotificationService {
  constructor(private readonly idempotency: IdempotencyService) {}

  async enqueue(input: CreateNotificationInput): Promise<CreateNotificationResult> {
    if (input.idempotencyKey) {
      const existingJobId = await this.idempotency.findExistingJobId(
        input.projectId,
        input.idempotencyKey
      );
      if (existingJobId) {
        return {
          jobId: existingJobId,
          status: "duplicate_ignored",
          channel: input.channel
        };
      }
    }

    if (input.attachment !== undefined) {
      validateAttachment(input.attachment);
    }

    let scheduledDate: Date | undefined;
    let delayMs: number | undefined;
    if (input.scheduleAt !== undefined) {
      const parsed = new Date(input.scheduleAt);
      const now = Date.now();
      if (Number.isNaN(parsed.getTime())) {
        throw new NotificationInputError(
          "INVALID_SCHEDULE_AT",
          "Format scheduleAt tidak valid"
        );
      }
      if (parsed.getTime() <= now) {
        throw new NotificationInputError(
          "INVALID_SCHEDULE_AT",
          "scheduleAt harus berada di masa depan"
        );
      }
      if (parsed.getTime() > now + MAX_SCHEDULE_MS) {
        throw new NotificationInputError(
          "INVALID_SCHEDULE_AT",
          "scheduleAt maksimal 30 hari dari sekarang"
        );
      }
      scheduledDate = parsed;
      delayMs = parsed.getTime() - now;
    }

    let resolvedMessage = input.message ?? "";
    let resolvedSubject = input.subject;
    let resolvedHtml = input.html;

    if (input.templateSlug) {
      const template = await prisma.messageTemplate.findUnique({
        where: {
          projectId_slug: {
            projectId: input.projectId,
            slug: input.templateSlug
          }
        }
      });

      if (!template) {
        throw new NotificationInputError(
          "TEMPLATE_NOT_FOUND",
          `Template '${input.templateSlug}' tidak ditemukan`
        );
      }

      if (template.channel !== input.channel) {
        throw new NotificationInputError(
          "TEMPLATE_CHANNEL_MISMATCH",
          `Template '${input.templateSlug}' tidak cocok dengan channel '${input.channel}'`
        );
      }

      try {
        const rendered = renderTemplateContent({
          bodyTemplate: template.bodyTemplate,
          subjectTemplate: template.subjectTemplate,
          htmlTemplate: template.htmlTemplate,
          variables: input.variables
        });
        resolvedMessage = rendered.message;
        resolvedSubject = input.subject ?? rendered.subject;
        resolvedHtml = input.html ?? rendered.html;
      } catch (err) {
        if (err instanceof TemplateValidationError) {
          throw new NotificationInputError("MISSING_TEMPLATE_VARIABLES", err.message);
        }
        throw err;
      }
    }

    const providerName = input.channel === "whatsapp" ? "waha" : "smtp";
    const preview = resolvedMessage.slice(0, 500);
    const status = scheduledDate ? "scheduled" : "queued";

    const payloadJson: Prisma.InputJsonObject = {
      message: resolvedMessage,
      ...(resolvedSubject !== undefined ? { subject: resolvedSubject } : {}),
      ...(resolvedHtml !== undefined ? { html: resolvedHtml } : {}),
      ...(input.attachment !== undefined
        ? {
            attachment: {
              url: input.attachment.url,
              filename: input.attachment.filename,
              mimetype: input.attachment.mimetype
            }
          }
        : {})
    };

    const log = await prisma.notificationLog.create({
      data: {
        projectId: input.projectId,
        idempotencyKey: input.idempotencyKey ?? null,
        channel: input.channel,
        provider: providerName,
        recipient: input.recipient,
        subject: resolvedSubject ?? null,
        messagePreview: preview,
        status,
        templateSlug: input.templateSlug ?? null,
        scheduledAt: scheduledDate ?? null,
        payloadJson
      }
    });

    if (input.idempotencyKey) {
      await this.idempotency.rememberJobId(input.projectId, input.idempotencyKey, log.id);
    }

    await enqueueNotificationJob(
      {
        jobId: log.id,
        projectId: input.projectId,
        channel: input.channel,
        recipient: input.recipient,
        subject: resolvedSubject,
        message: resolvedMessage,
        html: resolvedHtml,
        attachment: input.attachment
      },
      delayMs !== undefined ? { delayMs } : undefined
    );

    return {
      jobId: log.id,
      status,
      channel: input.channel,
      ...(scheduledDate ? { scheduledAt: scheduledDate.toISOString() } : {})
    };
  }

  async getStatus(projectId: string, jobId: string) {
    return prisma.notificationLog.findFirst({
      where: {
        id: jobId,
        projectId
      },
      select: {
        id: true,
        channel: true,
        recipient: true,
        status: true,
        attempts: true,
        templateSlug: true,
        scheduledAt: true,
        createdAt: true,
        sentAt: true,
        errorMessage: true
      }
    });
  }
}
