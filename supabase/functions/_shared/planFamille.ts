/**
 * Règle d'achat du Plan Famille, partagée par les Edge Functions stripe-webhook et verify-payment : module pur,
 * sans import, testé par Vitest (via stripe-webhook/logique.ts) et par Deno (via verify-payment).
 */

/**
 * La session n'achète que le Plan Famille : au moins un article, et tous au prix configuré côté serveur.
 * Sans ce contrôle, une session payée pour un autre produit du compte Stripe, portant l'id d'un utilisateur dans
 * client_reference_id, activerait le plan (ADR « Contrôle de l'article payé »).
 */
export function sessionAchetePlanFamille(prixDesArticles: readonly (string | null)[], prixAttendu: string): boolean {
  return prixDesArticles.length > 0 && prixDesArticles.every((prix) => prix === prixAttendu);
}
