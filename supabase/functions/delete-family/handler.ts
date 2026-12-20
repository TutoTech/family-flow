// Logique de delete-family, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir tester chaque
// refus, l'ordre des effets (PIN, journal, Storage, Auth, foyer) et les reprises sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

/** Codes d'erreur stables que le front traduit (voir src/lib/deleteFamilyError.ts). */
export type DeleteFamilyErrorCode =
  | "unauthorized"
  | "method_not_allowed"
  | "invalid_payload"
  | "parent_only"
  | "not_in_family"
  | "invalid_pin"
  | "pin_rate_limited"
  | "deletion_in_progress"
  | "deletion_busy"
  | "cleanup_in_progress"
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
  /** Null pour un dossier virtuel, renseigné pour un fichier (convention de l'API Storage). */
  id?: string | null;
}

interface RpcError {
  code?: string;
  message?: string;
}

type Ligne = Record<string, unknown>;

export interface AdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): {
        maybeSingle(): PromiseLike<{ data: Ligne | null; error?: unknown }>;
      };
    };
    update(values: Ligne): { eq(column: string, value: string): PromiseLike<{ error: unknown }> };
    delete(): { eq(column: string, value: string): PromiseLike<{ error: unknown }> };
  };
  rpc(fn: "verify_parent_pin_attempt" | "begin_family_deletion", args: Ligne): PromiseLike<{ data: unknown; error: RpcError | null }>;
  storage: {
    from(bucket: string): {
      list(path: string, options: { limit: number; offset: number }): PromiseLike<{ data: StorageObject[] | null; error: unknown }>;
      remove(paths: string[]): PromiseLike<{ error: unknown }>;
    };
  };
  auth: {
    admin: {
      deleteUser(userId: string): PromiseLike<{ error: { status?: number; code?: string } | null }>;
    };
  };
}

export interface DeleteFamilyClients {
  userClient: UserClientLike;
  adminClient: AdminClientLike;
}

type Phase = "prepared" | "storage_clean" | "members_deleted" | "family_deleted";

interface Job {
  initiated_by: string;
  family_id: string;
  member_ids: string[];
  phase: Phase;
  storage_roots: string[];
  storage_root_index: number;
  storage_stack: string[];
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHASES: readonly string[] = ["prepared", "storage_clean", "members_deleted", "family_deleted"];
/** Taille de page de list et de lot de remove. */
export const PAGE_SIZE = 100;
/** Budget d'appels Storage (list + remove) par invocation : au-delà, 202 et reprise par le même parent. */
export const MAX_STORAGE_CALLS = 20;
/** Profondeur maximale d'arborescence : task-evidence/<foyer>/<tâche>/<fichier> n'en demande que 3. */
const MAX_DEPTH = 8;

function json(body: Record<string, unknown>, status: number, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extraHeaders },
  });
}

function erreur(message: string, code: DeleteFamilyErrorCode, status: number, extraHeaders?: Record<string, string>): Response {
  return json({ error: message, code }, status, extraHeaders);
}

/** SHA-256 hexadécimal, même format que profiles.pin_code_hash (voir SetPinDialog). */
async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Le corps ne porte que le PIN : jamais de family_id ni de liste de membres, le foyer vient du JWT. */
async function lireCorps(req: Request): Promise<{ pin: unknown } | null> {
  try {
    const corps: unknown = await req.json();
    if (typeof corps !== "object" || corps === null || Array.isArray(corps)) return null;
    const { pin } = corps as Record<string, unknown>;
    if (pin !== undefined && typeof pin !== "string") return null;
    return { pin };
  } catch {
    return null;
  }
}

function lireJob(ligne: Ligne | null): Job | null {
  if (!ligne) return null;
  const textes = (valeur: unknown): valeur is string[] => Array.isArray(valeur) && valeur.every((v) => typeof v === "string");
  const { initiated_by, family_id, member_ids, phase, storage_roots, storage_root_index, storage_stack } = ligne;
  if (
    typeof initiated_by !== "string" || typeof family_id !== "string" || !textes(member_ids) ||
    typeof phase !== "string" || !PHASES.includes(phase) || !textes(storage_roots) ||
    typeof storage_root_index !== "number" || !Number.isInteger(storage_root_index) || !textes(storage_stack)
  ) {
    return null;
  }
  return { initiated_by, family_id, member_ids, phase: phase as Phase, storage_roots, storage_root_index, storage_stack };
}

/** Seules les racines calculées pour ce foyer sont acceptées : dossier du foyer et avatar de chaque membre du job. */
function racinesValides(job: Job): boolean {
  if (!UUID_RE.test(job.family_id) || !job.member_ids.every((id) => UUID_RE.test(id))) return false;
  const attendues = new Set([`task-evidence/${job.family_id}`, ...job.member_ids.map((id) => `avatars/${id}`)]);
  return job.storage_roots.length === attendues.size && job.storage_roots.every((racine) => attendues.has(racine)) &&
    new Set(job.storage_roots).size === job.storage_roots.length &&
    job.storage_root_index >= 0 && job.storage_root_index <= job.storage_roots.length;
}

