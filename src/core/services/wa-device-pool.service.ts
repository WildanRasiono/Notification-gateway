import type Redis from "ioredis";
import { prisma } from "../../db/prisma";
import { NotificationPriority } from "../interfaces/notification-provider";
import { CryptoService } from "./crypto.service";

export type WaDeviceRoleType = "ALL" | "INTERNAL" | "CLIENT_POOL" | "DEDICATED";
export type WaDeviceStatusType = "active" | "paused" | "cooldown";

export interface WaDeviceCandidate {
  id: string;
  name: string;
  baseUrl: string;
  apiKeyEnc: string;
  sessionName: string;
  role: WaDeviceRoleType;
  assignedProjectId: string | null;
  maxPerHour: number;
  maxPerDay: number;
  status: WaDeviceStatusType;
  lastUsedAt: Date | null;
}

export interface SelectedWaDevice {
  id: string;
  name: string;
  baseUrl: string;
  apiKey: string;
  sessionName: string;
  role: WaDeviceRoleType;
  maxPerHour: number;
  maxPerDay: number;
}

export type WaDeviceSelectionResult =
  | { mode: "env_fallback" }
  | { mode: "selected"; device: SelectedWaDevice }
  | { mode: "quota_exceeded"; retryAfterMs: number; reason: string }
  | { mode: "no_active_device" };

export interface DeviceQuotaSnapshot {
  hour_used: number;
  hour_limit: number;
  day_used: number;
  day_limit: number;
}

const BLOCKED_WAHA_HOSTS = new Set([
  "postgres",
  "redis",
  "gateway-api",
  "gateway-worker",
  "metadata.google.internal",
  "169.254.169.254"
]);

export function validateWahaBaseUrl(
  rawUrl: string
): { valid: true; normalizedUrl: string } | { valid: false; reason: string } {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    return { valid: false, reason: "Format base_url WAHA tidak valid." };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { valid: false, reason: "base_url WAHA wajib menggunakan protokol http:// atau https://." };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (!host || BLOCKED_WAHA_HOSTS.has(host)) {
    return { valid: false, reason: `Hostname '${host}' tidak diizinkan untuk WAHA base_url.` };
  }

  const isInternalWahaHost =
    host === "waha" ||
    host.startsWith("waha-") ||
    host.startsWith("ngw-waha") ||
    host === "127.0.0.1" ||
    host === "localhost";

  if (parsed.protocol === "http:" && !isInternalWahaHost) {
    return {
      valid: false,
      reason: "WAHA eksternal wajib menggunakan https:// (http:// hanya untuk container internal waha* atau localhost)."
    };
  }

  return {
    valid: true,
    normalizedUrl: parsed.origin + parsed.pathname.replace(/\/+$/, "")
  };
}

