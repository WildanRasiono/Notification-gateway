export interface QuietHoursConfig {
  enabled: boolean;
  start: string; // HH:MM (e.g. "08:00")
  end: string;   // HH:MM (e.g. "20:00")
  tz: string;    // IANA timezone (e.g. "Asia/Jakarta")
}

export interface QuietHoursResult {
  delayed: boolean;
  scheduledAt?: Date;
  delayMs?: number;
}

const HHMM_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isValidTimeHHMM(value: string): boolean {
  return HHMM_REGEX.test(value);
}

export function isValidTimezone(tz: string): boolean {
  try {
    Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number);
  return h * 60 + m;
}

function getLocalParts(date: Date, tz: string): { hour: number; minute: number; second: number } {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: tz,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false
  });
  const parts = fmt.formatToParts(date);
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? 0) % 24;
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? 0);
  const second = Number(parts.find((p) => p.type === "second")?.value ?? 0);
  return { hour, minute, second };
}

/**
 * Computes whether a notification sent at `now` falls outside allowed sending hours [start, end]
 * in the configured IANA timezone. If outside, returns the delay in ms until the next `start`.
 */
export function computeQuietHoursDelay(
  now: Date,
  config: QuietHoursConfig
): QuietHoursResult {
  if (!config.enabled) {
    return { delayed: false };
  }
  if (!isValidTimeHHMM(config.start) || !isValidTimeHHMM(config.end)) {
    return { delayed: false };
  }
  const tz = isValidTimezone(config.tz) ? config.tz : "Asia/Jakarta";
  const startMin = parseMinutes(config.start);
  const endMin = parseMinutes(config.end);
  if (startMin >= endMin) {
    return { delayed: false };
  }

  const local = getLocalParts(now, tz);
  const currentSeconds = local.hour * 3600 + local.minute * 60 + local.second;
  const startSeconds = startMin * 60;
  const endSeconds = endMin * 60;

  if (currentSeconds >= startSeconds && currentSeconds < endSeconds) {
    return { delayed: false };
  }

  let waitSeconds: number;
  if (currentSeconds < startSeconds) {
    waitSeconds = startSeconds - currentSeconds;
  } else {
    // After end time: schedule for next day's start time
    waitSeconds = 24 * 3600 - currentSeconds + startSeconds;
  }

  const delayMs = Math.max(1000, waitSeconds * 1000);
  return {
    delayed: true,
    delayMs,
    scheduledAt: new Date(now.getTime() + delayMs)
  };
}
