/**
 * Logique du rachat de code d'activation, sans dépendance Deno ni Supabase : les accès externes sont injectés
 * pour que les cas d'accès et de réponse soient testés par `deno test`.
 */

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

export interface RedeemDeps {
  /** Utilisateur du jeton, ou null si le jeton est absent ou invalide. */
  getUser(token: string): Promise<{ id: string } | null>;
  /** Vrai si l'utilisateur a le rôle parent dans user_roles. */
  isParent(userId: string): Promise<boolean>;
  /** Appelle la fonction SQL redeem_activation_code (une seule transaction). */
  redeem(code: string, userId: string): PromiseLike<{ data: unknown; error: unknown }>;
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Content-Type": "application/json" },
    status,
  });
}

export async function handleRedeem(req: Request, deps: RedeemDeps): Promise<Response> {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });

  try {
    const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
    const user = token ? await deps.getUser(token) : null;
    if (!user) return json({ error: "unauthorized" }, 401);

    // Seul un parent peut changer le plan du foyer, comme côté interface.
    if (!(await deps.isParent(user.id))) return json({ error: "forbidden" }, 403);

    const body = await req.json().catch(() => null);
    const brut = typeof body?.code === "string" ? body.code : "";
    const code = brut.trim().toUpperCase();
    if (code.length < 6 || code.length > 40) return json({ error: "invalid_code" }, 400);

    const { data, error } = await deps.redeem(code, user.id);
    if (error) {
      console.error("Redeem activation code error:", error);
      return json({ error: "internal_error" }, 500);
    }

    const resultat = data as { status?: string; plan?: string } | null;
    switch (resultat?.status) {
      case "ok":
        return json({ success: true, plan: resultat.plan });
      case "no_family":
        return json({ error: "no_family" }, 400);
      case "code_not_found":
        return json({ error: "code_not_found" }, 404);
      case "code_already_used":
        return json({ error: "code_already_used" }, 409);
      default:
        return json({ error: "internal_error" }, 500);
    }
  } catch (error) {
    console.error("Redeem activation code error:", error);
    return json({ error: "internal_error" }, 500);
  }
}
