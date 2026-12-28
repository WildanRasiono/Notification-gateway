import { describe, expect, it } from "vitest";
import { IdempotencyService, KeyValueStore } from "../src/core/services/idempotency.service";

class InMemoryStore implements KeyValueStore {
  private map = new Map<string, string>();
  async get(key: string) {
    return this.map.get(key) ?? null;
  }
  async set(key: string, value: string) {
    this.map.set(key, value);
    return "OK";
  }
}

describe("IdempotencyService", () => {
  it("mengembalikan job_id yang sama jika idempotency key sudah tercatat", async () => {
    const svc = new IdempotencyService(new InMemoryStore());

    expect(await svc.findExistingJobId("proj-1", "ticket-1042")).toBeNull();
    await svc.rememberJobId("proj-1", "ticket-1042", "job-abc-123");
    expect(await svc.findExistingJobId("proj-1", "ticket-1042")).toBe("job-abc-123");
    // Tenant berbeda tidak boleh saling bertabrakan
    expect(await svc.findExistingJobId("proj-2", "ticket-1042")).toBeNull();
  });
});
