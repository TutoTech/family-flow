import {
  handleExportFamilyData,
  MAX_PAGES,
  PAGE_SIZE,
  type AdminClientLike,
  type ExportFamilyClients,
  type ExportFamilyOptions,
} from "./handler.ts";

const FOYER_A = "a0000000-0000-4000-8000-00000000000a";
const FOYER_B = "b0000000-0000-4000-8000-00000000000b";
const PA = "00000000-0000-4000-8000-0000000000a1"; // parent de A
const CA = "00000000-0000-4000-8000-0000000000c1"; // enfant de A
const PB = "00000000-0000-4000-8000-0000000000b1"; // parent de B
const CB = "00000000-0000-4000-8000-0000000000d1"; // enfant de B
const PIN_HASH = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4";

const TABLES_EXPORTEES = [
  "families", "family_settings", "profiles", "user_roles", "task_templates", "task_instances", "rewards",
  "reward_redemptions", "house_rules", "penalties_log", "manual_adjustments", "child_stats", "child_badges",
  "savings_goals", "notifications",
];

function assertEquals<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message ?? "valeur inattendue"} : attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`);
  }
}
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

type Ligne = Record<string, unknown>;

/**
 * Monde en mémoire : les doublures filtrent par colonne comme PostgREST, trient et paginent par `range`, et
 * journalisent chaque lecture pour vérifier ce qui a été (ou non) demandé à la base.
 */
class Monde {
  tables = new Map<string, Ligne[]>();
  user: { id: string } | null = { id: PA };
  journal: string[] = [];
  selects = new Map<string, string[]>();
  plages: string[] = [];
  creations = 0;
  tableEnPanne: string | null = null;
  /** Déclenché à la première lecture de la table : simule une suppression de foyer démarrée en cours d'export. */
  auPremierAcces = new Map<string, () => void>();

  constructor() {
    for (const t of [...TABLES_EXPORTEES, "activation_codes", "device_tokens", "pin_verification_attempts", "family_deletion_jobs"]) this.tables.set(t, []);
    this.peupler(FOYER_A, PA, CA, "A");
    this.peupler(FOYER_B, PB, CB, "B");
  }

  table(nom: string): Ligne[] {
    return this.tables.get(nom)!;
  }

  private peupler(foyer: string, parent: string, enfant: string, tag: string) {
    const ajouter = (table: string, ligne: Ligne) => this.table(table).push(ligne);
    ajouter("families", { id: foyer, name: `Foyer ${tag}`, invite_code: `CODE-${tag}`, plan: "free", stripe_payment_id: null, created_at: "2026-01-01", updated_at: "2026-01-02", deletion_started_at: null });
    ajouter("family_settings", { id: `fs-${tag}`, family_id: foyer, currency: "EUR" });
    ajouter("profiles", { id: `pr-${tag}-p`, user_id: parent, family_id: foyer, name: `Parent ${tag}`, locale: "fr", avatar_url: null, is_active: true, created_at: "2026-01-01", updated_at: "2026-01-01", pin_code_hash: PIN_HASH });
    ajouter("profiles", { id: `pr-${tag}-c`, user_id: enfant, family_id: foyer, name: `Enfant ${tag}`, locale: "en", avatar_url: null, is_active: true, created_at: "2026-01-01", updated_at: "2026-01-01", pin_code_hash: null });
    ajouter("user_roles", { id: `ur-${tag}-p`, user_id: parent, role: "parent" });
    ajouter("user_roles", { id: `ur-${tag}-c`, user_id: enfant, role: "child" });
    ajouter("task_templates", { id: `tt-${tag}`, family_id: foyer, title: `Modèle ${tag}` });
    ajouter("task_instances", { id: `ti-${tag}`, family_id: foyer, title: `Tâche ${tag}` });
    ajouter("rewards", { id: `rw-${tag}`, family_id: foyer, name: `Récompense ${tag}` });
    ajouter("reward_redemptions", { id: `rd-${tag}`, reward_id: `rw-${tag}`, child_id: enfant });
    ajouter("house_rules", { id: `hr-${tag}`, family_id: foyer, text: `Règle ${tag}` });
    ajouter("penalties_log", { id: `pl-${tag}`, family_id: foyer, child_id: enfant });
    ajouter("manual_adjustments", { id: `ma-${tag}`, family_id: foyer, child_id: enfant });
    ajouter("child_stats", { id: `cs-${tag}`, child_id: enfant, points: 10 });
    ajouter("child_badges", { id: `cb-${tag}`, child_id: enfant, badge: "premier" });
    ajouter("savings_goals", { id: `sg-${tag}`, family_id: foyer, child_id: enfant });
    ajouter("notifications", { id: `nt-${tag}-p`, user_id: parent, message: `Pour le parent ${tag}` });
    ajouter("notifications", { id: `nt-${tag}-c`, user_id: enfant, message: `Pour l'enfant ${tag}` });
    ajouter("activation_codes", { id: `ac-${tag}`, family_id: foyer, code: "SECRET" });
    ajouter("device_tokens", { id: `dt-${tag}`, user_id: parent, token: "SECRET" });
    ajouter("pin_verification_attempts", { id: `pv-${tag}`, user_id: parent });
    ajouter("family_deletion_jobs", { id: `fj-${tag}`, family_id: foyer });
  }

  familleA(): Ligne {
    return this.table("families").find((f) => f.id === FOYER_A)!;
  }

  lectures(table: string): string[] {
    return this.journal.filter((e) => e.startsWith(`${table}:`));
  }

  clients = (): ExportFamilyClients => {
    const requete = (table: string, colonnes: string, filtre: (l: Ligne) => boolean, operation: string): ReturnType<ReturnType<ReturnType<AdminClientLike["from"]>["select"]>["eq"]> => {
      const lignes = () => {
        this.journal.push(`${table}:${operation}`);
        this.selects.set(table, [...(this.selects.get(table) ?? []), colonnes]);
        const hook = this.auPremierAcces.get(table);
        if (hook) {
          this.auPremierAcces.delete(table);
          hook();
        }
        return this.table(table).filter(filtre);
      };
      return {
        maybeSingle: () => {
          if (this.tableEnPanne === table) return Promise.resolve({ data: null, error: { message: "panne" } });
          return Promise.resolve({ data: structuredClone(lignes()[0] ?? null), error: null });
        },
        order: (colonne: string, options: { ascending: boolean }) => ({
          range: (de: number, a: number) => {
            this.plages.push(`${table}:${de}-${a}`);
            if (this.tableEnPanne === table) return Promise.resolve({ data: null, error: { message: "panne" } });
            const triees = [...lignes()].sort((x, y) => String(x[colonne]).localeCompare(String(y[colonne])) * (options.ascending ? 1 : -1));
            return Promise.resolve({ data: structuredClone(triees.slice(de, a + 1)), error: null });
          },
        }),
      };
    };
    const adminClient: AdminClientLike = {
      from: (table: string) => ({
        select: (colonnes: string) => ({
          eq: (colonne: string, valeur: string) => requete(table, colonnes, (l) => l[colonne] === valeur, `eq.${colonne}`),
          in: (colonne: string, valeurs: string[]) => {
            if (valeurs.length === 0) throw new Error(`requête in() vide sur ${table}`);
            return requete(table, colonnes, (l) => valeurs.includes(l[colonne] as string), `in.${colonne}`);
          },
        }),
      }),
    };
    return {
      userClient: {
        auth: {
          getUser: () => {
            this.journal.push("auth.getUser");
            return Promise.resolve({ data: { user: this.user }, error: this.user ? null : { message: "jwt" } });
          },
        },
      },
      adminClient,
    };
  };
}

