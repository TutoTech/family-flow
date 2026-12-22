/**
 * Parcours d'achat unique du Plan Famille : l'Edge Function create-payment crée, pour le parent connecté,
 * une session Stripe Checkout liée à son compte, puis le navigateur y est redirigé.
 */

import { supabase } from "@/integrations/supabase/client";
import { lireCodeErreurFonction } from "@/lib/edgeFunctionError";

export type ErreurPaiementKind = "unauthorized" | "parentOnly" | "notConfigured" | "generic";

export class ErreurPaiement extends Error {
  constructor(public readonly kind: ErreurPaiementKind) {
    super(kind);
    this.name = "ErreurPaiement";
  }
}

/** Clé i18n du message pour chaque cas. */
export const CLE_ERREUR_PAIEMENT: Record<ErreurPaiementKind, string> = {
  unauthorized: "payment.startErrorUnauthorized",
  parentOnly: "payment.startErrorParentOnly",
  notConfigured: "payment.startErrorNotConfigured",
  generic: "payment.startErrorGeneric",
};

// Map et non objet littéral : un code comme « toString » ne doit pas résoudre vers le prototype.
const KIND_PAR_CODE = new Map<string, ErreurPaiementKind>([
  ["unauthorized", "unauthorized"],
  ["forbidden", "parentOnly"],
  ["payment_not_configured", "notConfigured"],
]);

/** Seule destination admise : la page Checkout hébergée par Stripe. */
const PREFIXE_CHECKOUT = "https://checkout.stripe.com/";

/** Redirection par défaut. Injectable, car jsdom (v20) ne permet ni de redéfinir ni d'espionner window.location.assign. */
export type Rediriger = (url: string) => void;

/** Clé i18n du message à afficher pour une erreur levée par lancerPaiementFamille (ou toute autre erreur). */
export function cleErreurPaiement(err: unknown): string {
  return CLE_ERREUR_PAIEMENT[err instanceof ErreurPaiement ? err.kind : "generic"];
}

/**
 * Demande la session Checkout au serveur puis y redirige le navigateur.
 * Rejette avec une ErreurPaiement en cas d'échec ; ne redirige jamais vers une adresse inattendue.
 */
export async function lancerPaiementFamille(
  rediriger: Rediriger = (url) => window.location.assign(url),
): Promise<void> {
  const { data, error } = await supabase.functions.invoke("create-payment");

  if (error) {
    const code = await lireCodeErreurFonction(error);
    throw new ErreurPaiement((code === undefined ? undefined : KIND_PAR_CODE.get(code)) ?? "generic");
  }

  const url: unknown = (data as { url?: unknown } | null)?.url;
  if (typeof url !== "string" || !url.startsWith(PREFIXE_CHECKOUT)) {
    throw new ErreurPaiement("generic");
  }
  rediriger(url);
}
