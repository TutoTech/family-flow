import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleStripeWebhook } from "./handler.ts";
import type { EvenementStripe } from "./logique.ts";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") ?? "", {
  apiVersion: "2025-08-27.basil",
  httpClient: Stripe.createFetchHttpClient(),
});
// constructEvent (synchrone) ne fonctionne pas sous Deno : WebCrypto n'offre que des API asynchrones.
const fournisseurCrypto = Stripe.createSubtleCryptoProvider();

const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL") ?? "",
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
  { auth: { persistSession: false } },
);

Deno.serve((req) =>
  handleStripeWebhook(req, {
    secretWebhook: Deno.env.get("STRIPE_WEBHOOK_SECRET"),
    prixPlanFamille: Deno.env.get("STRIPE_PRICE_ID_FAMILY"),
    // Tolérance d'horodatage : valeur par défaut du SDK (300 s), contre le rejeu d'une requête interceptée.
    verifierSignature: async (corps, signature, secret) =>
      (await stripe.webhooks.constructEventAsync(corps, signature, secret, undefined, fournisseurCrypto)) as unknown as EvenementStripe,
    prixDesArticles: async (sessionId) => {
      const articles = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
      return articles.data.map((article: Stripe.LineItem) => article.price?.id ?? null);
    },
    traiter: (p) =>
      supabaseAdmin.rpc("traiter_evenement_stripe", {
        _event_id: p.eventId,
        _event_type: p.eventType,
        _action: p.action,
        _payment_intent_id: p.paymentIntentId,
        _user_id: p.userId,
      }),
  })
);