function requete(init: { methode?: string; auth?: boolean; url?: string } = {}): Request {
  return new Request(init.url ?? "http://localhost/export-family-data", {
    method: init.methode ?? "GET",
    headers: init.auth === false ? {} : { Authorization: "Bearer jeton-fictif" },
  });
}

async function appeler(monde: Monde, req: Request = requete(), options: ExportFamilyOptions = {}) {
  const res = await handleExportFamilyData(req, () => {
    monde.creations++;
    return monde.clients();
  }, options);
  const texte = await res.text();
  let corps: Record<string, unknown> = {};
  try { corps = JSON.parse(texte); } catch { /* corps non JSON (préflight) */ }
  return { status: res.status, corps, headers: res.headers, texte };
}

const HORLOGE = { now: () => new Date("2026-12-20T05:00:00.000Z") };

function aucuneLectureFamiliale(monde: Monde) {
  const lues = TABLES_EXPORTEES.filter((t) => t !== "families" && t !== "user_roles" && t !== "profiles").flatMap((t) => monde.lectures(t));
  assertEquals(lues, [], "aucune table de données du foyer n'a été lue");
}

function aucunExport(corps: Record<string, unknown>) {
  assert(!("data" in corps) && !("export_version" in corps), "aucun corps d'export");
}

Deno.test("options_cors", async () => {
  const monde = new Monde();
  const res = await handleExportFamilyData(requete({ methode: "OPTIONS" }), () => {
    throw new Error("OPTIONS ne doit rien créer");
  });
  assertEquals(res.status, 200);
  assert((res.headers.get("Access-Control-Allow-Methods") ?? "").includes("GET, OPTIONS"), "méthodes autorisées");
  assert((res.headers.get("Access-Control-Expose-Headers") ?? "").includes("Content-Disposition"), "Content-Disposition exposé");
  assertEquals(res.headers.get("Cache-Control"), "no-store");
  assertEquals(monde.journal, []);
});

