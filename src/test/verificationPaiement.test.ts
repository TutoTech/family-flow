import { describe, expect, it } from "vitest";
import { classerVerificationPaiement } from "@/lib/verificationPaiement";

describe("classerVerificationPaiement", () => {
  it("classe les refus métier", () => {
    expect(classerVerificationPaiement(null, true, "family_already_has_payment")).toEqual({
      statut: "refuse",
      raison: "family_already_has_payment",
    });
    expect(classerVerificationPaiement(null, true, "payment_already_used")).toEqual({
      statut: "refuse",
      raison: "payment_already_used",
    });
  });

  it.each([
    { data: null, enErreur: true, code: undefined, attendu: "erreur" },
    { data: null, enErreur: true, code: "unauthorized", attendu: "erreur" },
    { data: null, enErreur: true, code: "payment_not_configured", attendu: "erreur" },
    { data: { plan: "free" }, enErreur: false, code: undefined, attendu: "en_attente" },
    { data: { plan: "family" }, enErreur: false, code: undefined, attendu: "active" },
    { data: "inattendu", enErreur: false, code: undefined, attendu: "erreur" },
  ])("classe erreur, attente et activation ($attendu)", ({ data, enErreur, code, attendu }) => {
    expect(classerVerificationPaiement(data, enErreur, code)).toEqual({ statut: attendu });
  });
});
