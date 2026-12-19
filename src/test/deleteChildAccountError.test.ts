import { describe, expect, it } from "vitest";
import { classifyDeleteChildAccountError } from "@/lib/deleteChildAccountError";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const CODES: [string, string][] = [
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_same_family", "notSameFamily"],
  ["target_not_child", "targetNotChild"],
  ["invalid_pin", "invalidPin"],
  ["pin_rate_limited", "pinRateLimited"],
  ["storage_cleanup_failed", "storageCleanupFailed"],
  ["delete_failed", "deleteFailed"],
];

describe("classifyDeleteChildAccountError", () => {
  it.each(CODES)("le code %s donne le type %s", (code, kind) => {
    expect(classifyDeleteChildAccountError(400, code)).toBe(kind);
  });

  it("le code prime sur le statut", () => {
    expect(classifyDeleteChildAccountError(500, "invalid_pin")).toBe("invalidPin");
  });

  it("sans code exploitable, le statut sert de repli", () => {
    expect(classifyDeleteChildAccountError(429, undefined)).toBe("pinRateLimited");
    expect(classifyDeleteChildAccountError(401, undefined)).toBe("unauthorized");
    expect(classifyDeleteChildAccountError(403, undefined)).toBe("parentOnly");
  });

  it("erreur réseau, code inconnu ou interne : message générique", () => {
    expect(classifyDeleteChildAccountError()).toBe("generic");
    expect(classifyDeleteChildAccountError(500, "internal_error")).toBe("generic");
    expect(classifyDeleteChildAccountError(429, "code_inconnu")).toBe("generic");
    expect(classifyDeleteChildAccountError(500, "toString")).toBe("generic");
  });

  it("chaque type a un message en français et en anglais", () => {
    for (const [, kind] of [...CODES, ["", "generic"]]) {
      expect((fr.family.deleteChildErrors as Record<string, string>)[kind]).toBeTruthy();
      expect((en.family.deleteChildErrors as Record<string, string>)[kind]).toBeTruthy();
    }
  });
});