Deno.test("methode_non_autorisee_405", async () => {
  for (const methode of ["POST", "DELETE", "PUT"]) {
    const monde = new Monde();
    const { status, corps, headers } = await appeler(monde, new Request("http://localhost/export-family-data", { method: methode, headers: { Authorization: "Bearer jeton-fictif" }, body: methode === "DELETE" ? undefined : "{}" }));
    assertEquals(status, 405, methode);
    assertEquals(corps.code, "method_not_allowed");
    assertEquals(headers.get("Cache-Control"), "no-store");
    assertEquals(monde.journal, []);
    assertEquals(monde.creations, 0);
  }
});

Deno.test("refus_non_authentifie_401", async () => {
  const sansEntete = new Monde();
  let r = await appeler(sansEntete, requete({ auth: false }));
  assertEquals(r.status, 401);
  assertEquals(r.corps.code, "unauthorized");
  assertEquals(r.headers.get("Cache-Control"), "no-store");
  assertEquals(sansEntete.creations, 0, "aucun client créé sans Authorization");

  const jetonInvalide = new Monde();
  jetonInvalide.user = null;
  r = await appeler(jetonInvalide);
  assertEquals(r.status, 401);
  assertEquals(r.corps.code, "unauthorized");
  assertEquals(r.headers.get("Cache-Control"), "no-store");
  assertEquals(jetonInvalide.journal, ["auth.getUser"], "seule la lecture du JWT a eu lieu");
});

Deno.test("refus_enfant_403", async () => {
  const monde = new Monde();
  monde.user = { id: CA };
  const { status, corps, headers } = await appeler(monde);
  assertEquals(status, 403);
  assertEquals(corps.code, "parent_only");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucuneLectureFamiliale(monde);
  assertEquals(monde.lectures("profiles"), [], "le foyer n'est même pas résolu");
});

Deno.test("refus_parent_sans_foyer_403", async () => {
  const monde = new Monde();
  monde.table("profiles").find((p) => p.user_id === PA)!.family_id = null;
  const { status, corps, headers } = await appeler(monde);
  assertEquals(status, 403);
  assertEquals(corps.code, "not_in_family");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucuneLectureFamiliale(monde);
});

