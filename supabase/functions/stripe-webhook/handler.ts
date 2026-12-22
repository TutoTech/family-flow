/**
 * Réception des événements Stripe, sans dépendance Deno ni Stripe : les accès externes sont injectés.
 * Appel serveur à serveur (Stripe) : pas d'en-têtes CORS, pas de JWT ; l'authenticité vient de la signature.
 * Codes de réponse : 2xx = acquitté (Stripe n'insiste pas) ; 4xx/5xx = Stripe renverra l'événement.
 */

import { interpreterEvenement, sessionAchetePlanFamille, type EvenementStripe } from "./logique.ts";

export interface StripeWebhookDeps {
  secretWebhook: string | undefined;
  /** Identifiant du prix Stripe du Plan Famille (STRIPE_PRICE_ID_FAMILY) : seul article qui active le plan. */
  prixPlanFamille: string | undefined;
  /** Lève une erreur si la signature est invalide ou trop ancienne. */
  verifierSignature(corps: string, signature: string, secret: string): Promise<EvenementStripe>;
  /** Identifiants de prix des articles de la session Checkout (null si un article n'a pas de prix). */
  prixDesArticles(sessionId: string): Promise<(string | null)[]>;
  /** Appelle la fonction SQL traiter_evenement_stripe. */
  traiter(p: {
    eventId: string;
    eventType: string;
    action: "activer" | "revoquer";
    paymentIntentId: string;
    userId: string | null;
  }): PromiseLike<{ data: unknown; error: unknown }>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { headers: { "Content-Type": "application/json" }, status });
}

const RESULTATS_NOMINAUX = new Set(["ok", "revoked", "duplicate"]);

export async function handleStripeWebhook(req: Request, deps: StripeWebhookDeps): Promise<Response> {
  if (req.method !== "POST") return json({ error: "method_not_allowed" }, 405);

  const secret = deps.secretWebhook?.trim();
  if (!secret) {
    console.error("stripe-webhook : STRIPE_WEBHOOK_SECRET absent");
    return json({ error: "webhook_not_configured" }, 500);
  }

  const signature = req.headers.get("stripe-signature")?.trim();
  if (!signature) return json({ error: "missing_signature" }, 400);

  // Corps brut, tel que signé par Stripe : un JSON re-sérialisé ne vérifierait plus. Ni le corps ni la signature ne
  // sont journalisés.
  let evenement: EvenementStripe;
  try {
    const corps = await req.text();
    evenement = await deps.verifierSignature(corps, signature, secret);
  } catch {
    return json({ error: "invalid_signature" }, 400);
  }

  const interpretation = interpreterEvenement(evenement);
  if (interpretation.action === "ignorer") return json({ received: true, ignored: interpretation.raison });

  try {
    if (interpretation.action === "activer") {
      const prixAttendu = deps.prixPlanFamille?.trim();
      if (!prixAttendu) {
        // 500 : Stripe renverra l'événement, qui sera traité une fois la variable définie.
        console.error("stripe-webhook : STRIPE_PRICE_ID_FAMILY absent");
        return json({ error: "webhook_not_configured" }, 500);
      }
      if (!sessionAchetePlanFamille(await deps.prixDesArticles(interpretation.sessionId), prixAttendu)) {
        console.warn("stripe-webhook : session payée hors Plan Famille ignorée", evenement.id);
        return json({ received: true, ignored: "article_non_reconnu" });
      }
    }

    const { data, error } = await deps.traiter({
      eventId: evenement.id,
      eventType: evenement.type,
      action: interpretation.action,
      paymentIntentId: interpretation.paymentIntentId,
      userId: interpretation.action === "activer" ? interpretation.userId : null,
    });
    if (error) throw error;

    // Résultat non nominal (foyer introuvable, paiement déjà utilisé…) : acquitté, à réconcilier à la main.
    if (typeof data !== "string" || !RESULTATS_NOMINAUX.has(data)) {
      console.warn("stripe-webhook : événement à réconcilier", evenement.id, data);
    }
    return json({ received: true, result: data });
  } catch (erreur) {
    // Message technique seulement (base ou API Stripe) : aucune donnée de l'événement.
    const message = erreur instanceof Error ? erreur.message : (erreur as { message?: unknown } | null)?.message;
    console.error("stripe-webhook : échec du traitement", evenement.id, message);
    return json({ error: "processing_failed" }, 500);
  }
}