function getDeviceWindowKeys(deviceId: string, now: Date): { hourKey: string; dayKey: string } {
  const iso = now.toISOString();
  return {
    hourKey: `ngw:wa_quota:dev:${deviceId}:hour:${iso.slice(0, 13)}`,
    dayKey: `ngw:wa_quota:dev:${deviceId}:day:${iso.slice(0, 10)}`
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

export async function getDeviceQuotaSnapshot(
  redis: Redis,
  deviceId: string,
  maxPerHour: number,
  maxPerDay: number,
  now: Date = new Date()
): Promise<DeviceQuotaSnapshot> {
  const { hourKey, dayKey } = getDeviceWindowKeys(deviceId, now);
  const [hourRaw, dayRaw] = await Promise.all([redis.get(hourKey), redis.get(dayKey)]);
  return {
    hour_used: Number(hourRaw ?? 0),
    hour_limit: maxPerHour,
    day_used: Number(dayRaw ?? 0),
    day_limit: maxPerDay
  };
}

export async function consumeDeviceQuota(
  redis: Redis,
  deviceId: string,
  maxPerHour: number,
  maxPerDay: number,
  now: Date = new Date()
): Promise<void> {
  if (maxPerHour <= 0 && maxPerDay <= 0) return;
  const { hourKey, dayKey } = getDeviceWindowKeys(deviceId, now);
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
}

/**
 * Pure routing selector over a list of eligible (active & under-quota) devices.
 */
export function pickBestDeviceFromEligible(
  eligible: WaDeviceCandidate[],
  projectId: string,
  priority: NotificationPriority
): WaDeviceCandidate | null {
  if (eligible.length === 0) return null;

  // Sort by least-recently-used (nulls first) for fair round-robin
  const sorted = [...eligible].sort((a, b) => {
    const tA = a.lastUsedAt ? a.lastUsedAt.getTime() : 0;
    const tB = b.lastUsedAt ? b.lastUsedAt.getTime() : 0;
    return tA - tB;
  });

  if (priority === "high") {
    return (
      sorted.find((d) => d.role === "INTERNAL") ??
      sorted.find((d) => d.role === "ALL") ??
      sorted.find((d) => d.role === "DEDICATED" && d.assignedProjectId === projectId) ??
      sorted.find((d) => d.role === "CLIENT_POOL") ??
      null
    );
  }

  // Normal / Low: dedicated project device first, then client pool, then ALL, then INTERNAL failover
  return (
    sorted.find((d) => d.role === "DEDICATED" && d.assignedProjectId === projectId) ??
    sorted.find((d) => d.role === "CLIENT_POOL") ??
    sorted.find((d) => d.role === "ALL") ??
    sorted.find((d) => d.role === "INTERNAL") ??
    null
  );
}

export async function selectWaDeviceForJob(params: {
  projectId: string;
  priority: NotificationPriority;
  redis: Redis;
  excludeIds?: string[];
  now?: Date;
}): Promise<WaDeviceSelectionResult> {
  const now = params.now ?? new Date();
  const totalDevices = await prisma.waDevice.count();
  if (totalDevices === 0) {
    return { mode: "env_fallback" };
  }

  const activeDevices = (await prisma.waDevice.findMany({
    where: {
      status: "active",
      ...(params.excludeIds && params.excludeIds.length > 0
        ? { id: { notIn: params.excludeIds } }
        : {})
    },
    orderBy: [{ lastUsedAt: "asc" }, { createdAt: "asc" }]
  })) as WaDeviceCandidate[];

  if (activeDevices.length === 0) {
    return { mode: "no_active_device" };
  }

  // Filter devices that match project scope (exclude DEDICATED assigned to OTHER projects)
  const scopedDevices = activeDevices.filter(
    (d) => d.role !== "DEDICATED" || d.assignedProjectId === params.projectId
  );
  if (scopedDevices.length === 0) {
    return { mode: "no_active_device" };
  }

  const eligible: WaDeviceCandidate[] = [];
  let minRetryMs = Number.POSITIVE_INFINITY;
  let lastReason = "hourly_quota_exceeded";

  for (const dev of scopedDevices) {
    const snap = await getDeviceQuotaSnapshot(
      params.redis,
      dev.id,
      dev.maxPerHour,
      dev.maxPerDay,
      now
    );
    if (dev.maxPerHour > 0 && snap.hour_used >= dev.maxPerHour) {
      minRetryMs = Math.min(minRetryMs, msUntilNextHour(now));
      lastReason = "hourly_quota_exceeded";
      continue;
    }
    if (dev.maxPerDay > 0 && snap.day_used >= dev.maxPerDay) {
      minRetryMs = Math.min(minRetryMs, msUntilNextDay(now));
      lastReason = "daily_quota_exceeded";
      continue;
    }
    eligible.push(dev);
  }

  if (eligible.length === 0) {
    return {
      mode: "quota_exceeded",
      retryAfterMs: Number.isFinite(minRetryMs) ? minRetryMs : msUntilNextHour(now),
      reason: lastReason
    };
  }

  const chosen = pickBestDeviceFromEligible(eligible, params.projectId, params.priority);
  if (!chosen) {
    return { mode: "no_active_device" };
  }

  const cryptoService = new CryptoService();
  return {
    mode: "selected",
    device: {
      id: chosen.id,
      name: chosen.name,
      baseUrl: chosen.baseUrl,
      apiKey: cryptoService.decrypt(chosen.apiKeyEnc),
      sessionName: chosen.sessionName,
      role: chosen.role,
      maxPerHour: chosen.maxPerHour,
      maxPerDay: chosen.maxPerDay
    }
  };
}
