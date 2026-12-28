import crypto from "crypto";

export function hashApiKey(rawApiKey: string): string {
  return crypto.createHash("sha256").update(rawApiKey).digest("hex");
}

export function generateApiKey(prefix = "ngw_live_"): {
  rawKey: string;
  keyPrefix: string;
  keyHash: string;
} {
  const randomPart = crypto.randomBytes(24).toString("hex");
  const rawKey = `${prefix}${randomPart}`;
  return {
    rawKey,
    keyPrefix: rawKey.slice(0, 12),
    keyHash: hashApiKey(rawKey)
  };
}