function nomValide(nom: unknown): nom is string {
  return typeof nom === "string" && nom !== "" && nom !== "." && nom !== ".." && !nom.includes("/") && !nom.includes("\\");
}

/** Un chemin du curseur doit être la racine courante ou l'un de ses descendants directs, sans segment `..`. */
function sousRacine(chemin: string, racine: string): boolean {
  if (chemin !== racine && !chemin.startsWith(`${racine}/`)) return false;
  const segments = chemin.split("/");
  return segments.length <= MAX_DEPTH && segments.every((s) => s !== "" && s !== "." && s !== "..");
}

type ResultatStorage = "done" | "in_progress" | "failed" | "persist_failed";

/**
 * Vide les racines Storage du job, au plus MAX_STORAGE_CALLS appels par invocation. Le curseur (index de racine et
 * pile de préfixes) est enregistré après chaque opération : une reprise relance depuis lui, relist à offset 0 car
 * les fichiers de la page sont retirés avant de relister. Aucun compte Auth n'est supprimé tant que ce n'est pas fini.
 */
async function nettoyerStorage(adminClient: AdminClientLike, job: Job): Promise<ResultatStorage> {
  let index = job.storage_root_index;
  let pile = [...job.storage_stack];
  let appels = 0;
  const enregistrer = async () => {
    const { error } = await adminClient.from("family_deletion_jobs")
      .update({ storage_root_index: index, storage_stack: pile }).eq("initiated_by", job.initiated_by);
    if (error) console.error("Failed to save storage cursor:", error);
    return !error;
  };

  while (index < job.storage_roots.length) {
    const racine = job.storage_roots[index];
    if (pile.length === 0) pile = [racine];
    const sommet = pile[pile.length - 1];
    if (!sousRacine(sommet, racine) || !pile.every((chemin) => sousRacine(chemin, racine))) {
      console.error("Invalid storage cursor");
      return "failed";
    }
    if (appels >= MAX_STORAGE_CALLS) return "in_progress";

    const barre = sommet.indexOf("/");
    const bucket = adminClient.storage.from(sommet.slice(0, barre));
    const chemin = sommet.slice(barre + 1);
    appels++;
    const { data: page, error: listError } = await bucket.list(chemin, { limit: PAGE_SIZE, offset: 0 });
    if (listError || !page) {
      console.error("Failed to list storage objects:", listError);
      return "failed";
    }
    if (!page.every((objet) => nomValide(objet.name))) {
      console.error("Unexpected storage object name");
      return "failed";
    }

    if (page.length === 0) {
      // Préfixe vide : on le dépile ; une racine vidée fait passer à la suivante.
      pile.pop();
      if (pile.length === 0) index++;
      if (!(await enregistrer())) return "persist_failed";
      continue;
    }

    const fichiers = page.filter((objet) => objet.id !== null && objet.id !== undefined);
    if (fichiers.length > 0) {
      if (appels >= MAX_STORAGE_CALLS) return "in_progress";
      appels++;
      const { error: removeError } = await bucket.remove(fichiers.map((objet) => `${chemin}/${objet.name}`));
      if (removeError) {
        console.error("Failed to remove storage objects:", removeError);
        return "failed";
      }
      if (!(await enregistrer())) return "persist_failed";
      continue; // On relist à offset 0 : la page suivante a pris la place des fichiers retirés.
    }

    // Seulement des dossiers : on descend dans le premier, puis on reprend le parent une fois celui-ci vidé.
    pile.push(`${sommet}/${page[0].name}`);
    if (!(await enregistrer())) return "persist_failed";
  }
  return "done";
}

/**
 * Supprime le foyer du parent authentifié, ses membres, leurs données et leurs fichiers Storage.
 *
 * Ordre : PIN (si configuré), puis begin_family_deletion (job + marqueur atomiques), puis Storage, puis comptes Auth
 * des autres membres, puis la ligne `families` (cascades SQL), et enfin le compte du demandeur, dont la clé étrangère
 * efface le job. Le demandeur reste donc capable de reprendre à chaque étape après une panne : il n'est supprimé que
 * lorsque plus rien ne dépend de lui. Chaque phase atteinte est enregistrée dans le journal, les reprises sont
 * idempotentes. Le foyer cible vient toujours du JWT, jamais du corps de la requête.
 */
