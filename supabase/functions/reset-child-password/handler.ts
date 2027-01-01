// Logique de reset-child-password, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir
// tester les refus sous `deno test`.

import { erreurInterne, extraireJeton, json } from "../_shared/http.ts";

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

/** Réinitialise le mot de passe d'un enfant du foyer, à la demande d'un parent avec une preuve PIN récente. */
export async function handleResetChildPassword(
  req: Request,
  createClients: (authHeader: string) => ResetChildPasswordClients,
): Promise<Response> {
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader || !extraireJeton(req)) {
      return json({ error: "unauthorized" }, 401);
    }

    const corps = await req.json().catch(() => null);
    const { child_id, new_password } = corps ?? {};

    if (typeof child_id !== "string" || typeof new_password !== "string" || !child_id || !new_password) {
      return json({ error: "invalid_payload" }, 400);
    }

    if (new_password.length < 6) {
      return json({ error: "password_too_short" }, 400);
    }

    const { userClient, adminClient } = createClients(authHeader);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return json({ error: "unauthorized" }, 401);
    }

    // ── Vérification 1 : le demandeur est bien un parent ──
    const { data: callerRole } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .single();

    if (callerRole?.role !== "parent") {
      return json({ error: "parent_only" }, 403);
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
      return json({ error: "not_same_family" }, 403);
    }

    // ── Vérification 4 : la cible est bien un enfant ──
    const { data: childRole } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", child_id)
      .single();

    if (childRole?.role !== "child") {
      return json({ error: "target_not_child" }, 403);
    }

    // ── Réinitialisation du mot de passe via l'API admin ──
    const { error: updateError } = await adminClient.auth.admin.updateUserById(child_id, {
      password: new_password,
    });

    if (updateError) {
      return erreurInterne("reset-child-password : mise à jour du mot de passe", updateError, "password_update_failed");
    }

    return json({ success: true });
  } catch (err) {
    return erreurInterne("reset-child-password : exception", err);
  }
}
