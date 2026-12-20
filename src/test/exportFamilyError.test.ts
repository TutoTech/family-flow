import { describe, expect, it } from "vitest";
import { classifyExportFamilyError } from "@/lib/exportFamilyError";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const CODES: Array<[string, string]> = [
  ["unauthorized", "unauthorized"],
  ["parent_only", "parentOnly"],
  ["not_in_family", "notInFamily"],
  ["deletion_in_progress", "deletionInProgress"],
  ["export_failed", "exportFailed"],
];

describe("classifyExportFamilyError", () => {
  it.each(CODES)("le code %s est classé %s", (code, kind) => {
    expect(classifyExportFamilyError(500, code)).toBe(kind);
  });

  it("le code prime sur le statut ; sans code, 401/403/409 servent de repli", () => {
    expect(classifyExportFamilyError(403, "not_in_family")).toBe("notInFamily");
    expect(classifyExportFamilyError(401, undefined)).toBe("unauthorized");
    expect(classifyExportFamilyError(403, undefined)).toBe("parentOnly");
    expect(classifyExportFamilyError(409, undefined)).toBe("deletionInProgress");
  });

  it("réseau, statut inattendu ou code inconnu (dont un nom du prototype) : message générique", () => {
    expect(classifyExportFamilyError()).toBe("generic");
    expect(classifyExportFamilyError(502, undefined)).toBe("generic");
    expect(classifyExportFamilyError(401, "inconnu")).toBe("generic");
    expect(classifyExportFamilyError(500, "toString")).toBe("generic");
  });
});

describe("messages settings.exportDataErrors", () => {
  const kinds = [...CODES.map(([, kind]) => kind), "generic"];
  it.each(kinds)("la clé %s existe en français et en anglais, sans texte brut du serveur", (kind) => {
    for (const langue of [fr, en]) {
      const message = (langue.settings.exportDataErrors as Record<string, string>)[kind];
      expect(message).toBeTruthy();
      expect(message).not.toContain("Failed to export");
    }
  });

  it("les deux langues portent les mêmes clés d'export", () => {
    const cles = (langue: typeof fr) => Object.keys(langue.settings).filter((k) => k.startsWith("exportData")).sort();
    expect(cles(en)).toEqual(cles(fr));
    expect(Object.keys(en.settings.exportDataErrors).sort()).toEqual(Object.keys(fr.settings.exportDataErrors).sort());
  });
});