export async function handleDeleteFamily(
  req: Request,
  createClients: (authHeader: string) => DeleteFamilyClients,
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

    const { userClient, adminClient } = createClients(authHeader);

    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) {
      return erreur("Unauthorized", "unauthorized", 401);
    }

    const { data: callerRole } = await adminClient.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (callerRole?.role !== "parent") {
      return erreur("Only parents can delete a family", "parent_only", 403);
    }

    // Une reprise retrouve son job par l'identité du JWT, même si la suppression SQL a déjà détaché le profil.
    const { data: ligneJob, error: jobError } = await adminClient
      .from("family_deletion_jobs").select("*").eq("initiated_by", user.id).maybeSingle();
    if (jobError) {
      console.error("Failed to read deletion job:", jobError);
      return erreur("Internal server error", "internal_error", 500);
    }
    let job = lireJob(ligneJob);
    if (ligneJob && !job) {
      console.error("Unreadable deletion job");
      return erreur("Internal server error", "internal_error", 500);
    }

    // Le hash du PIN reste côté serveur : il n'est jamais renvoyé au navigateur.
    const { data: callerProfile } = await adminClient
      .from("profiles").select("family_id, pin_code_hash").eq("user_id", user.id).maybeSingle();
    if (!job && !callerProfile?.family_id) {
      return erreur("Not in a family", "not_in_family", 403);
    }

    if (callerProfile?.pin_code_hash) {
      // Une absence de PIN ou une saisie invalide consomme une tentative (hash vide, jamais égal).
      const { pin } = corps;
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

    if (!job) {
      const { data: cree, error: beginError } = await adminClient.rpc("begin_family_deletion", { _user_id: user.id });
      if (beginError) {
        const raison = `${beginError.code ?? ""} ${beginError.message ?? ""}`;
        // lock_timeout : un envoi Storage admis retient encore le foyer ; rien n'a été créé, on peut réessayer.
        if (beginError.code === "55P03" || raison.includes("lock timeout")) {
          return erreur("Family is busy, retry shortly", "deletion_busy", 503);
        }
        if (raison.includes("deletion_in_progress")) return erreur("Deletion already started", "deletion_in_progress", 409);
        if (raison.includes("parent_only")) return erreur("Only parents can delete a family", "parent_only", 403);
        if (raison.includes("not_in_family")) return erreur("Not in a family", "not_in_family", 403);
        console.error("Failed to begin family deletion:", beginError);
        return erreur("Internal server error", "internal_error", 500);
      }
      job = lireJob((Array.isArray(cree) ? cree[0] : cree) as Ligne | null);
      if (!job) {
        console.error("begin_family_deletion returned an unreadable job");
        return erreur("Internal server error", "internal_error", 500);
      }
    }

    if (!racinesValides(job)) {
      console.error("Deletion job with unexpected storage roots");
      return erreur("Internal server error", "internal_error", 500);
    }
    const enregistrerPhase = async (phase: Phase): Promise<boolean> => {
      const { error } = await adminClient.from("family_deletion_jobs").update({ phase }).eq("initiated_by", user.id);
      if (error) console.error("Failed to save deletion phase:", error);
      return !error;
    };

    if (job.phase === "prepared") {
      const resultat = await nettoyerStorage(adminClient, job);
      if (resultat === "in_progress") return json({ code: "cleanup_in_progress" }, 202);
      if (resultat === "failed") return erreur("Storage cleanup failed", "storage_cleanup_failed", 500);
      if (resultat === "persist_failed" || !(await enregistrerPhase("storage_clean"))) {
        return erreur("Internal server error", "internal_error", 500);
      }
      job.phase = "storage_clean";
    }

    if (job.phase === "storage_clean") {
      for (const memberId of job.member_ids) {
        if (memberId === user.id) continue;
        const { error: deleteError } = await adminClient.auth.admin.deleteUser(memberId);
        // Un compte déjà supprimé par une tentative précédente n'est pas une erreur.
        if (deleteError && deleteError.status !== 404 && deleteError.code !== "user_not_found") {
          console.error("Failed to delete a member auth user:", deleteError);
          return erreur("Failed to delete family", "delete_failed", 500);
        }
      }
      if (!(await enregistrerPhase("members_deleted"))) return erreur("Internal server error", "internal_error", 500);
      job.phase = "members_deleted";
    }

    if (job.phase === "members_deleted") {
      // Idempotent : supprimer une ligne déjà absente n'est pas une erreur. Les cascades SQL font le reste.
      const { error: familyError } = await adminClient.from("families").delete().eq("id", job.family_id);
      if (familyError) {
        console.error("Failed to delete family row:", familyError);
        return erreur("Failed to delete family", "delete_failed", 500);
      }
      if (!(await enregistrerPhase("family_deleted"))) return erreur("Internal server error", "internal_error", 500);
      job.phase = "family_deleted";
    }

    // Dernière opération : la clé étrangère du journal vers auth.users efface le job dans cette transaction.
    const { error: lastError } = await adminClient.auth.admin.deleteUser(user.id);
    if (lastError && lastError.status !== 404 && lastError.code !== "user_not_found") {
      console.error("Failed to delete requesting auth user:", lastError);
      return erreur("Failed to delete family", "delete_failed", 500);
    }
    return json({ success: true }, 200);
  } catch (err) {
    console.error("delete-family error:", err);
    return erreur("Internal server error", "internal_error", 500);
  }
}
