/**
 * Création de la session Stripe Checkout, sans dépendance Deno ni Stripe : les accès externes sont injectés.
 */

import { extraireJeton, json } from "../_shared/http.ts";
import { journaliserErreur } from "../_shared/journalErreur.ts";
import { analyserOrigine } from "../_shared/origine.ts";

export interface CreatePaymentDeps {
  /** Identifiant du prix Stripe du Plan Famille, lu dans la configuration du serveur (STRIPE_PRICE_ID_FAMILY). */
  priceId: string | undefined;
  /** Origine publique de l'application (PUBLIC_SITE_URL), seule base des adresses de retour Stripe. */
  siteUrl: string | undefined;
  getUser(token: string): Promise<{ id: string; email?: string } | null>;
  isParent(userId: string): Promise<boolean>;
  /** Identifiant du client Stripe portant cet e-mail, s'il existe. */
  findCustomerId(email: string): Promise<string | undefined>;
  /** Crée la session Checkout et renvoie son URL. */
  createSession(params: {
    customer?: string;
    customer_email?: string;
    priceId: string;
    success_url: string;
    cancel_url: string;
    client_reference_id: string;
    metadata: { user_id: string };
  }): Promise<{ url: string | null }>;
}

/**
 * Origine des adresses de retour Stripe, lue uniquement dans la configuration du serveur : l'en-tête Origin est choisi
 * librement hors navigateur et permettrait de renvoyer l'acheteur vers un domaine tiers après le paiement.
 * Configuration absente ou invalide : repli sur la production plutôt qu'un refus, pour ne pas bloquer les achats.
 */
export function origineDeRetour(siteUrl: string | undefined): string {
  const { origine, probleme } = analyserOrigine(siteUrl);
  if (probleme) console.error(`create-payment : PUBLIC_SITE_URL ${probleme}, origine par défaut`);
  return origine;
}

export async function handleCreatePayment(req: Request, deps: CreatePaymentDeps): Promise<Response> {
  try {
    const token = extraireJeton(req);
    const user = token ? await deps.getUser(token) : null;
    if (!user?.email) return json({ error: "unauthorized" }, 401);

    if (!(await deps.isParent(user.id))) return json({ error: "forbidden" }, 403);

    // Sans prix configuré, aucun appel à Stripe : le client affiche un message d'indisponibilité.
    const priceId = deps.priceId?.trim();
    if (!priceId) {
      console.error("create-payment : STRIPE_PRICE_ID_FAMILY absent");
      return json({ error: "payment_not_configured" }, 500);
    }

    const origin = origineDeRetour(deps.siteUrl);
    const customerId = await deps.findCustomerId(user.email);

    // client_reference_id et metadata.user_id lient la session à son acheteur : verify-payment les exige.
    const session = await deps.createSession({
      customer: customerId,
      customer_email: customerId ? undefined : user.email,
      priceId,
      success_url: `${origin}/payment-success`,
      cancel_url: `${origin}/dashboard`,
      client_reference_id: user.id,
      metadata: { user_id: user.id },
    });

    if (!session.url) {
      console.error("create-payment : session Checkout sans URL");
      return json({ error: "payment_creation_failed" }, 500);
    }
    return json({ url: session.url });
  } catch (error) {
    journaliserErreur("create-payment : échec de la création du paiement", error);
    // Code stable : le client le traduit, et aucun détail de Stripe ne sort du serveur.
    return json({ error: "payment_creation_failed" }, 500);
  }
}
