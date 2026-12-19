import { describe, expect, it } from "vitest";
import { classifyDeleteFamilyError } from "@/lib/deleteFamilyError";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const CODES: Array<[string, string]> = [
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_in_family", "notInFamily"],
  ["invalid_pin", "invalidPin"],
  ["pin_rate_limited", "pinRateLimited"],
  ["deletion_in_progress", "deletionInProgress"],
  ["deletion_busy", "deletionBusy"],
  ["storage_cleanup_failed", "storageCleanupFailed"],
  ["delete_failed", "deleteFailed"],
];

describe("classifyDeleteFamilyError", () => {
  it.each(CODES)("le code %s est classé %s", (code, kind) => {
    expect(classifyDeleteFamilyError(500, code)).toBe(kind);
  });

  it("le code prime sur le statut ; sans code, 401/403/429 servent de repli", () => {
    expect(classifyDeleteFamilyError(403, "invalid_pin")).toBe("invalidPin");
    expect(classifyDeleteFamilyError(401, undefined)).toBe("unauthorized");
    expect(classifyDeleteFamilyError(403, undefined)).toBe("parentOnly");
    expect(classifyDeleteFamilyError(429, undefined)).toBe("pinRateLimited");
  });

  it("réseau, statut inattendu ou code inconnu (dont un nom du prototype) : message générique", () => {
    expect(classifyDeleteFamilyError()).toBe("generic");
    expect(classifyDeleteFamilyError(502, undefined)).toBe("generic");
    expect(classifyDeleteFamilyError(500, "internal_error")).toBe("generic");
    expect(classifyDeleteFamilyError(500, "toString")).toBe("generic");
  });
});

describe("messages settings.deleteFamilyErrors", () => {
  const kinds = [...CODES.map(([, kind]) => kind), "generic"];
  it.each(kinds)("la clé %s existe en français et en anglais, sans texte brut du serveur", (kind) => {
    for (const langue of [fr, en]) {
      const message = (langue.settings.deleteFamilyErrors as Record<string, string>)[kind];
      expect(message).toBeTruthy();
      expect(message).not.toContain("Failed to delete");
    }
  });

  it("les deux langues portent les mêmes clés de suppression du foyer", () => {
    const cles = (langue: typeof fr) => Object.keys(langue.settings).filter((k) => k.startsWith("deleteFamily")).sort();
    expect(cles(en)).toEqual(cles(fr));
    expect(Object.keys(en.settings.deleteFamilyErrors).sort()).toEqual(Object.keys(fr.settings.deleteFamilyErrors).sort());
  });
});
