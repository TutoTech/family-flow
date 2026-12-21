import { describe, expect, it } from "vitest";
import { classifyDeleteAccountError } from "@/lib/deleteAccountError";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

const KINDS = ["unauthorized", "parentOnly", "lastParentWithChildren", "deleteFailed", "pinProofRequired", "generic"] as const;

describe("classifyDeleteAccountError", () => {
  it("401 / unauthorized : session expirée", () => {
    expect(classifyDeleteAccountError(401, "unauthorized")).toBe("unauthorized");
  });

  it("403 / parent_only : compte non parent", () => {
    expect(classifyDeleteAccountError(403, "parent_only")).toBe("parentOnly");
  });

  it("lastParentWithChildren : 409 / last_parent_with_children", () => {
    expect(classifyDeleteAccountError(409, "last_parent_with_children")).toBe("lastParentWithChildren");
    // Le code prime : sans lui, un 409 reste une erreur générique.
    expect(classifyDeleteAccountError(409, undefined)).toBe("generic");
  });

  it("500 / delete_failed : échec de la suppression", () => {
    expect(classifyDeleteAccountError(500, "delete_failed")).toBe("deleteFailed");
  });

  it("403 / pin_proof_required : preuve PIN parentale manquante", () => {
    expect(classifyDeleteAccountError(403, "pin_proof_required")).toBe("pinProofRequired");
  });

  it("réponse sans code exploitable ou erreur réseau : message générique", () => {
    expect(classifyDeleteAccountError(502, undefined)).toBe("generic");
    expect(classifyDeleteAccountError(500, "internal_error")).toBe("generic");
    expect(classifyDeleteAccountError(undefined, undefined)).toBe("generic");
    expect(classifyDeleteAccountError(500, "code_inconnu")).toBe("generic");
  });

  it("le code prime sur le statut, mais un 401 sans code reste une session expirée", () => {
    expect(classifyDeleteAccountError(401, undefined)).toBe("unauthorized");
    expect(classifyDeleteAccountError(403, undefined)).toBe("parentOnly");
  });
});

describe("messages settings.deleteAccountErrors", () => {
  it.each(KINDS)("la clé %s existe en français et en anglais, sans texte brut du serveur", (kind) => {
    for (const langue of [fr, en]) {
      const message = langue.settings.deleteAccountErrors[kind];
      expect(message).toBeTruthy();
      expect(message).not.toContain("Failed to delete account");
    }
  });
});
