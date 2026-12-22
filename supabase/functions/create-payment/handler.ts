/**
 * Création de la session Stripe Checkout, sans dépendance Deno ni Stripe : les accès externes sont injectés.
 */

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface CreatePaymentDeps {
  /** Identifiant du prix Stripe du Plan Famille, lu dans la configuration du serveur (STRIPE_PRICE_ID_FAMILY). */
  priceId: string | undefined;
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

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

export async function handleCreatePayment(req: Request, deps: CreatePaymentDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const user = token ? await deps.getUser(token) : null;
    if (!user?.email) return json({ error: "unauthorized" }, 401);

    if (!(await deps.isParent(user.id))) return json({ error: "forbidden" }, 403);

    // Sans prix configuré, aucun appel à Stripe : le client affiche un message d'indisponibilité.
    const priceId = deps.priceId?.trim();
    if (!priceId) {
      console.error("create-payment : STRIPE_PRICE_ID_FAMILY absent");
      return json({ error: "payment_not_configured" }, 500);
    }

    const customerId = await deps.findCustomerId(user.email);
    const origin = req.headers.get("origin") || "http://localhost:5173";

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
    console.error("Create payment error:", error);
    // Code stable : le client le traduit, et aucun détail de Stripe ne sort du serveur.
    return json({ error: "payment_creation_failed" }, 500);
  }
}
