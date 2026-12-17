// Logique de delete-account, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir
// tester les refus et l'atomicité sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Codes d'erreur stables que le front traduit (voir src/lib/deleteAccountError.ts). */
export type DeleteAccountErrorCode = "unauthorized" | "parent_only" | "delete_failed" | "internal_error";

/** Sous-ensemble du client Supabase dont le handler a besoin. */
export interface UserClientLike {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
}

export interface AdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        single(): PromiseLike<{ data: { role?: string } | null }>;
      };
    };
  };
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
 * Supprime le compte du parent authentifié.
 *
 * Aucune écriture préalable : profiles, user_roles, device_tokens et notifications partent en cascade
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
