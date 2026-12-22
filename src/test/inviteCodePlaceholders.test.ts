import { describe, it, expect } from "vitest";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Les nouveaux foyers reçoivent un code de 12 caractères hexadécimaux : les exemples affichés dans les champs de
// saisie doivent montrer ce format, sinon un parent ou un enfant croit à une erreur en voyant un code plus long.
describe("exemples de code d'invitation", () => {
  it("les exemples de code d'invitation suivent le format à 12 caractères", () => {
    const exemples = [
      { valeur: fr.auth.childFamilyCodePlaceholder, prefixe: "Ex : " },
      { valeur: fr.family.inviteCodePlaceholder, prefixe: "Ex : " },
      { valeur: en.auth.childFamilyCodePlaceholder, prefixe: "e.g. " },
      { valeur: en.family.inviteCodePlaceholder, prefixe: "e.g. " },
    ];

    for (const { valeur, prefixe } of exemples) {
      expect(valeur).toContain("3f9a1c07b2e4");
      expect(valeur).not.toContain("a1b2c3d4");
      expect(valeur.startsWith(prefixe)).toBe(true);
    }
  });
});
