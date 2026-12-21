// Logique de delete-account, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir
// tester les refus et l'atomicité sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Codes d'erreur stables que le front traduit (voir src/lib/deleteAccountError.ts). */
export type DeleteAccountErrorCode =
  | "unauthorized"
  | "parent_only"
  | "last_parent_with_children"
  | "pin_proof_required"
  | "delete_failed"
  | "internal_error";

/** Sous-ensemble du client Supabase dont le handler a besoin. */
export interface UserClientLike {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
  /** Preuve PIN parentale récente (5 minutes), évaluée par la base avec le jeton de l'appelant. */
  rpc(fn: "has_recent_parent_pin"): PromiseLike<{ data: unknown; error: unknown }>;
}

export interface AdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        single(): PromiseLike<{ data: { role?: string; family_id?: string | null } | null }>;
      };
    };
  };
  /** Rôles de tous les membres du foyer `familyId` (et d'aucun autre) ; `error` non nul si la lecture a échoué. */
  familyRoles(familyId: string): PromiseLike<{ data: { role: string }[] | null; error: unknown }>;
  auth: {
    admin: {
      deleteUser(userId: string): PromiseLike<{ error: unknown }>;
    };
  };
}

export interface DeleteAccountClients {
  userClient: UserClientLike;
  adminClient: AdminClientLike;
}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function erreur(message: string, code: DeleteAccountErrorCode, status: number): Response {
  return json({ error: message, code }, status);
}

/**
 * Supprime le compte du parent authentifié, sauf s'il est le dernier parent d'un foyer qui a encore des enfants
 * (409 last_parent_with_children, avant tout appel de suppression : le client propose alors delete-family).
 *
 * Aucune écriture préalable (seulement des lectures) : profiles, user_roles, device_tokens et notifications partent en cascade
 * et les références personnelles des données familiales passent à NULL, le tout dans la transaction
 * unique de auth.admin.deleteUser. Si cet appel échoue, rien n'a changé.
 */
export async function handleDeleteAccount(
  req: Request,
  createClients: (authHeader: string) => DeleteAccountClients,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return erreur("Missing authorization", "unauthorized", 401);
    }

    const { userClient, adminClient } = createClients(authHeader);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return erreur("Unauthorized", "unauthorized", 401);
    }

    const { data: roleData } = await adminClient
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .single();

    if (roleData?.role !== "parent") {
      return erreur("Only parents can delete their account", "parent_only", 403);
    }

    // Action réservée au parent : preuve PIN récente exigée côté serveur, avant toute autre lecture.
    const { data: pinOk, error: pinError } = await userClient.rpc("has_recent_parent_pin");
    if (pinError || pinOk !== true) {
      return erreur("pin_proof_required", "pin_proof_required", 403);
    }

    // Le dernier parent d'un foyer qui contient encore un enfant ne peut pas partir seul : il laisserait des enfants
    // sans responsable. Le foyer vient du profil authentifié, jamais du corps ; le comptage ignore les autres foyers.
    const { data: profile } = await adminClient
      .from("profiles")
      .select("family_id")
      .eq("user_id", user.id)
      .single();
    if (profile?.family_id) {
      const { data: roles, error: rolesError } = await adminClient.familyRoles(profile.family_id);
      // Une lecture en échec n'est pas un foyer vide : on refuse plutôt que de supprimer à l'aveugle.
      if (rolesError || !roles) {
        console.error("Failed to read family members:", rolesError);
        return erreur("Internal server error", "internal_error", 500);
      }
      const parents = roles.filter((r) => r.role === "parent").length;
      const children = roles.filter((r) => r.role === "child").length;
      if (parents <= 1 && children > 0) {
        return erreur("Last parent cannot delete their account while children remain", "last_parent_with_children", 409);
      }
    }

    const { error: deleteError } = await adminClient.auth.admin.deleteUser(user.id);
    if (deleteError) {
      console.error("Failed to delete auth user:", deleteError);
      return erreur("Failed to delete account", "delete_failed", 500);
    }

    return json({ success: true }, 200);
  } catch (err) {
    console.error("delete-account error:", err);
    return erreur("Internal server error", "internal_error", 500);
  }
}
