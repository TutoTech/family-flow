import Stripe from "https://esm.sh/stripe@18.5.0";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { avecCors } from "../_shared/http.ts";
import { handleCreatePayment } from "./handler.ts";

Deno.serve(avecCors({ contexte: "create-payment", siteUrl: Deno.env.get("PUBLIC_SITE_URL") }, (req) => {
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

  return handleCreatePayment(req, {
    priceId: Deno.env.get("STRIPE_PRICE_ID_FAMILY"),
    siteUrl: Deno.env.get("PUBLIC_SITE_URL"),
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
    findCustomerId: async (email) => {
      const customers = await stripe.customers.list({ email, limit: 1 });
      return customers.data[0]?.id;
    },
    createSession: async (p) => {
      const session = await stripe.checkout.sessions.create({
        customer: p.customer,
        customer_email: p.customer_email,
        line_items: [{ price: p.priceId, quantity: 1 }],
        mode: "payment",
        success_url: p.success_url,
        cancel_url: p.cancel_url,
        client_reference_id: p.client_reference_id,
        metadata: p.metadata,
      });
      return { url: session.url };
    },
  });
}));
