/**
 * Interprétation d'un événement Stripe déjà vérifié (signature) : module pur, sans import, testé par Vitest.
 * Seuls trois types agissent sur le plan (ADR « Événements traités ») ; tout le reste est acquitté et ignoré.
 */

export interface EvenementStripe {
  id: string;
  type: string;
  data: { object: Record<string, unknown> };
}

export type RaisonIgnoree =
  | "type_non_gere"
  | "mode_non_paiement"
  | "paiement_non_finalise"
  | "sans_payment_intent"
  | "sans_session"
  | "sans_utilisateur"
  | "liaison_incoherente"
  | "utilisateur_invalide"
  | "remboursement_partiel"
  | "article_non_reconnu";

export type Interpretation =
  | { action: "activer"; paymentIntentId: string; userId: string; sessionId: string }
  | { action: "revoquer"; paymentIntentId: string }
  | { action: "ignorer"; raison: RaisonIgnoree };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function chaineNonVide(v: unknown): string | null {
  return typeof v === "string" && v.trim().length > 0 ? v : null;
}

function texte(v: unknown): string {
  return typeof v === "string" ? v.trim() : "";
}

function interpreterSession(session: Record<string, unknown>): Interpretation {
  if (session.mode !== "payment") return { action: "ignorer", raison: "mode_non_paiement" };
  // Un paiement asynchrone (prélèvement) arrivera plus tard par checkout.session.async_payment_succeeded.
  if (session.payment_status !== "paid") return { action: "ignorer", raison: "paiement_non_finalise" };
  const paymentIntentId = chaineNonVide(session.payment_intent);
  if (!paymentIntentId) return { action: "ignorer", raison: "sans_payment_intent" };
  const sessionId = chaineNonVide(session.id);
  if (!sessionId) return { action: "ignorer", raison: "sans_session" };

  // Même règle de liaison que verify-payment (estSessionDeLUtilisateur) : les deux champs, quand ils sont présents,
  // doivent désigner le même utilisateur.
  const metadata = session.metadata;
  const clientRef = texte(session.client_reference_id);
  const metaUser = metadata !== null && typeof metadata === "object"
    ? texte((metadata as Record<string, unknown>).user_id)
    : "";
  if (!clientRef && !metaUser) return { action: "ignorer", raison: "sans_utilisateur" };
  if (clientRef && metaUser && clientRef !== metaUser) return { action: "ignorer", raison: "liaison_incoherente" };

  const userId = clientRef || metaUser;
  // Un id qui n'est pas un UUID ferait échouer le cast SQL à chaque nouvel envoi de Stripe : on l'ignore.
  if (!UUID.test(userId)) return { action: "ignorer", raison: "utilisateur_invalide" };

  return { action: "activer", paymentIntentId, userId, sessionId };
}

export function interpreterEvenement(evt: EvenementStripe): Interpretation {
  const objet = evt.data?.object ?? {};
  switch (evt.type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      return interpreterSession(objet);
    case "charge.refunded": {
      const paymentIntentId = chaineNonVide(objet.payment_intent);
      if (!paymentIntentId) return { action: "ignorer", raison: "sans_payment_intent" };
      // Un remboursement partiel ne rétrograde pas : règle commerciale non décidée (ADR « Événements traités »).
      if (objet.refunded !== true) return { action: "ignorer", raison: "remboursement_partiel" };
      return { action: "revoquer", paymentIntentId };
    }
    default:
      return { action: "ignorer", raison: "type_non_gere" };
  }
}

/**
 * La session n'achète que le Plan Famille : au moins un article, et tous au prix configuré côté serveur.
 * Sans ce contrôle, une session payée pour un autre produit du compte Stripe, portant l'id d'un utilisateur dans
 * client_reference_id, activerait le plan (ADR « Contrôle de l'article payé »).
 */
export function sessionAchetePlanFamille(prixDesArticles: readonly (string | null)[], prixAttendu: string): boolean {
  return prixDesArticles.length > 0 && prixDesArticles.every((prix) => prix === prixAttendu);
}
