import { describe, expect, it } from "vitest";
import { CryptoService } from "../src/core/services/crypto.service";

describe("CryptoService (AES-256-GCM & HMAC-SHA256)", () => {
  const cryptoSvc = new CryptoService("test_app_encryption_key_minimum_32_characters_long");

  it("encrypts and decrypts webhook secret symmetrically with unique IVs", () => {
    const plain = CryptoService.generateWebhookSecret();
    expect(plain.startsWith("whsec_")).toBe(true);

    const enc1 = cryptoSvc.encrypt(plain);
    const enc2 = cryptoSvc.encrypt(plain);

    expect(enc1).not.toBe(plain);
    expect(enc1).not.toBe(enc2);
    expect(cryptoSvc.decrypt(enc1)).toBe(plain);
    expect(cryptoSvc.decrypt(enc2)).toBe(plain);
  });

  it("throws when ciphertext is tampered", () => {
    const enc = cryptoSvc.encrypt("whsec_secret_payload");
    const tampered = enc.slice(0, -2) + (enc.endsWith("AA") ? "BB" : "AA");
    expect(() => cryptoSvc.decrypt(tampered)).toThrow();
  });

  it("signs and verifies X-Gateway-Signature using HMAC-SHA256", () => {
    const payload = JSON.stringify({ event: "notification.sent", job_id: "123" });
    const secret = "whsec_test_12345";
    const sig = cryptoSvc.signPayload(payload, secret);

    expect(sig.startsWith("sha256=")).toBe(true);
    expect(cryptoSvc.verifySignature(payload, secret, sig)).toBe(true);
    expect(cryptoSvc.verifySignature(payload + " ", secret, sig)).toBe(false);
    expect(cryptoSvc.verifySignature(payload, "wrong_secret", sig)).toBe(false);
  });
});
