// Logique de reset-child-password, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir
// tester les refus sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Sous-ensemble du client porteur du jeton de l'appelant. */
export interface UserClientLike {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
  /** Preuve PIN parentale récente (5 minutes), évaluée par la base avec le jeton de l'appelant. */
  rpc(fn: "has_recent_parent_pin"): PromiseLike<{ data: unknown; error: unknown }>;
}

/** Sous-ensemble du client service_role. */
export interface AdminClientLike {
  from(table: "user_roles" | "profiles"): {
    select(columns: string): {
      eq(column: string, value: string): {
        single(): PromiseLike<{ data: { role?: string; family_id?: string | null } | null }>;
      };
    };
  };
  auth: {
    admin: {
      updateUserById(userId: string, attributes: { password: string }): PromiseLike<{ error: { message: string } | null }>;
    };
  };
}

export interface ResetChildPasswordClients {
  userClient: UserClientLike;
  adminClient: AdminClientLike;
}

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

/** Réinitialise le mot de passe d'un enfant du foyer, à la demande d'un parent avec une preuve PIN récente. */
export async function handleResetChildPassword(
  req: Request,
  createClients: (authHeader: string) => ResetChildPasswordClients,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return json({ error: "Missing authorization" }, 401);
    }

    const { child_id, new_password } = await req.json();

    if (!child_id || !new_password) {
      return json({ error: "child_id and new_password are required" }, 400);
    }

    if (new_password.length < 6) {
      return json({ error: "password_too_short" }, 400);
    }

    const { userClient, adminClient } = createClients(authHeader);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return json({ error: "Unauthorized" }, 401);
    }

    // ── Vérification 1 : le demandeur est bien un parent ──
    const { data: callerRole } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .single();

    if (callerRole?.role !== "parent") {
      return json({ error: "Only parents can reset child passwords" }, 403);
    }

    // ── Vérification 2 : preuve PIN récente, exigée côté serveur pour toute action réservée au parent ──
    const { data: pinOk, error: pinError } = await userClient.rpc("has_recent_parent_pin");
    if (pinError || pinOk !== true) {
      return json({ error: "pin_proof_required", code: "pin_proof_required" }, 403);
    }

    // ── Vérification 3 : l'enfant appartient bien à la même famille ──
    const { data: callerProfile } = await adminClient
      .from("profiles")
      .select("family_id")
      .eq("user_id", user.id)
      .single();

    const { data: childProfile } = await adminClient
      .from("profiles")
      .select("family_id")
      .eq("user_id", child_id)
      .single();

    if (
      !callerProfile?.family_id ||
      !childProfile?.family_id ||
      callerProfile.family_id !== childProfile.family_id
    ) {
      return json({ error: "Child is not in your family" }, 403);
    }

    // ── Vérification 4 : la cible est bien un enfant ──
    const { data: childRole } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", child_id)
      .single();

    if (childRole?.role !== "child") {
      return json({ error: "Target user is not a child" }, 403);
    }

    // ── Réinitialisation du mot de passe via l'API admin ──
    const { error: updateError } = await adminClient.auth.admin.updateUserById(child_id, {
      password: new_password,
    });

    if (updateError) {
      return json({ error: updateError.message }, 500);
    }

    return json({ success: true });
  } catch (err) {
    return json({ error: (err as Error).message }, 500);
  }
}
