import { describe, expect, it } from "vitest";
import { classifyRegenerateInviteCodeError, type RegenerateInviteCodeErrorKind } from "@/lib/regenerateInviteCodeError";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Textes de la spec (WORK-583, §5.2), recopiés tels quels.
const TEXTES_FR: Record<string, string> = {
  newInviteCode: "Nouveau code",
  newInviteCodeTitle: "Créer un nouveau code ?",
  newInviteCodeDesc:
    "L'ancien code cessera immédiatement de fonctionner, pour rejoindre le foyer comme pour la connexion des enfants. Les enfants déjà connectés le restent, mais devront saisir le nouveau code à leur prochaine connexion : pensez à le leur transmettre.",
  newInviteCodeConfirm: "Oui, créer un nouveau code",
  newInviteCodeCreating: "Création…",
  newInviteCodeSuccess: "Nouveau code créé",
  newInviteCodeSuccessDesc: "Transmettez-le aux membres du foyer : l'ancien ne fonctionne plus.",
  newInviteCodeError: "Impossible de créer un nouveau code",
  newInviteCodeErrorDesc: "Vérifiez votre connexion, puis réessayez.",
  newInviteCodeDeletionInProgress: "Ce foyer est en cours de suppression : son code ne peut plus être changé.",
};

describe("regenerateInviteCodeError", () => {
  it.each<[unknown, RegenerateInviteCodeErrorKind]>([
    [{ message: "pin_proof_required" }, "pinProofRequired"],
    [{ message: "deletion_in_progress" }, "deletionInProgress"],
    [{ message: "forbidden" }, "generic"],
    [{ message: "invite_code_generation_failed" }, "generic"],
    [new Error("Failed to fetch"), "generic"],
    [null, "generic"],
  ])("classe les refus du renouvellement du code (%o → %s)", (error, kind) => {
    expect(classifyRegenerateInviteCodeError(error)).toBe(kind);
  });

  it("les textes du nouveau code existent en français et en anglais", () => {
    const frFamily = fr.family as Record<string, unknown>;
    const enFamily = en.family as Record<string, unknown>;
    expect(Object.keys(TEXTES_FR)).toHaveLength(10);
    for (const [key, attendu] of Object.entries(TEXTES_FR)) {
      expect(frFamily[key]).toBe(attendu);
      const anglais = enFamily[key];
      expect(typeof anglais === "string" && anglais.trim().length > 0).toBe(true);
      expect(anglais).not.toBe(attendu);
    }
  });
});
