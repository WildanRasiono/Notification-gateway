import { Prisma } from "@prisma/client";
import { prisma } from "../../db/prisma";
import {
  ChannelType,
  NotificationAttachment,
  NotificationPriority
} from "../interfaces/notification-provider";
import { enqueueNotificationJob } from "../../queue/notification.queue";
import { IdempotencyService } from "./idempotency.service";
import { computeQuietHoursDelay } from "./quiet-hours.service";
import { validateAttachmentMetaSync } from "./ssrf.service";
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
  priority?: NotificationPriority;
  bypassQuietHours?: boolean;
}

export interface CreateNotificationResult {
  jobId: string;
  status: "queued" | "scheduled" | "duplicate_ignored";
  channel: ChannelType;
  priority?: NotificationPriority;
  scheduledAt?: string;
}

const MAX_SCHEDULE_MS = 30 * 24 * 60 * 60 * 1000;

function validateAttachment(attachment: NotificationAttachment): NotificationAttachment {
  const check = validateAttachmentMetaSync(attachment);
  if (!check.valid) {
    throw new NotificationInputError("INVALID_ATTACHMENT", check.reason);
  }
  return {
    url: check.url.toString(),
    filename: check.filename,
    mimetype: check.mimetype
  };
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

    const priority: NotificationPriority = input.priority ?? "normal";

    let normalizedAttachment: NotificationAttachment | undefined;
    if (input.attachment !== undefined) {
      normalizedAttachment = validateAttachment(input.attachment);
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
    } else if (
      input.channel === "whatsapp" &&
      priority !== "high" &&
      !input.bypassQuietHours
    ) {
      const project = await prisma.project.findUnique({
        where: { id: input.projectId },
        select: {
          quietHoursEnabled: true,
          quietHoursStart: true,
          quietHoursEnd: true,
          quietHoursTz: true
        }
      });
      if (project?.quietHoursEnabled) {
        const qh = computeQuietHoursDelay(new Date(), {
          enabled: project.quietHoursEnabled,
          start: project.quietHoursStart,
          end: project.quietHoursEnd,
          tz: project.quietHoursTz
        });
        if (qh.delayed && qh.scheduledAt && qh.delayMs) {
          scheduledDate = qh.scheduledAt;
          delayMs = qh.delayMs;
        }
      }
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
      ...(normalizedAttachment !== undefined
        ? {
            attachment: {
              url: normalizedAttachment.url,
              filename: normalizedAttachment.filename,
              mimetype: normalizedAttachment.mimetype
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
        priority,
        templateSlug: input.templateSlug ?? null,
        scheduledAt: scheduledDate ?? null,
        payloadJson
      }
    });

    if (input.idempotencyKey) {
      await this.idempotency.rememberJobId(input.projectId, input.idempotencyKey, log.id);
    }

    const jobOpts =
      delayMs !== undefined || priority !== "normal"
        ? {
            ...(delayMs !== undefined ? { delayMs } : {}),
            ...(priority !== "normal" ? { priority } : {})
          }
        : undefined;

    await enqueueNotificationJob(
      {
        jobId: log.id,
        projectId: input.projectId,
        channel: input.channel,
        recipient: input.recipient,
        subject: resolvedSubject,
        message: resolvedMessage,
        html: resolvedHtml,
        attachment: normalizedAttachment
      },
      jobOpts
    );

    return {
      jobId: log.id,
      status,
      channel: input.channel,
      priority,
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
