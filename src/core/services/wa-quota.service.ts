import type Redis from "ioredis";

export interface WaQuotaSnapshot {
  hour_used: number;
  hour_limit: number;
  day_used: number;
  day_limit: number;
}

export interface WaQuotaCheckResult {
  allowed: boolean;
  reason?: "hourly_quota_exceeded" | "daily_quota_exceeded";
  retryAfterMs?: number;
}

function getWindowKeys(now: Date): { hourKey: string; dayKey: string } {
  const iso = now.toISOString(); // YYYY-MM-DDTHH:mm:ss.sssZ
  const dayStr = iso.slice(0, 10); // YYYY-MM-DD
  const hourStr = iso.slice(0, 13); // YYYY-MM-DDTHH
  return {
    hourKey: `ngw:wa_quota:hour:${hourStr}`,
    dayKey: `ngw:wa_quota:day:${dayStr}`
  };
}

function msUntilNextHour(now: Date): number {
  const next = new Date(now);
  next.setUTCMinutes(0, 0, 0);
  next.setUTCHours(next.getUTCHours() + 1);
  return Math.max(5_000, next.getTime() - now.getTime());
}

function msUntilNextDay(now: Date): number {
  const next = new Date(now);
  next.setUTCHours(0, 0, 0, 0);
  next.setUTCDate(next.getUTCDate() + 1);
  return Math.max(10_000, next.getTime() - now.getTime());
}

export async function getWaQuotaSnapshot(
  redis: Redis,
  maxPerHour: number,
  maxPerDay: number,
  now: Date = new Date()
): Promise<WaQuotaSnapshot> {
  const { hourKey, dayKey } = getWindowKeys(now);
  const [hourRaw, dayRaw] = await Promise.all([redis.get(hourKey), redis.get(dayKey)]);
  return {
    hour_used: Number(hourRaw ?? 0),
    hour_limit: maxPerHour,
    day_used: Number(dayRaw ?? 0),
    day_limit: maxPerDay
  };
}

export async function checkAndConsumeWaQuota(
  redis: Redis,
  maxPerHour: number,
  maxPerDay: number,
  now: Date = new Date()
): Promise<WaQuotaCheckResult> {
  if (maxPerHour <= 0 && maxPerDay <= 0) {
    return { allowed: true };
  }

  const { hourKey, dayKey } = getWindowKeys(now);
  const [hourRaw, dayRaw] = await Promise.all([redis.get(hourKey), redis.get(dayKey)]);
  const hourUsed = Number(hourRaw ?? 0);
  const dayUsed = Number(dayRaw ?? 0);

  if (maxPerHour > 0 && hourUsed >= maxPerHour) {
    return {
      allowed: false,
      reason: "hourly_quota_exceeded",
      retryAfterMs: msUntilNextHour(now)
    };
  }

  if (maxPerDay > 0 && dayUsed >= maxPerDay) {
    return {
      allowed: false,
      reason: "daily_quota_exceeded",
      retryAfterMs: msUntilNextDay(now)
    };
  }

  const pipeline = redis.pipeline();
  if (maxPerHour > 0) {
    pipeline.incr(hourKey);
    pipeline.expire(hourKey, 7200);
  }
  if (maxPerDay > 0) {
    pipeline.incr(dayKey);
    pipeline.expire(dayKey, 172800);
  }
  await pipeline.exec();

  return { allowed: true };
}
