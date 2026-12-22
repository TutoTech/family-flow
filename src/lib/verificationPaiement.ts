/**
 * Classement de la réponse de l'Edge Function verify-payment, appelée au retour de Stripe.
 * Seul { plan: "family" } prouve que le Plan Famille est actif ; les refus métier (409) sont définitifs,
 * tout le reste (plan encore gratuit, erreur réseau ou serveur) mérite une nouvelle tentative.
 */

export type RaisonRefus = "payment_already_used" | "family_already_has_payment";

export type ResultatVerification =
  | { statut: "active" }
  | { statut: "en_attente" }
  | { statut: "refuse"; raison: RaisonRefus }
  | { statut: "erreur" };

function estRaisonRefus(code: string | undefined): code is RaisonRefus {
  return code === "payment_already_used" || code === "family_already_has_payment";
}

/** data : corps 2xx de verify-payment ; codeErreur : code lu par lireCodeErreurFonction ; enErreur : invoke a renvoyé error. */
export function classerVerificationPaiement(
  data: unknown,
  enErreur: boolean,
  codeErreur: string | undefined,
): ResultatVerification {
  if (enErreur) {
    return estRaisonRefus(codeErreur) ? { statut: "refuse", raison: codeErreur } : { statut: "erreur" };
  }
  if (typeof data === "object" && data !== null && "plan" in data) {
    const { plan } = data as { plan: unknown };
    if (plan === "family") return { statut: "active" };
    if (plan === "free") return { statut: "en_attente" };
  }
  return { statut: "erreur" };
}
