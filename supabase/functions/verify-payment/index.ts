import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { avecCors } from "../_shared/http.ts";
import { handleVerifyPayment } from "./handler.ts";

Deno.serve(avecCors({ contexte: "verify-payment", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) => {
  const supabaseAdmin = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "",
    { auth: { persistSession: false } }
  );

  const supabaseClient = createClient(
    Deno.env.get("SUPABASE_URL") ?? "",
    Deno.env.get("SUPABASE_ANON_KEY") ?? ""
  );

  const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY") || "", {
    apiVersion: "2025-08-27.basil",
  });

  return handleVerifyPayment(req, {
    getUser: async (token) => {
      const { data } = await supabaseClient.auth.getUser(token);
      return data.user ? { id: data.user.id, email: data.user.email } : null;
    },
    isParent: async (userId) => {
      const { data } = await supabaseAdmin
        .from("user_roles")
        .select("role")
        .eq("user_id", userId)
        .eq("role", "parent")
        .maybeSingle();
      return data?.role === "parent";
    },
    getFamily: async (userId) => {
      const { data: profile } = await supabaseAdmin
        .from("profiles")
        .select("family_id")
        .eq("user_id", userId)
        .maybeSingle();
      if (!profile?.family_id) return { familyId: null, plan: null };
      const { data: family } = await supabaseAdmin
        .from("families")
        .select("plan")
        .eq("id", profile.family_id)
        .maybeSingle();
      return { familyId: profile.family_id, plan: family?.plan ?? null };
    },
    listSessions: async (email) => {
      const customers = await stripe.customers.list({ email, limit: 1 });
      if (customers.data.length === 0) return [];
      const sessions = await stripe.checkout.sessions.list({ customer: customers.data[0].id, limit: 10 });
      return sessions.data;
    },
    prixPlanFamille: Deno.env.get("STRIPE_PRICE_ID_FAMILY"),
    prixDesArticles: async (sessionId) => {
      const articles = await stripe.checkout.sessions.listLineItems(sessionId, { limit: 100 });
      return articles.data.map((article: Stripe.LineItem) => article.price?.id ?? null);
    },
    claim: (familyId, paymentIntentId) =>
      supabaseAdmin.rpc("claim_stripe_payment", { _family_id: familyId, _payment_intent_id: paymentIntentId }),
  });
}));
