/**
 * Vérification d'un paiement Stripe, sans dépendance Deno ni Stripe : les accès externes sont injectés.
 */

import { journaliserErreur } from "../_shared/journalErreur.ts";
import { sessionAchetePlanFamille } from "../_shared/planFamille.ts";

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface CheckoutSessionLite {
  id: string;
  mode: string;
  payment_status: string;
  payment_intent: unknown;
  client_reference_id?: string | null;
  metadata?: Record<string, string> | null;
}

export interface VerifyPaymentDeps {
  getUser(token: string): Promise<{ id: string; email?: string } | null>;
  isParent(userId: string): Promise<boolean>;
  /** family_id du profil et plan du foyer ; family_id null si l'utilisateur n'a pas de foyer. */
  getFamily(userId: string): Promise<{ familyId: string | null; plan: string | null }>;
  /** Sessions Checkout des clients Stripe portant l'e-mail donné. */
  listSessions(email: string): Promise<CheckoutSessionLite[]>;
  /** Identifiant du prix Stripe du Plan Famille (STRIPE_PRICE_ID_FAMILY) : seul article qui active le plan. */
  prixPlanFamille: string | undefined;
  /** Identifiants de prix des articles de la session Checkout (null si un article n'a pas de prix). */
  prixDesArticles(sessionId: string): Promise<(string | null)[]>;
  /** Appelle la fonction SQL claim_stripe_payment. */
  claim(familyId: string, paymentIntentId: string): PromiseLike<{ data: unknown; error: unknown }>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

/**
 * Une session n'est retenue que si elle est payée ET liée explicitement à l'appelant : l'e-mail Stripe seul
 * ne prouve pas que l'acheteur est l'appelant. Les deux champs de liaison, quand ils sont présents, doivent
 * concorder ; au moins un doit l'être.
 */
export function estSessionDeLUtilisateur(s: CheckoutSessionLite, userId: string): boolean {
  if (s.mode !== "payment" || s.payment_status !== "paid") return false;
  if (typeof s.payment_intent !== "string" || s.payment_intent.length === 0) return false;
  const clientRef = s.client_reference_id?.trim() || "";
  const metaUserId = s.metadata?.user_id?.trim() || "";
  return (clientRef === userId || metaUserId === userId)
    && (!clientRef || clientRef === userId)
    && (!metaUserId || metaUserId === userId);
}

export async function handleVerifyPayment(req: Request, deps: VerifyPaymentDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const user = token ? await deps.getUser(token) : null;
    if (!user?.email) return json({ error: "unauthorized" }, 401);

    if (!(await deps.isParent(user.id))) return json({ error: "forbidden" }, 403);

    const { familyId, plan } = await deps.getFamily(user.id);
    if (!familyId) return json({ plan: "free" });
    // Foyer déjà payant : réponse idempotente, sans appel Stripe.
    if (plan === "family") return json({ plan: "family" });

    const prixAttendu = deps.prixPlanFamille?.trim();
    if (!prixAttendu) {
      // Sans prix de référence, impossible de savoir ce qui a été payé : aucune activation.
      console.error("verify-payment : STRIPE_PRICE_ID_FAMILY absent");
      return json({ error: "payment_not_configured" }, 500);
    }

    const candidates = (await deps.listSessions(user.email)).filter((s) => estSessionDeLUtilisateur(s, user.id));

    let dejaUtilise = false;
    for (const s of candidates) {
      if (!sessionAchetePlanFamille(await deps.prixDesArticles(s.id), prixAttendu)) {
        // Même règle que le webhook : une session payée pour un autre produit n'active pas le plan.
        console.warn("verify-payment : session payée hors Plan Famille ignorée");
        continue;
      }
      const { data, error } = await deps.claim(familyId, s.payment_intent as string);
      if (error) {
        journaliserErreur("verify-payment : échec de claim_stripe_payment", error);
        return json({ error: "Une erreur est survenue lors de la vérification du paiement." }, 500);
      }
      if (data === "ok") return json({ plan: "family" });
      if (data === "family_already_has_payment") return json({ error: "family_already_has_payment" }, 409);
      if (data === "payment_already_used") {
        dejaUtilise = true;
        continue;
      }
      // Paiement remboursé (journal du webhook Stripe) : il ne donne plus droit au plan ; on essaie la session suivante.
      if (data === "payment_refunded") continue;
      return json({ error: "Une erreur est survenue lors de la vérification du paiement." }, 500);
    }

    if (dejaUtilise) return json({ error: "payment_already_used" }, 409);
    return json({ plan: "free" });
  } catch (error) {
    journaliserErreur("verify-payment : échec de la vérification", error);
    return json({ error: "Une erreur est survenue lors de la vérification du paiement." }, 500);
  }
}
