import { describe, it, expect } from "vitest";
import {
  pickBestDeviceFromEligible,
  validateWahaBaseUrl,
  WaDeviceCandidate
} from "../src/core/services/wa-device-pool.service";

function makeDevice(overrides: Partial<WaDeviceCandidate> & { id: string }): WaDeviceCandidate {
  return {
    name: `Device ${overrides.id}`,
    baseUrl: "http://waha:3000",
    apiKeyEnc: "enc",
    sessionName: "default",
    role: "ALL",
    assignedProjectId: null,
    maxPerHour: 60,
    maxPerDay: 500,
    status: "active",
    lastUsedAt: null,
    ...overrides
  };
}

describe("Multi-Device WA Pool — URL Validation", () => {
  it("allows internal waha containers and external https URLs", () => {
    expect(validateWahaBaseUrl("http://waha:3000/").valid).toBe(true);
    expect(validateWahaBaseUrl("http://waha-secondary:3000").valid).toBe(true);
    expect(validateWahaBaseUrl("https://waha.example.com").valid).toBe(true);
  });

  it("blocks internal non-WAHA hosts, cloud metadata, and external plain http", () => {
    expect(validateWahaBaseUrl("http://postgres:5432").valid).toBe(false);
    expect(validateWahaBaseUrl("http://redis:6379").valid).toBe(false);
    expect(validateWahaBaseUrl("http://169.254.169.254/latest").valid).toBe(false);
    expect(validateWahaBaseUrl("http://external.example.com").valid).toBe(false);
  });
});

describe("Multi-Device WA Pool — Routing & Round-Robin", () => {
  const projA = "11111111-1111-4111-8111-111111111111";
  const projB = "22222222-2222-4222-8222-222222222222";

  it("routes priority=high to INTERNAL first", () => {
    const devices = [
      makeDevice({ id: "pool-1", role: "CLIENT_POOL" }),
      makeDevice({ id: "ded-a", role: "DEDICATED", assignedProjectId: projA }),
      makeDevice({ id: "int-1", role: "INTERNAL" })
    ];
    const picked = pickBestDeviceFromEligible(devices, projA, "high");
    expect(picked?.id).toBe("int-1");
  });

  it("routes normal priority to DEDICATED for matching project, else CLIENT_POOL LRU", () => {
    const devices = [
      makeDevice({ id: "int-1", role: "INTERNAL" }),
      makeDevice({ id: "pool-1", role: "CLIENT_POOL", lastUsedAt: new Date("2026-12-30T10:00:00Z") }),
      makeDevice({ id: "pool-2", role: "CLIENT_POOL", lastUsedAt: new Date("2026-12-30T09:00:00Z") }),
      makeDevice({ id: "ded-a", role: "DEDICATED", assignedProjectId: projA })
    ];

    expect(pickBestDeviceFromEligible(devices, projA, "normal")?.id).toBe("ded-a");
    expect(pickBestDeviceFromEligible(devices, projB, "normal")?.id).toBe("pool-2");
  });

  it("falls back to INTERNAL when no CLIENT_POOL/ALL/DEDICATED is available", () => {
    const devices = [makeDevice({ id: "int-1", role: "INTERNAL" })];
    expect(pickBestDeviceFromEligible(devices, projA, "normal")?.id).toBe("int-1");
  });
});
