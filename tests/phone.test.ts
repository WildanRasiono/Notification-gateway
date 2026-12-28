import { describe, expect, it } from "vitest";
import { normalizeWhatsAppNumber } from "../src/core/utils/phone";

describe("normalizeWhatsAppNumber", () => {
  it("mengubah awalan 08 menjadi 628 dan menghapus simbol", () => {
    expect(normalizeWhatsAppNumber("0812-3456-7890")).toBe("6281234567890");
    expect(normalizeWhatsAppNumber("+62 812 3456 7890")).toBe("6281234567890");
    expect(normalizeWhatsAppNumber("6281234567890")).toBe("6281234567890");
  });

  it("mengembalikan null untuk nomor terlalu pendek atau tidak valid", () => {
    expect(normalizeWhatsAppNumber("12345")).toBeNull();
    expect(normalizeWhatsAppNumber("abc-def")).toBeNull();
  });
});