Deno.test("export_nominal_foyer_a", async () => {
  const monde = new Monde();
  const { status, corps, headers } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 200);
  assertEquals(headers.get("Content-Type"), "application/json; charset=utf-8");
  assertEquals(headers.get("Content-Disposition"), 'attachment; filename="stop-repeat-export-2026-12-20.json"');
  assertEquals(headers.get("Cache-Control"), "no-store");
  assertEquals(corps.export_version, 1);
  assertEquals(corps.exported_at, "2026-12-20T05:00:00.000Z");
  assertEquals(corps.family_id, FOYER_A);
  const data = corps.data as Record<string, Ligne[]>;
  assertEquals(Object.keys(data), TABLES_EXPORTEES, "exactement les 15 tables");
  for (const table of TABLES_EXPORTEES) assert(data[table].length >= 1, `${table} est renseignée`);
  assertEquals(data.profiles.map((p) => p.user_id).sort(), [PA, CA].sort());
  assertEquals(data.profiles.map((p) => p.locale).sort(), ["en", "fr"], "CA-30 : la langue de chaque membre est exportée");
  // La doublure renvoie toutes les colonnes : seul le select prouve que la base les fournira.
  const selectProfils = (monde.selects.get("profiles") ?? []).find((c) => c.includes("avatar_url")) ?? "";
  assert(selectProfils.split(", ").includes("locale"), "CA-30 : locale est demandée à la base");
  assert(!JSON.stringify(data.profiles).includes("pin_code_hash"), "CA-30 : le hash du PIN reste absent");
  assertEquals(data.notifications.map((n) => n.user_id).sort(), [PA, CA].sort(), "notifications des enfants incluses");
  assertEquals(data.reward_redemptions.map((r) => r.id), ["rd-A"]);
  assertEquals(data.user_roles.map((r) => r.role).sort(), ["child", "parent"]);
});

Deno.test("isolation_stricte_entre_foyers", async () => {
  const monde = new Monde();
  const { status, corps, texte } = await appeler(monde, requete({ url: `http://localhost/export-family-data?family_id=${FOYER_B}` }), HORLOGE);
  assertEquals(status, 200);
  assertEquals(corps.family_id, FOYER_A);
  const data = corps.data as Record<string, Ligne[]>;
  for (const table of TABLES_EXPORTEES) {
    for (const ligne of data[table]) assert(!String(ligne.id).endsWith("-B") && !String(ligne.id).endsWith("B"), `${table} ne contient aucune ligne du foyer B`);
  }
  for (const interdit of [FOYER_B, PB, CB, "rw-B", "rd-B", "nt-B", "Foyer B", "CODE-B"]) assert(!texte.includes(interdit), `fuite du foyer B : ${interdit}`);
});

Deno.test("exclusion_secrets_et_pin_code_hash", async () => {
  const monde = new Monde();
  const { status, corps, texte } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 200);
  assert(!texte.includes("pin_code_hash") && !texte.includes(PIN_HASH), "ni la clé ni la valeur du PIN");
  assert(!texte.includes("deletion_started_at"), "colonne interne absente de tout le JSON");
  assert(!texte.includes("SECRET"), "aucune table sensible");
  for (const interdite of ["activation_codes", "device_tokens", "pin_verification_attempts", "family_deletion_jobs", "task_evidence_photos", "quotes"]) {
    assert(!(interdite in (corps.data as Record<string, unknown>)), `${interdite} hors périmètre`);
    assertEquals(monde.lectures(interdite), [], `${interdite} n'est pas lue`);
  }
  for (const colonnes of monde.selects.get("profiles") ?? []) {
    assert(colonnes !== "*" && !colonnes.includes("pin_code_hash"), "le select de profiles n'inclut pas le hash");
  }
});

Deno.test("filtrage_defensif_pin_si_la_base_le_renvoie", async () => {
  // La doublure renvoie pin_code_hash malgré la sélection explicite : le handler doit le retirer.
  const monde = new Monde();
  const { texte } = await appeler(monde, requete(), HORLOGE);
  assert(monde.table("profiles").some((p) => p.pin_code_hash === PIN_HASH), "la base doublée contient bien un hash");
  assert(!texte.includes(PIN_HASH), "le hash n'apparaît pas");
});

