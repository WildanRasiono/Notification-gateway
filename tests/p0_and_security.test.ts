import { describe, it, expect, vi, beforeEach } from "vitest";
import type Redis from "ioredis";
import { computeQuietHoursDelay } from "../src/core/services/quiet-hours.service";
import { checkAndConsumeWaQuota, getWaQuotaSnapshot } from "../src/core/services/wa-quota.service";
import { mapPriorityToBullMq } from "../src/queue/notification.queue";

describe("P0 Quiet Hours Service", () => {
  it("does not delay when disabled", () => {
    const res = computeQuietHoursDelay(new Date("2026-12-30T16:00:00Z"), {
      enabled: false,
      start: "08:00",
      end: "20:00",
      tz: "Asia/Jakarta"
    });
    expect(res.delayed).toBe(false);
  });

  it("does not delay when inside allowed window (Asia/Jakarta 10:00 = 03:00Z)", () => {
    const res = computeQuietHoursDelay(new Date("2026-12-30T03:00:00Z"), {
      enabled: true,
      start: "08:00",
      end: "20:00",
      tz: "Asia/Jakarta"
    });
    expect(res.delayed).toBe(false);
  });

  it("delays to 08:00 same day when before window (Asia/Jakarta 06:00 = 23:00Z prev day)", () => {
    const now = new Date("2026-12-29T23:00:00Z"); // 06:00 WIB
    const res = computeQuietHoursDelay(now, {
      enabled: true,
      start: "08:00",
      end: "20:00",
      tz: "Asia/Jakarta"
    });
    expect(res.delayed).toBe(true);
    expect(res.delayMs).toBe(2 * 3600 * 1000);
    expect(res.scheduledAt?.toISOString()).toBe("2026-12-30T01:00:00.000Z"); // 08:00 WIB
  });

  it("delays to 08:00 next day when after window (Asia/Jakarta 22:00 = 15:00Z)", () => {
    const now = new Date("2026-12-30T15:00:00Z"); // 22:00 WIB
    const res = computeQuietHoursDelay(now, {
      enabled: true,
      start: "08:00",
      end: "20:00",
      tz: "Asia/Jakarta"
    });
    expect(res.delayed).toBe(true);
    expect(res.delayMs).toBe(10 * 3600 * 1000);
    expect(res.scheduledAt?.toISOString()).toBe("2026-12-31T01:00:00.000Z"); // 08:00 WIB next day
  });
});

describe("P0 WA Hourly & Daily Quota Service", () => {
  function createMockRedis() {
    const store = new Map<string, number>();
    return {
      get: vi.fn(async (k: string) => (store.has(k) ? String(store.get(k)) : null)),
      pipeline: vi.fn(() => {
        const ops: Array<() => void> = [];
        const pipe = {
          incr: (k: string) => {
            ops.push(() => store.set(k, (store.get(k) ?? 0) + 1));
            return pipe;
          },
          expire: () => pipe,
          exec: async () => {
            ops.forEach((fn) => fn());
            return [];
          }
        };
        return pipe;
      })
    } as unknown as Redis;
  }

  it("allows unlimited when both caps are 0", async () => {
    const redis = createMockRedis();
    const res = await checkAndConsumeWaQuota(redis, 0, 0);
    expect(res.allowed).toBe(true);
  });

  it("enforces hourly cap and reports snapshot", async () => {
    const redis = createMockRedis();
    const now = new Date("2026-12-30T10:30:00Z");

    expect((await checkAndConsumeWaQuota(redis, 2, 10, now)).allowed).toBe(true);
    expect((await checkAndConsumeWaQuota(redis, 2, 10, now)).allowed).toBe(true);

    const blocked = await checkAndConsumeWaQuota(redis, 2, 10, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("hourly_quota_exceeded");
    expect(blocked.retryAfterMs).toBeGreaterThan(0);

    const snap = await getWaQuotaSnapshot(redis, 2, 10, now);
    expect(snap).toEqual({ hour_used: 2, hour_limit: 2, day_used: 2, day_limit: 10 });
  });

  it("enforces daily cap when hourly is higher", async () => {
    const redis = createMockRedis();
    const now = new Date("2026-12-30T10:30:00Z");

    expect((await checkAndConsumeWaQuota(redis, 10, 1, now)).allowed).toBe(true);
    const blocked = await checkAndConsumeWaQuota(redis, 10, 1, now);
    expect(blocked.allowed).toBe(false);
    expect(blocked.reason).toBe("daily_quota_exceeded");
  });
});

describe("P0 Priority Queue Mapping", () => {
  it("maps high/normal/low to BullMQ numeric priorities", () => {
    expect(mapPriorityToBullMq("high")).toBe(1);
    expect(mapPriorityToBullMq("normal")).toBe(5);
    expect(mapPriorityToBullMq("low")).toBe(10);
    expect(mapPriorityToBullMq(undefined)).toBe(5);
  });
});
