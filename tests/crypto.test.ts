import { describe, expect, it } from "vitest";
import { generateApiKey, hashApiKey } from "../src/core/utils/crypto";

describe("API Key crypto utilities", () => {
  it("menghasilkan API key dengan prefix dan SHA-256 hash konsisten", () => {
    const generated = generateApiKey();
    expect(generated.rawKey.startsWith("ngw_live_")).toBe(true);
    expect(generated.keyPrefix).toBe(generated.rawKey.slice(0, 12));
    expect(generated.keyHash).toHaveLength(64);
    expect(hashApiKey(generated.rawKey)).toBe(generated.keyHash);
  });
});
