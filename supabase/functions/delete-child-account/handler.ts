// Logique de delete-child-account, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir
// tester chaque refus et l'ordre des effets (PIN, Storage puis Auth) sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Codes d'erreur stables que le front traduit (voir src/lib/deleteChildAccountError.ts). */
export type DeleteChildAccountErrorCode =
  | "unauthorized"
  | "method_not_allowed"
  | "invalid_payload"
  | "parent_only"
  | "not_same_family"
  | "target_not_child"
  | "invalid_pin"
  | "pin_rate_limited"
  | "storage_cleanup_failed"
  | "delete_failed"
  | "internal_error";

export interface UserClientLike {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
}

interface StorageObject {
  name: string;
}

export interface AdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: Record<string, string | null> | null; error?: unknown }>;
      };
    };
  };
  rpc(fn: "verify_parent_pin_attempt", args: { _user_id: string; _pin_hash: string }): PromiseLike<{ data: unknown; error: unknown }>;
  storage: {
    from(bucket: string): {
      list(path: string, options: { limit: number; offset: number }): PromiseLike<{ data: StorageObject[] | null; error: unknown }>;
      remove(paths: string[]): PromiseLike<{ error: unknown }>;
    };
  };
  auth: {
    admin: {
      getUserById(userId: string): PromiseLike<{ data: { user: { id: string } | null } | null; error: { status?: number; code?: string } | null }>;
      deleteUser(userId: string): PromiseLike<{ error: unknown }>;
    };
  };
}

export interface DeleteChildAccountClients {
  userClient: UserClientLike;
  adminClient: AdminClientLike;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE_SIZE = 100;
export const MAX_STORAGE_PAGES = 10;

function json(body: Record<string, unknown>, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extraHeaders },
  });
}

function erreur(message: string, code: DeleteChildAccountErrorCode, status: number, extraHeaders?: Record<string, string>): Response {
  return json({ error: message, code }, status, extraHeaders);
}

/** SHA-256 hexadécimal, même format que profiles.pin_code_hash (voir SetPinDialog). */
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function lireCorps(req: Request): Promise<{ child_id: string; pin?: unknown } | null> {
  try {
    const corps: unknown = await req.json();
    if (typeof corps !== "object" || corps === null || Array.isArray(corps)) return null;
    const { child_id, pin } = corps as Record<string, unknown>;
    if (typeof child_id !== "string" || !UUID_RE.test(child_id)) return null;
    return { child_id, pin };
  } catch {
    return null;
  }
}

/**
 * Supprime le compte enfant `child_id` à la demande d'un parent du même foyer.
 *
 * Ordre des effets : PIN (si configuré), puis nettoyage du bucket avatars, puis auth.admin.deleteUser. Les
 * données de la base partent toutes en cascade dans la transaction de deleteUser : aucune mutation directe
 * sur public.*. Une reprise après échec est idempotente (avatar déjà vide, compte déjà supprimé).
 */
export async function handleDeleteChildAccount(
  req: Request,
  createClients: (authHeader: string) => DeleteChildAccountClients,
): Promise<Response> {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") {
    return erreur("Method not allowed", "method_not_allowed", 405);
  }

  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) {
      return erreur("Missing authorization", "unauthorized", 401);
    }

    const corps = await lireCorps(req);
    if (!corps) {
      return erreur("Invalid payload", "invalid_payload", 400);
    }
    const { child_id: childId, pin } = corps;

    const { userClient, adminClient } = createClients(authHeader);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return erreur("Unauthorized", "unauthorized", 401);
    }
    if (childId === user.id) {
      return erreur("Target is not a child account", "target_not_child", 403);
    }

    const { data: callerRole } = await adminClient.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (callerRole?.role !== "parent") {
      return erreur("Only parents can delete a child account", "parent_only", 403);
    }

    // Le hash du PIN reste côté serveur : il n'est jamais renvoyé au navigateur.
    const { data: callerProfile } = await adminClient
      .from("profiles").select("family_id, pin_code_hash").eq("user_id", user.id).maybeSingle();
    if (!callerProfile?.family_id) {
      return erreur("Not in the same family", "not_same_family", 403);
    }

    if (callerProfile.pin_code_hash) {
      // Une absence de PIN ou une saisie invalide consomme une tentative (hash vide, jamais égal).
      const pinHash = typeof pin === "string" && /^\d{4}$/.test(pin) ? await sha256Hex(pin) : "";
      const { data: verdict, error: rpcError } = await adminClient.rpc("verify_parent_pin_attempt", {
        _user_id: user.id,
        _pin_hash: pinHash,
      });
      if (rpcError) {
        console.error("PIN verification failed:", rpcError);
        return erreur("Internal server error", "internal_error", 500);
      }
      if (verdict === "rate_limited") {
        return erreur("Too many PIN attempts", "pin_rate_limited", 429, { "Retry-After": "900" });
      }
      if (verdict !== "ok") {
        return erreur("Invalid PIN", "invalid_pin", 403);
      }
    }

    const { data: childProfile } = await adminClient
      .from("profiles").select("family_id").eq("user_id", childId).maybeSingle();
    if (!childProfile) {
      // Profil absent : soit la suppression a déjà abouti (réponse perdue), soit un utilisateur auth sans foyer.
      const { data: authLookup, error: authLookupError } = await adminClient.auth.admin.getUserById(childId);
      const absent = authLookupError ? (authLookupError.status === 404 || authLookupError.code === "user_not_found") : !authLookup?.user;
      if (absent) {
        return json({ success: true, already_deleted: true }, 200);
      }
      return erreur("Not in the same family", "not_same_family", 403);
    }
    if (childProfile.family_id !== callerProfile.family_id) {
      return erreur("Not in the same family", "not_same_family", 403);
    }

    const { data: targetRole } = await adminClient.from("user_roles").select("role").eq("user_id", childId).maybeSingle();
    if (targetRole?.role !== "child") {
      return erreur("Target is not a child account", "target_not_child", 403);
    }

    // Nettoyage Storage : aucune suppression de compte tant que des fichiers peuvent rester non listés.
    const bucket = adminClient.storage.from("avatars");
    const paths: string[] = [];
    for (let page = 0; page < MAX_STORAGE_PAGES; page++) {
      const { data: batch, error: listError } = await bucket.list(childId, { limit: PAGE_SIZE, offset: page * PAGE_SIZE });
      if (listError || !batch) {
        console.error("Failed to list avatars:", listError);
        return erreur("Storage cleanup failed", "storage_cleanup_failed", 500);
      }
      paths.push(...batch.map((item) => `${childId}/${item.name}`));
      if (batch.length < PAGE_SIZE) break;
      if (page === MAX_STORAGE_PAGES - 1) {
        console.error("Too many avatar files to list for one child");
        return erreur("Storage cleanup failed", "storage_cleanup_failed", 500);
      }
    }
    if (paths.length > 0) {
      const { error: removeError } = await bucket.remove(paths);
      if (removeError) {
        console.error("Failed to remove avatars:", removeError);
        return erreur("Storage cleanup failed", "storage_cleanup_failed", 500);
      }
    }

    const { error: deleteError } = await adminClient.auth.admin.deleteUser(childId);
    if (deleteError) {
      console.error("Failed to delete child auth user:", deleteError);
      return erreur("Failed to delete account", "delete_failed", 500);
    }

    return json({ success: true }, 200);
  } catch (err) {
    console.error("delete-child-account error:", err);
    return erreur("Internal server error", "internal_error", 500);
  }
}
