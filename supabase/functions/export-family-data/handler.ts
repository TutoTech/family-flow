// Logique de export-family-data, sans dépendance réseau : les clients Supabase sont injectés pour pouvoir tester
// chaque refus, l'isolation par foyer, la pagination et la double garde « suppression en cours » sous `deno test`.

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Expose-Headers": "Content-Disposition",
};

/** Codes d'erreur stables que le front traduit (voir src/lib/exportFamilyError.ts). */
export type ExportFamilyErrorCode =
  | "unauthorized"
  | "method_not_allowed"
  | "parent_only"
  | "not_in_family"
  | "deletion_in_progress"
  | "export_failed";

type Ligne = Record<string, unknown>;
type Resultat<T> = PromiseLike<{ data: T; error?: unknown }>;

export interface UserClientLike {
  auth: {
    getUser(): PromiseLike<{ data: { user: { id: string } | null }; error: unknown }>;
  };
}

interface FiltreLike {
  maybeSingle(): Resultat<Ligne | null>;
  order(column: string, options: { ascending: boolean }): {
    range(from: number, to: number): Resultat<Ligne[] | null>;
  };
}

export interface AdminClientLike {
  from(table: string): {
    select(columns: string): {
      eq(column: string, value: string): FiltreLike;
      in(column: string, values: string[]): FiltreLike;
    };
  };
}

export interface ExportFamilyClients {
  userClient: UserClientLike;
  adminClient: AdminClientLike;
}

export interface ExportFamilyOptions {
  now?: () => Date;
  pageSize?: number;
  maxPages?: number;
}

/** Taille d'une page PostgREST : sous la limite par défaut de 1 000 lignes, sans quoi l'export serait tronqué sans erreur. */
export const PAGE_SIZE = 1000;
/** Plafond de pages par table : au-delà, l'export échoue plutôt que de renvoyer un fichier incomplet. */
export const MAX_PAGES = 50;

const FAMILY_COLUMNS = "id, name, invite_code, plan, stripe_payment_id, created_at, updated_at, deletion_started_at";
// Liste explicite : un `*` ferait fuir pin_code_hash dès qu'une colonne sensible serait ajoutée.
const PROFILE_COLUMNS = "id, user_id, family_id, name, avatar_url, is_active, locale, created_at, updated_at";
const ROLE_COLUMNS = "id, user_id, role";

class ExportError extends Error {}

