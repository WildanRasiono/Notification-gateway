import crypto from "crypto";
import { getEnv } from "../../config/env";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

export class CryptoService {
  private readonly key: Buffer;

  constructor(secretKey?: string) {
    const rawKey = secretKey ?? getEnv().APP_ENCRYPTION_KEY;
    // Derive a deterministic 32-byte AES-256 key using SHA-256
    this.key = crypto.createHash("sha256").update(rawKey, "utf8").digest();
  }

  encrypt(plaintext: string): string {
    const iv = crypto.randomBytes(IV_LENGTH);
    const cipher = crypto.createCipheriv(ALGORITHM, this.key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
    const authTag = cipher.getAuthTag();
    return `${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
  }

  decrypt(ciphertext: string): string {
    const parts = ciphertext.split(":");
    if (parts.length !== 3) {
      throw new Error("Format ciphertext AES-256-GCM tidak valid.");
    }
    const [ivB64, tagB64, dataB64] = parts;
    const iv = Buffer.from(ivB64, "base64");
    const authTag = Buffer.from(tagB64, "base64");
    const encrypted = Buffer.from(dataB64, "base64");

    const decipher = crypto.createDecipheriv(ALGORITHM, this.key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
    return decrypted.toString("utf8");
  }

  signPayload(payload: string, secret: string): string {
    const hmac = crypto.createHmac("sha256", secret).update(payload, "utf8").digest("hex");
    return `sha256=${hmac}`;
  }

  verifySignature(payload: string, secret: string, signatureHeader: string): boolean {
    const expected = this.signPayload(payload, secret);
    const bufA = Buffer.from(expected, "utf8");
    const bufB = Buffer.from(signatureHeader, "utf8");
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
  }

  static generateWebhookSecret(): string {
    return `whsec_${crypto.randomBytes(24).toString("hex")}`;
  }
}