Deno.test("pagination_multi_pages", async () => {
  const monde = new Monde();
  for (const n of [2, 3, 4, 5]) monde.table("task_instances").push({ id: `ti-A${n}`, family_id: FOYER_A });
  monde.table("task_instances").reverse();
  const { status, corps } = await appeler(monde, requete(), { ...HORLOGE, pageSize: 2 });
  assertEquals(status, 200);
  const ids = ((corps.data as Record<string, Ligne[]>).task_instances).map((t) => t.id);
  assertEquals(ids, ["ti-A", "ti-A2", "ti-A3", "ti-A4", "ti-A5"], "5 lignes triées par id");
  assertEquals(monde.plages.filter((p) => p.startsWith("task_instances:")), ["task_instances:0-1", "task_instances:2-3", "task_instances:4-5"]);
});

Deno.test("foyer_sans_recompenses", async () => {
  const monde = new Monde();
  monde.tables.set("rewards", monde.table("rewards").filter((r) => r.family_id !== FOYER_A));
  // La doublure lève si in() reçoit une liste vide.
  const { status, corps } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 200);
  const data = corps.data as Record<string, Ligne[]>;
  assertEquals(data.rewards, []);
  assertEquals(data.reward_redemptions, []);
  assertEquals(monde.lectures("reward_redemptions"), [], "aucune requête sur reward_redemptions");
});

Deno.test("erreur_extraction_500", async () => {
  const monde = new Monde();
  monde.tableEnPanne = "notifications";
  const { status, corps, headers, texte } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 500);
  assertEquals(corps.code, "export_failed");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucunExport(corps);
  assert(!texte.includes("Foyer A"), "aucune donnée partielle");
});

Deno.test("erreur_base_garde_initiale_500", async () => {
  for (const table of ["user_roles", "profiles", "families"]) {
    const monde = new Monde();
    monde.tableEnPanne = table;
    const { status, corps } = await appeler(monde, requete(), HORLOGE);
    assertEquals(status, 500, table);
    assertEquals(corps.code, "export_failed");
    aucunExport(corps);
  }
});

Deno.test("refus_suppression_en_cours_409", async () => {
  const monde = new Monde();
  monde.familleA().deletion_started_at = "2026-12-20T04:55:00.000Z";
  const { status, corps, headers } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 409);
  assertEquals(corps.code, "deletion_in_progress");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucunExport(corps);
  aucuneLectureFamiliale(monde);
  assertEquals(monde.lectures("profiles").filter((e) => e.startsWith("profiles:eq.family_id")), [], "profils du foyer non lus");
});

Deno.test("plafond_max_pages_500", async () => {
  const monde = new Monde();
  // Un seul profil : avec des pages d'une ligne, les tables précédentes tiennent dans le plafond.
  monde.tables.set("profiles", monde.table("profiles").filter((p) => p.id !== "pr-A-c"));
  for (const n of [2, 3]) monde.table("task_instances").push({ id: `ti-A${n}`, family_id: FOYER_A });
  const { status, corps, headers } = await appeler(monde, requete(), { ...HORLOGE, pageSize: 1, maxPages: 2 });
  assertEquals(status, 500);
  assertEquals(corps.code, "export_failed");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucunExport(corps);
  assertEquals(monde.plages.filter((p) => p.startsWith("task_instances:")).length, 2, "au plus maxPages lectures");
});

Deno.test("plafond_par_defaut", () => {
  assertEquals([PAGE_SIZE, MAX_PAGES], [1000, 50]);
});

Deno.test("refus_suppression_concurrente_pendant_export_409", async () => {
  const monde = new Monde();
  monde.auPremierAcces.set("notifications", () => {
    monde.familleA().deletion_started_at = "2026-12-20T05:01:00.000Z";
  });
  const { status, corps, headers, texte } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 409);
  assertEquals(corps.code, "deletion_in_progress");
  assertEquals(headers.get("Cache-Control"), "no-store");
  aucunExport(corps);
  assert(!texte.includes("Foyer A"), "aucune donnée partielle");
});

Deno.test("foyer_supprime_pendant_export_409", async () => {
  const monde = new Monde();
  monde.auPremierAcces.set("notifications", () => {
    monde.tables.set("families", monde.table("families").filter((f) => f.id !== FOYER_A));
  });
  const { status, corps } = await appeler(monde, requete(), HORLOGE);
  assertEquals(status, 409);
  assertEquals(corps.code, "deletion_in_progress");
  aucunExport(corps);
});