function json(body: Record<string, unknown>, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

function erreur(message: string, code: ExportFamilyErrorCode, status: number): Response {
  return json({ error: message, code }, status);
}

const exportEchoue = () => erreur("Failed to export family data", "export_failed", 500);
const suppressionEnCours = () => erreur("Family deletion in progress", "deletion_in_progress", 409);

const marqueurPresent = (valeur: unknown) => valeur !== null && valeur !== undefined;

async function lirePages(
  lire: (from: number, to: number) => Resultat<Ligne[] | null>,
  pageSize: number,
  maxPages: number,
): Promise<Ligne[]> {
  const lignes: Ligne[] = [];
  for (let page = 0; page < maxPages; page++) {
    const { data, error } = await lire(page * pageSize, page * pageSize + pageSize - 1);
    if (error || data === null) throw new ExportError("lecture impossible");
    lignes.push(...data);
    if (data.length < pageSize) return lignes;
  }
  throw new ExportError("plafond de pages atteint");
}

function parEgalite(admin: AdminClientLike, table: string, colonnes: string, colonne: string, valeur: string, pageSize: number, maxPages: number) {
  return lirePages((de, a) => admin.from(table).select(colonnes).eq(colonne, valeur).order("id", { ascending: true }).range(de, a), pageSize, maxPages);
}

async function parListe(admin: AdminClientLike, table: string, colonnes: string, colonne: string, valeurs: string[], pageSize: number, maxPages: number) {
  // Une liste vide ne doit jamais atteindre PostgREST : `in.()` est une erreur de syntaxe.
  if (valeurs.length === 0) return [];
  return await lirePages((de, a) => admin.from(table).select(colonnes).in(colonne, valeurs).order("id", { ascending: true }).range(de, a), pageSize, maxPages);
}

function identifiants(lignes: Ligne[], cle: string): string[] {
  const ids = lignes.map((l) => l[cle]).filter((v): v is string => typeof v === "string" && v !== "");
  return [...new Set(ids)];
}

export async function handleExportFamilyData(
  req: Request,
  createClients: (authHeader: string) => ExportFamilyClients,
  options: ExportFamilyOptions = {},
): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: { ...corsHeaders, "Cache-Control": "no-store" } });
  if (req.method !== "GET") return erreur("Method not allowed", "method_not_allowed", 405);

  const { now = () => new Date(), pageSize = PAGE_SIZE, maxPages = MAX_PAGES } = options;

  const authHeader = req.headers.get("Authorization");
  if (!authHeader) return erreur("Missing authorization", "unauthorized", 401);

  try {
    const { userClient, adminClient } = createClients(authHeader);
    const { data: { user }, error: userError } = await userClient.auth.getUser();
    if (userError || !user) return erreur("Unauthorized", "unauthorized", 401);

    const { data: role, error: roleError } = await adminClient.from("user_roles").select("role").eq("user_id", user.id).maybeSingle();
    if (roleError) return exportEchoue();
    if (role?.role !== "parent") return erreur("Only parents can export family data", "parent_only", 403);

    const { data: profil, error: profilError } = await adminClient.from("profiles").select("family_id").eq("user_id", user.id).maybeSingle();
    if (profilError) return exportEchoue();
    // Seul le foyer du JWT fait foi : tout paramètre d'URL ou corps est ignoré.
    const familyId = profil?.family_id;
    if (typeof familyId !== "string" || familyId === "") return erreur("Not in a family", "not_in_family", 403);

    const { data: famille, error: familleError } = await adminClient.from("families").select(FAMILY_COLUMNS).eq("id", familyId).maybeSingle();
    if (familleError) return exportEchoue();
    if (!famille) return erreur("Not in a family", "not_in_family", 403);
    if (marqueurPresent(famille.deletion_started_at)) return suppressionEnCours();
    // Colonne interne du mécanisme de suppression : elle ne quitte jamais la fonction.
    const { deletion_started_at: _interne, ...familleExportee } = famille;

    const lire = (table: string, colonnes = "*") => parEgalite(adminClient, table, colonnes, "family_id", familyId, pageSize, maxPages);
    const profilsBruts = await lire("profiles", PROFILE_COLUMNS);
    const profils = profilsBruts.map((ligne) => {
      const { pin_code_hash: _pin, ...sansPin } = ligne;
      return sansPin;
    });
    const membres = identifiants(profils, "user_id");
    const familleSettings = await lire("family_settings");
    const roles = await parListe(adminClient, "user_roles", ROLE_COLUMNS, "user_id", membres, pageSize, maxPages);
    const taskTemplates = await lire("task_templates");
    const taskInstances = await lire("task_instances");
    const rewards = await lire("rewards");
    const rewardRedemptions = await parListe(adminClient, "reward_redemptions", "*", "reward_id", identifiants(rewards, "id"), pageSize, maxPages);
    const houseRules = await lire("house_rules");
    const penaltiesLog = await lire("penalties_log");
    const manualAdjustments = await lire("manual_adjustments");
    const childStats = await parListe(adminClient, "child_stats", "*", "child_id", membres, pageSize, maxPages);
    const childBadges = await parListe(adminClient, "child_badges", "*", "child_id", membres, pageSize, maxPages);
    const savingsGoals = await lire("savings_goals");
    const notifications = await parListe(adminClient, "notifications", "*", "user_id", membres, pageSize, maxPages);

    // delete-family peut avoir démarré pendant les lectures : un export partiel ne doit jamais partir en 200.
    const { data: finale, error: finaleError } = await adminClient.from("families").select("id, deletion_started_at").eq("id", familyId).maybeSingle();
    if (finaleError) return exportEchoue();
    if (!finale || marqueurPresent(finale.deletion_started_at)) return suppressionEnCours();

    const exportedAt = now().toISOString();
    const payload = {
      export_version: 1,
      exported_at: exportedAt,
      family_id: familyId,
      data: {
        families: [familleExportee],
        family_settings: familleSettings,
        profiles: profils,
        user_roles: roles,
        task_templates: taskTemplates,
        task_instances: taskInstances,
        rewards,
        reward_redemptions: rewardRedemptions,
        house_rules: houseRules,
        penalties_log: penaltiesLog,
        manual_adjustments: manualAdjustments,
        child_stats: childStats,
        child_badges: childBadges,
        savings_goals: savingsGoals,
        notifications,
      },
    };
    return new Response(JSON.stringify(payload, null, 2), {
      status: 200,
      headers: {
        ...corsHeaders,
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="stop-repeat-export-${exportedAt.slice(0, 10)}.json"`,
        "Cache-Control": "no-store",
      },
    });
  } catch {
    return exportEchoue();
  }
}
