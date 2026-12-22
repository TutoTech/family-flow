import { describe, expect, it } from "vitest";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

describe("textes du blocage après trop d'essais de code du foyer", () => {
  it("les textes de blocage existent en français et en anglais", () => {
    expect(fr.auth.tooManyAttempts).toBe("Trop de tentatives. Réessaie dans 15 minutes.");
    expect(fr.family.tooManyAttempts).toBe("Trop de tentatives");
    expect(fr.family.tooManyAttemptsDesc).toBe("Réessayez dans 15 minutes.");
    for (const langue of [fr, en]) {
      expect(langue.auth.tooManyAttempts).not.toBe("");
      expect(langue.family.tooManyAttempts).not.toBe("");
      expect(langue.family.tooManyAttemptsDesc).not.toBe("");
      // La durée affichée doit rester alignée sur le blocage de 15 minutes appliqué par la base.
      expect(langue.auth.tooManyAttempts).toContain("15");
      expect(langue.family.tooManyAttemptsDesc).toContain("15");
    }
  });
});
