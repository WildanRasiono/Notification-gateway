/**
 * Normalisasi nomor WhatsApp ke format digit internasional tanpa tanda '+'
 * Contoh:
 *  - "0812-3456-7890" -> "6281234567890"
 *  - "+62 812 3456 7890" -> "6281234567890"
 *  - "6281234567890" -> "6281234567890"
 */
export function normalizeWhatsAppNumber(raw: string): string | null {
  const digits = raw.replace(/[^\d]/g, "");
  if (!digits) return null;

  let normalized = digits;
  if (normalized.startsWith("0")) {
    normalized = `62${normalized.slice(1)}`;
  }

  // Standar panjang E.164: 10 hingga 15 digit
  if (normalized.length < 10 || normalized.length > 15) {
    return null;
  }

  return normalized;
}

const WHATSAPP_GROUP_ID_REGEX = /^[0-9-]{8,30}@g\.us$/;

/**
 * Normalisasi penerima WhatsApp (ID grup `@g.us` atau nomor personal E.164).
 */
export function normalizeWhatsAppRecipient(
  raw: string
): { recipient: string; isGroup: boolean } | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (WHATSAPP_GROUP_ID_REGEX.test(trimmed)) {
    return { recipient: trimmed, isGroup: true };
  }

  const personal = normalizeWhatsAppNumber(trimmed);
  if (!personal) return null;

  return { recipient: personal, isGroup: false };
}
