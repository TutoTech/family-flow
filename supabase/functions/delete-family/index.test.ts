import { avecCors } from "../_shared/http.ts";
import { handleDeleteFamily, MAX_STORAGE_CALLS, PAGE_SIZE, type AdminClientLike, type DeleteFamilyClients } from "./handler.ts";

const FOYER_A = "a0000000-0000-4000-8000-00000000000a";
const FOYER_B = "b0000000-0000-4000-8000-00000000000b";
const PA1 = "00000000-0000-4000-8000-0000000000a1"; // parent initiateur de A
const PA2 = "00000000-0000-4000-8000-0000000000a2"; // second parent de A
const CA = "00000000-0000-4000-8000-0000000000c1"; // enfant de A
const PB = "00000000-0000-4000-8000-0000000000b1"; // parent de B
const CB = "00000000-0000-4000-8000-0000000000d1"; // enfant de B
const HASH_1234 = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4";

function assertEquals<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${message ?? "valeur inattendue"} : attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`);
  }
}
function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(message);
}

type Ligne = Record<string, unknown>;
interface JobRow {
  initiated_by: string;
  family_id: string;
  member_ids: string[];
  phase: string;
  storage_roots: string[];
  storage_root_index: number;
  storage_stack: string[];
}

/**
 * Monde en mémoire : comptes Auth, profils, rôles, foyers, journal de suppression et objets Storage. Les doublures
 * appliquent les mêmes règles que la base (begin_family_deletion, clé du journal vers auth.users, SET NULL du profil
 * à la suppression du foyer) pour que les tests vérifient l'état final et l'ordre, pas seulement des appels.
 */
class Monde {
  roles = new Map<string, string>();
  profils = new Map<string, { family_id: string | null; pin_code_hash: string | null }>();
  familles = new Map<string, { deletion_started_at: string | null }>();
  jobs = new Map<string, JobRow>();
  objets = new Set<string>();
  journal: string[] = [];
  retires: string[] = [];
  appelsStorage = 0;
  /** Échecs à injecter : clé d'opération → nombre de fois restant. */
  echecs = new Map<string, number>();
  verdictsPin: string[] = [];
  appelsPin = 0;
  /** Verrou FOR SHARE d'un envoi Storage admis : begin_family_deletion (FOR UPDATE) l'attend. */
  verrouEnvoi: Promise<void> | null = null;
  erreurBegin: { code?: string; message?: string } | null = null;
  user: { id: string } | null = { id: PA1 };
  creations = 0;

  constructor() {
    for (const [id, role, famille] of [[PA1, "parent", FOYER_A], [PA2, "parent", FOYER_A], [CA, "child", FOYER_A], [PB, "parent", FOYER_B], [CB, "child", FOYER_B]]) {
      this.roles.set(id, role);
      this.profils.set(id, { family_id: famille, pin_code_hash: null });
    }
    this.familles.set(FOYER_A, { deletion_started_at: null });
    this.familles.set(FOYER_B, { deletion_started_at: null });
    for (const o of [
      `task-evidence/${FOYER_A}/t1/p1.jpg`, `avatars/${PA1}/avatar`, `avatars/${CA}/avatar`,
      `task-evidence/${FOYER_B}/t1/p1.jpg`, `avatars/${PB}/avatar`, `avatars/${CB}/avatar`,
    ]) this.objets.add(o);
  }

  echoue(cle: string): boolean {
    const restant = this.echecs.get(cle) ?? 0;
    if (restant <= 0) return false;
    this.echecs.set(cle, restant - 1);
    return true;
  }

  membres(famille: string): string[] {
    return [...this.profils].filter(([, p]) => p.family_id === famille).map(([id]) => id).sort();
  }

  objetsDe(prefixe: string): string[] {
    return [...this.objets].filter((o) => o.includes(prefixe));
  }

  /** Tout ce qui appartient au foyer A (Storage, comptes, profils, ligne families). */
  resteDeA(): string[] {
    return [
      ...[...this.objets].filter((o) => o.includes(FOYER_A) || [PA1, PA2, CA].some((id) => o.includes(id))),
      ...[PA1, PA2, CA].filter((id) => this.roles.has(id) || this.profils.has(id)),
      ...(this.familles.has(FOYER_A) ? ["families:A"] : []),
    ];
  }

  foyerBIntact(): boolean {
    return [PB, CB].every((id) => this.profils.get(id)?.family_id === FOYER_B && this.roles.has(id)) &&
      this.familles.has(FOYER_B) && this.familles.get(FOYER_B)?.deletion_started_at === null &&
      this.objetsDe(FOYER_B).length === 1 && this.objetsDe(PB).length === 1 && this.objetsDe(CB).length === 1;
  }

  begin(userId: string): { data: unknown; error: { code?: string; message?: string } | null } {
    if (this.erreurBegin) return { data: null, error: this.erreurBegin };
    const profil = this.profils.get(userId);
    if (!profil?.family_id) return { data: null, error: { code: "P0001", message: "not_in_family" } };
    if (this.roles.get(userId) !== "parent") return { data: null, error: { code: "P0001", message: "parent_only" } };
    if ([...this.jobs.values()].some((j) => j.family_id === profil.family_id)) {
      return { data: null, error: { code: "P0001", message: "deletion_in_progress" } };
    }
    const membres = this.membres(profil.family_id);
    const job: JobRow = {
      initiated_by: userId,
      family_id: profil.family_id,
      member_ids: membres,
      phase: "prepared",
      storage_roots: [`task-evidence/${profil.family_id}`, ...membres.map((m) => `avatars/${m}`)],
      storage_root_index: 0,
      storage_stack: [],
    };
    this.jobs.set(userId, job);
    this.familles.get(profil.family_id)!.deletion_started_at = "2026-12-19T00:00:00Z";
    return { data: structuredClone(job), error: null };
  }

  supprimerCompte(id: string) {
    this.roles.delete(id);
    this.profils.delete(id);
    this.jobs.delete(id); // clé du journal vers auth.users : ON DELETE CASCADE
  }

  /** Enfants directs d'un préfixe Storage : dossiers (id nul) puis fichiers, triés par nom. */
  enfants(prefixe: string): { name: string; id: string | null }[] {
    const debut = `${prefixe}/`;
    const vus = new Map<string, { name: string; id: string | null }>();
    for (const objet of this.objets) {
      if (!objet.startsWith(debut)) continue;
      const reste = objet.slice(debut.length);
      const barre = reste.indexOf("/");
      if (barre === -1) vus.set(reste, { name: reste, id: `id-${reste}` });
      else vus.set(reste.slice(0, barre), { name: reste.slice(0, barre), id: null });
    }
    return [...vus.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  /** Propriété fléchée : `this` reste le monde dans toutes les doublures imbriquées. */
  clients = (): DeleteFamilyClients => {
    const adminClient: AdminClientLike = {
      from: (table: string) => {
        const lignes = (): Map<string, Ligne> => {
          if (table === "user_roles") return new Map([...this.roles].map(([id, role]) => [id, { user_id: id, role }]));
          if (table === "profiles") return new Map([...this.profils].map(([id, p]) => [id, { user_id: id, ...p }]));
          if (table === "family_deletion_jobs") return new Map([...this.jobs].map(([id, j]) => [id, structuredClone(j) as unknown as Ligne]));
          throw new Error(`lecture inattendue : ${table}`);
        };
        return {
          select: (_colonnes: string) => ({
            eq: (colonne: string, valeur: string) => ({
              maybeSingle: () => {
                this.journal.push(`select:${table}`);
                const ligne = [...lignes().values()].find((l) => l[colonne] === valeur) ?? null;
                return Promise.resolve({ data: ligne, error: null });
              },
            }),
          }),
          update: (valeurs: Ligne) => ({
            eq: (_colonne: string, valeur: string) => {
              if (table !== "family_deletion_jobs") throw new Error(`mutation interdite : ${table}.update`);
              this.journal.push(`job.update:${Object.keys(valeurs).join("+")}`);
              if (this.echoue("job.update")) return Promise.resolve({ error: { message: "update" } });
              const job = this.jobs.get(valeur);
              if (job) Object.assign(job, valeurs);
              return Promise.resolve({ error: null });
            },
          }),
          delete: () => ({
            eq: (_colonne: string, valeur: string) => {
              if (table !== "families") throw new Error(`mutation interdite : ${table}.delete`);
              this.journal.push(`families.delete:${valeur}`);
              if (this.echoue("families.delete")) return Promise.resolve({ error: { message: "delete" } });
              this.familles.delete(valeur);
              for (const profil of this.profils.values()) if (profil.family_id === valeur) profil.family_id = null; // ON DELETE SET NULL
              return Promise.resolve({ error: null });
            },
          }),
        };
      },
      rpc: async (fn, args) => {
        if (fn === "verify_parent_pin_attempt") {
          this.journal.push("rpc:verify_parent_pin_attempt");
          this.appelsPin++;
          // Comme la vraie RPC : « no_pin » quand aucun PIN n'est enregistré côté serveur (pin_code_hash simulé vide).
          const pinEnregistre = !!this.profils.get(String((args as { _user_id?: unknown })._user_id))?.pin_code_hash;
          return { data: this.verdictsPin.shift() ?? (pinEnregistre ? "ok" : "no_pin"), error: null };
        }
        this.journal.push("rpc:begin_family_deletion:attente");
        if (this.verrouEnvoi) await this.verrouEnvoi; // FOR UPDATE attend le FOR SHARE de l'envoi admis
        this.journal.push("rpc:begin_family_deletion");
        return this.begin(args._user_id as string);
      },
      storage: {
        from: (bucket: string) => ({
          list: (chemin: string, options: { limit: number; offset: number }) => {
            this.appelsStorage++;
            this.journal.push(`storage.list:${bucket}/${chemin}`);
            if (this.echoue("storage.list")) return Promise.resolve({ data: null, error: { message: "list" } });
            const page = this.enfants(`${bucket}/${chemin}`).slice(options.offset, options.offset + options.limit);
            return Promise.resolve({ data: page, error: null });
          },
          remove: (chemins: string[]) => {
            this.appelsStorage++;
            this.journal.push("storage.remove");
            if (this.echoue("storage.remove")) return Promise.resolve({ error: { message: "remove" } });
            for (const chemin of chemins) {
              this.retires.push(`${bucket}/${chemin}`);
              this.objets.delete(`${bucket}/${chemin}`);
            }
            return Promise.resolve({ error: null });
          },
        }),
      },
      auth: {
        admin: {
          deleteUser: (id: string) => {
            this.journal.push(`auth.deleteUser:${id}`);
            if (this.echoue(`auth.deleteUser:${id}`)) return Promise.resolve({ error: { status: 500 } });
            if (!this.roles.has(id) && !this.profils.has(id)) return Promise.resolve({ error: { status: 404, code: "user_not_found" } });
            this.supprimerCompte(id);
            return Promise.resolve({ error: null });
          },
        },
      },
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
  }
}

function requete(corps: unknown, init: { methode?: string; auth?: boolean; brut?: string } = {}): Request {
  const methode = init.methode ?? "POST";
  return new Request("http://localhost/delete-family", {
    method: methode,
    headers: init.auth === false ? {} : { Authorization: "Bearer jeton-fictif" },
    ...(methode === "POST" || methode === "DELETE" ? { body: init.brut ?? JSON.stringify(corps) } : {}),
  });
}

async function appeler(monde: Monde, req: Request = requete({})): Promise<{ status: number; corps: Record<string, unknown>; headers: Headers }> {
  const res = await handleDeleteFamily(req, () => {
    monde.creations++;
    return monde.clients();
  });
  const texte = await res.text();
  let corps: Record<string, unknown> = {};
  try { corps = JSON.parse(texte); } catch { /* corps non JSON (preflight) */ }
  return { status: res.status, corps, headers: res.headers };
}

/** Rappelle la fonction avec le même JWT tant qu'elle répond 202, comme le fait l'interface. */
async function jusquAuBout(monde: Monde, corps: unknown = {}): Promise<{ status: number; corps: Record<string, unknown> }> {
  for (let i = 0; i < 50; i++) {
    const reponse = await appeler(monde, requete(corps));
    if (reponse.status !== 202) return reponse;
  }
  throw new Error("trop d'invocations");
}

/** Le refus a eu lieu avant toute opération destructive, de création de job comprise. */
function aucunEffet(monde: Monde) {
  const destructif = monde.journal.filter((e) =>
    e.startsWith("rpc:begin") || e.startsWith("storage.") || e.startsWith("auth.deleteUser") || e.startsWith("families.") || e.startsWith("job.")
  );
  assertEquals(destructif, [], "aucune opération DB, Storage ou Auth destructive");
  assertEquals(monde.jobs.size, 0, "aucun job");
  assertEquals(monde.familles.get(FOYER_A)?.deletion_started_at, null, "aucun marqueur");
  assert(monde.foyerBIntact(), "le foyer B est intact");
}

Deno.test("suppression_nominale_200", async () => {
  const monde = new Monde();
  const { status, corps } = await appeler(monde);
  assertEquals(status, 200);
  assertEquals(corps, { success: true });
  assertEquals(monde.resteDeA(), [], "tous les membres, la ligne families et les fichiers de A sont supprimés");
  assertEquals(monde.jobs.size, 0, "le job disparaît avec son initiateur");
  assert(monde.foyerBIntact(), "le foyer B est intact");
});

Deno.test("refus_non_authentifie_401", async () => {
  const monde = new Monde();
  const { status, corps } = await appeler(monde, requete({}, { auth: false }));
  assertEquals(status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(monde.creations, 0, "aucun client créé sans Authorization");
  aucunEffet(monde);
});

Deno.test("refus_jwt_invalide_401", async () => {
  const monde = new Monde();
  monde.user = null;
  const { status, corps } = await appeler(monde);
  assertEquals(status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(monde.journal, ["auth.getUser"], "seule la lecture du JWT a eu lieu");
  aucunEffet(monde);
});

Deno.test("refus_methode_405", async () => {
  for (const methode of ["GET", "DELETE", "PUT"]) {
    const monde = new Monde();
    const { status, corps } = await appeler(monde, requete({}, { methode }));
    assertEquals(status, 405, methode);
    assertEquals(corps.code, "method_not_allowed");
    assertEquals(monde.journal, []);
    aucunEffet(monde);
  }
  const gestionnaire = avecCors({ contexte: "delete-family", siteUrl: "https://app.example.test" }, (req) =>
    handleDeleteFamily(req, () => {
      throw new Error("OPTIONS ne doit rien créer");
    }));
  const preflight = await gestionnaire(requete({}, { methode: "OPTIONS" }));
  assertEquals(preflight.status, 200, "OPTIONS CORS reste sans effet");
});

Deno.test("refus_payload_400", async () => {
  for (const brut of ["pas du json", "[]", "null", "12", JSON.stringify({ pin: 1234 })]) {
    const monde = new Monde();
    const { status, corps } = await appeler(monde, requete(null, { brut }));
    assertEquals(status, 400, brut);
    assertEquals(corps.code, "invalid_payload");
    assertEquals(monde.journal, []);
    aucunEffet(monde);
  }
});

Deno.test("refus_enfant_403", async () => {
  const monde = new Monde();
  monde.user = { id: CA };
  const { status, corps } = await appeler(monde);
  assertEquals(status, 403);
  assertEquals(corps.code, "parent_only");
  aucunEffet(monde);
  assertEquals(monde.resteDeA().length > 0, true, "rien n'a été supprimé");
});

Deno.test("refus_sans_foyer_403", async () => {
  const monde = new Monde();
  monde.profils.get(PA1)!.family_id = null;
  const { status, corps } = await appeler(monde);
  assertEquals(status, 403);
  assertEquals(corps.code, "not_in_family");
  aucunEffet(monde);
});

Deno.test("ignore_family_id_client", async () => {
  const monde = new Monde();
  const { status } = await appeler(monde, requete({ family_id: FOYER_B, member_ids: [PB, CB], storage_roots: [`avatars/${PB}`] }));
  assertEquals(status, 200);
  assertEquals(monde.resteDeA(), [], "A est supprimé : le foyer vient du JWT");
  assert(monde.foyerBIntact(), "aucun objet ni compte de B n'est listé ou supprimé");
  assertEquals(monde.journal.filter((e) => e.includes(FOYER_B) || e.includes(PB) || e.includes(CB)), [], "B n'apparaît dans aucun appel");
});

Deno.test("pin_absent_ou_invalide_403", async () => {
  for (const corps of [{}, { pin: "0000" }, { pin: "12" }, { pin: "abcd" }]) {
    const monde = new Monde();
    monde.profils.get(PA1)!.pin_code_hash = HASH_1234;
    monde.verdictsPin = ["invalid_pin"];
    const { status, corps: reponse } = await appeler(monde, requete(corps));
    assertEquals(status, 403, JSON.stringify(corps));
    assertEquals(reponse.code, "invalid_pin");
    assertEquals(monde.appelsPin, 1, "une tentative est consommée");
    aucunEffet(monde);
    assertEquals(JSON.stringify(reponse).includes(HASH_1234), false, "le hash ne sort jamais");
  }
});

Deno.test("pin_limite_429", async () => {
  const monde = new Monde();
  monde.profils.get(PA1)!.pin_code_hash = HASH_1234;
  monde.verdictsPin = ["rate_limited"];
  const { status, corps, headers } = await appeler(monde, requete({ pin: "1234" }));
  assertEquals(status, 429);
  assertEquals(corps.code, "pin_rate_limited");
  assertEquals(headers.get("Retry-After"), "900");
  aucunEffet(monde);
});

Deno.test("pin_valide_200", async () => {
  const monde = new Monde();
  monde.profils.get(PA1)!.pin_code_hash = HASH_1234;
  const { status } = await appeler(monde, requete({ pin: "1234" }));
  assertEquals(status, 200);
  assertEquals(monde.appelsPin, 1);
  assert(monde.journal.indexOf("rpc:verify_parent_pin_attempt") < monde.journal.indexOf("rpc:begin_family_deletion"), "le PIN précède le démarrage");
  assertEquals(monde.resteDeA(), []);
});

Deno.test("sans_pin_configure", async () => {
  const monde = new Monde();
  const { status } = await appeler(monde, requete({ pin: "9999" }));
  assertEquals(status, 200);
  assertEquals(monde.appelsPin, 1, "le serveur confirme l'absence de PIN (no_pin)");
});

Deno.test("pin_serveur_exige_meme_sans_colonne_profil", async () => {
  // Le PIN n'existe que côté serveur (aucune colonne lue dans profiles) : la saisie reste exigée.
  const monde = new Monde();
  monde.verdictsPin = ["invalid_pin"];
  const { status, corps } = await appeler(monde, requete({ pin: "0000" }));
  assertEquals(status, 403);
  assertEquals(corps.code, "invalid_pin");
  aucunEffet(monde);
});

Deno.test("storage_limite_au_foyer", async () => {
  const monde = new Monde();
  // Objets voisins qui ne doivent jamais être touchés : préfixe proche du foyer A, dossier d'un enfant de B.
  for (const voisin of [`task-evidence/${FOYER_A}-voisin/t1/p.jpg`, `task-evidence/${FOYER_A}x/p.jpg`, `avatars/${PA1}-voisin/avatar`, `avatars/${PA1}x`, `avatars/${CB}/avatar2`]) {
    monde.objets.add(voisin);
  }
  monde.objets.add(`task-evidence/${FOYER_A}/t2/sous/dossier/profond.jpg`);
  monde.objets.add(`avatars/${PA2}/avatar`);
  const { status } = await jusquAuBout(monde);
  assertEquals(status, 200);
  const attendus = [
    `task-evidence/${FOYER_A}/t1/p1.jpg`, `task-evidence/${FOYER_A}/t2/sous/dossier/profond.jpg`,
    `avatars/${PA1}/avatar`, `avatars/${PA2}/avatar`, `avatars/${CA}/avatar`,
  ].sort();
  assertEquals([...monde.retires].sort(), attendus, "tous et seuls les fichiers de A sont retirés");
  for (const chemin of monde.retires) assert(!chemin.includes(".."), "aucune traversée");
  assertEquals(monde.objetsDe("voisin").length + monde.objetsDe(`${FOYER_A}x`).length + monde.objetsDe(`${PA1}x`).length, 4, "préfixes voisins intacts");
  assertEquals(monde.objetsDe(CB).length, 2, "les avatars de B restent");
  assertEquals(monde.membres(FOYER_B), [PB, CB], "les comptes de B restent");
  assertEquals(monde.familles.has(FOYER_B), true, "le foyer B reste");
});

Deno.test("storage_nom_suspect_refuse_sans_suppression", async () => {
  const monde = new Monde();
  const clients = monde.clients();
  const listeOriginale = clients.adminClient.storage.from;
  clients.adminClient.storage.from = (bucket: string) => ({
    ...listeOriginale(bucket),
    list: () => Promise.resolve({ data: [{ name: "..", id: "x" }, { name: "ok", id: "y" }], error: null }),
  });
  const res = await handleDeleteFamily(requete({}), () => clients);
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "storage_cleanup_failed");
  assertEquals(monde.retires, [], "aucun remove avec une traversée");
  assertEquals(monde.journal.some((e) => e.startsWith("auth.deleteUser")), false);
});

Deno.test("upload_en_vol_attendu_puis_supprime_avant_200", async () => {
  for (const objetEnVol of [`task-evidence/${FOYER_A}/t1/en-vol.jpg`, `avatars/${CA}/avatar-en-vol`]) {
    const monde = new Monde();
    let relacher!: () => void;
    monde.verrouEnvoi = new Promise<void>((resolve) => { relacher = resolve; });
    const attente = appeler(monde);
    // Laisser la requête avancer autant qu'elle le peut : elle doit rester bloquée sur begin_family_deletion.
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
    assertEquals(monde.journal.at(-1), "rpc:begin_family_deletion:attente", "le démarrage attend le verrou de l'envoi");
    assertEquals(monde.journal.some((e) => e.startsWith("storage.") || e.startsWith("auth.deleteUser")), false, "ni Storage ni Auth avant le verrou");
    assertEquals(monde.jobs.size, 0, "aucun job tant que l'envoi n'a pas commité");
    // L'envoi est relâché bien avant le lock_timeout de 5 s ; son objet devient visible avant le marqueur.
    monde.objets.add(objetEnVol);
    relacher();
    const { status } = await attente;
    assertEquals(status, 200);
    assert(monde.retires.includes(objetEnVol), "l'objet envoyé en vol est supprimé par le nettoyage");
    assertEquals(monde.resteDeA(), [], "aucun objet du foyer A ne subsiste après le 200");
    assert(monde.foyerBIntact(), "le foyer B reste intact");
  }
});

Deno.test("upload_apres_marqueur_refuse_deux_buckets", async () => {
  // Modèle de la politique can_upload_to_active_family_storage : un envoi n'est admis que si le marqueur est absent.
  // La preuve réelle (politiques storage.objects, verrous) est dans supabase/tests/suppression_foyer.test.sql et
  // supabase/scripts/test_concurrence_suppression_foyer.sh ; ici on vérifie que le handler pose bien le marqueur
  // avant tout nettoyage, donc avant que la politique ne puisse admettre un nouvel envoi.
  const monde = new Monde();
  monde.echecs.set("storage.list", 1);
  const { status } = await appeler(monde);
  assertEquals(status, 500);
  const marque = monde.familles.get(FOYER_A)?.deletion_started_at !== null;
  const admis = (bucket: string) => !marque && bucket.length > 0;
  assertEquals([admis("task-evidence"), admis("avatars")], [false, false], "task-evidence et avatars fermés dès le marqueur");
  assertEquals(monde.familles.get(FOYER_B)?.deletion_started_at, null, "B reste ouvert aux envois");
  assert(monde.journal.indexOf("rpc:begin_family_deletion") < monde.journal.findIndex((e) => e.startsWith("storage.list")), "marqueur avant tout list");
});

Deno.test("debut_suppression_verrou_occupe_503", async () => {
  const monde = new Monde();
  monde.erreurBegin = { code: "55P03", message: "canceling statement due to lock timeout" };
  const { status, corps } = await appeler(monde);
  assertEquals(status, 503);
  assertEquals(corps.code, "deletion_busy");
  assertEquals(monde.jobs.size, 0, "aucun job créé");
  assertEquals(monde.journal.some((e) => e.startsWith("storage.") || e.startsWith("auth.deleteUser") || e.startsWith("families.")), false);
  // Une nouvelle soumission réussit une fois le verrou libéré.
  monde.erreurBegin = null;
  const suite = await appeler(monde);
  assertEquals(suite.status, 200);
  assertEquals(monde.resteDeA(), []);
});

Deno.test("storage_list_echec_sans_auth", async () => {
  const monde = new Monde();
  monde.echecs.set("storage.list", 1);
  const { status, corps } = await appeler(monde);
  assertEquals(status, 500);
  assertEquals(corps.code, "storage_cleanup_failed");
  assertEquals(monde.journal.some((e) => e.startsWith("auth.deleteUser") || e.startsWith("families.")), false, "aucun compte ni foyer supprimé");
  assertEquals(monde.jobs.get(PA1)?.phase, "prepared", "le job et son curseur restent");
  assertEquals(monde.membres(FOYER_A).length, 3);
});

Deno.test("storage_remove_echec_sans_auth", async () => {
  const monde = new Monde();
  monde.echecs.set("storage.remove", 1);
  const { status, corps } = await appeler(monde);
  assertEquals(status, 500);
  assertEquals(corps.code, "storage_cleanup_failed");
  assertEquals(monde.journal.some((e) => e.startsWith("auth.deleteUser") || e.startsWith("families.")), false);
  assert(monde.jobs.has(PA1), "le job subsiste pour la reprise");
});

Deno.test("reprise_storage_idempotente", async () => {
  const monde = new Monde();
  monde.echecs.set("storage.remove", 1);
  assertEquals((await appeler(monde)).status, 500);
  // Des fichiers ont déjà disparu entre-temps (reprise après réponse perdue) : la suite les tolère.
  monde.objets.delete(`avatars/${CA}/avatar`);
  const { status } = await appeler(monde);
  assertEquals(status, 200);
  assertEquals(monde.resteDeA(), []);
  assert(monde.foyerBIntact(), "B intact");
});

Deno.test("storage_volumineux_progression_multi_invocation", async () => {
  const monde = new Monde();
  // 1 500 fichiers répartis sur plusieurs dossiers de tâches de A, plus des objets de B qui doivent survivre.
  for (let tache = 0; tache < 5; tache++) {
    for (let i = 0; i < 300; i++) monde.objets.add(`task-evidence/${FOYER_A}/tache-${tache}/photo-${String(i).padStart(3, "0")}.jpg`);
  }
  for (let i = 0; i < 150; i++) monde.objets.add(`task-evidence/${FOYER_B}/tache-b/photo-${i}.jpg`);

  let invocations = 0;
  let derniere = { status: 0, corps: {} as Record<string, unknown> };
  const curseurs: string[] = [];
  for (; invocations < 50; invocations++) {
    monde.appelsStorage = 0;
    derniere = await appeler(monde);
    assert(monde.appelsStorage <= MAX_STORAGE_CALLS, `invocation ${invocations + 1} : ${monde.appelsStorage} appels Storage pour un budget de ${MAX_STORAGE_CALLS}`);
    if (derniere.status === 200) { invocations++; break; }
    assertEquals(derniere.status, 202, "les invocations intermédiaires renvoient 202");
    assertEquals(derniere.corps.code, "cleanup_in_progress");
    assertEquals(monde.journal.some((e) => e.startsWith("auth.deleteUser") || e.startsWith("families.")), false, "aucun compte supprimé avant la fin du nettoyage");
    const job = monde.jobs.get(PA1)!;
    assertEquals(job.phase, "prepared");
    curseurs.push(JSON.stringify([job.storage_root_index, job.storage_stack]));
  }
  assertEquals(derniere.status, 200, "le parcours termine en 200");
  assert(invocations > 1, "plusieurs invocations ont été nécessaires");
  assert(new Set(curseurs).size > 1, "le curseur persisté progresse d'une invocation à l'autre");
  assertEquals(monde.resteDeA(), [], "toutes les racines de A sont vidées");
  assertEquals(monde.objetsDe(FOYER_B).length, 151, "les objets de B restent intacts");
  assert(monde.retires.length >= 1500, "au moins les 1 500 fichiers ajoutés ont été retirés");
  assert(PAGE_SIZE === 100, "taille de page attendue");
});

Deno.test("ordre_job_storage_auth_famille_demandeur", async () => {
  const monde = new Monde();
  const { status } = await appeler(monde);
  assertEquals(status, 200);
  const j = monde.journal;
  const iBegin = j.indexOf("rpc:begin_family_deletion");
  const iDernierStorage = j.findLastIndex((e) => e.startsWith("storage."));
  const iAutres = [PA2, CA].map((id) => j.indexOf(`auth.deleteUser:${id}`));
  const iFamille = j.indexOf(`families.delete:${FOYER_A}`);
  const iDemandeur = j.indexOf(`auth.deleteUser:${PA1}`);
  assert(iBegin >= 0 && iBegin < j.findIndex((e) => e.startsWith("storage.")), "le job est créé avant tout Storage");
  assert(iDernierStorage < Math.min(...iAutres), "Storage entièrement nettoyé avant le premier compte Auth");
  assert(Math.max(...iAutres) < iFamille, "les autres comptes avant la ligne families");
  assert(iFamille < iDemandeur, "le demandeur est supprimé après le foyer");
  assertEquals(iDemandeur, j.length - 1, "aucun appel DB/Storage ne suit la suppression du demandeur");
  assertEquals(j.filter((e) => e.startsWith("families.") || e === "select:family_deletion_jobs").length > 0, true);
  assertEquals(monde.journal.filter((e) => /^(house_rules|rewards|task_)/.test(e)), [], "aucune suppression manuelle préventive dans les tables métier");
});

Deno.test("echec_famille_puis_reprise_meme_initiateur", async () => {
  const monde = new Monde();
  monde.echecs.set("families.delete", 1);
  const premier = await appeler(monde);
  assertEquals(premier.status, 500);
  assertEquals(premier.corps.code, "delete_failed");
  assert(monde.roles.has(PA1) && monde.profils.has(PA1), "le demandeur n'est pas supprimé");
  assertEquals([PA2, CA].filter((id) => monde.roles.has(id)), [], "les autres comptes sont déjà partis");
  assertEquals(monde.jobs.get(PA1)?.phase, "members_deleted");
  assertEquals(monde.jobs.get(PA1)?.member_ids, [CA, PA1, PA2].sort(), "le job garde les identifiants capturés");
  assert(monde.foyerBIntact(), "B intact après l'échec");

  const reprise = await appeler(monde);
  assertEquals(reprise.status, 200);
  assertEquals(monde.resteDeA(), []);
  assertEquals(monde.jobs.size, 0);
  assertEquals(monde.journal.filter((e) => e === "rpc:begin_family_deletion").length, 1, "la reprise ne recrée pas de job");
  assert(monde.foyerBIntact(), "B intact après la reprise");
});

Deno.test("reprise_apres_suppression_sql_profil_detache", async () => {
  const monde = new Monde();
  monde.echecs.set(`auth.deleteUser:${PA1}`, 1);
  const premier = await appeler(monde);
  assertEquals(premier.status, 500);
  // La ligne families a disparu et le profil du demandeur n'a plus de foyer : le job suffit à reprendre.
  assertEquals(monde.familles.has(FOYER_A), false);
  assertEquals(monde.profils.get(PA1)?.family_id, null);
  assertEquals(monde.jobs.get(PA1)?.phase, "family_deleted");
  const reprise = await appeler(monde);
  assertEquals(reprise.status, 200);
  assertEquals(monde.resteDeA(), []);
  assertEquals(monde.jobs.size, 0);
});

Deno.test("refus_reprise_autre_parent", async () => {
  const monde = new Monde();
  monde.echecs.set("families.delete", 1);
  assertEquals((await appeler(monde)).status, 500);
  // PA2 est déjà supprimé dans ce scénario ; on réinstalle un autre parent de A pour tenter la reprise.
  const AUTRE = "00000000-0000-4000-8000-0000000000a3";
  monde.roles.set(AUTRE, "parent");
  monde.profils.set(AUTRE, { family_id: FOYER_A, pin_code_hash: null });
  monde.user = { id: AUTRE };
  const avant = structuredClone(monde.jobs.get(PA1));
  const journalAvant = monde.journal.length;
  const { status, corps } = await appeler(monde);
  assertEquals(status, 409);
  assertEquals(corps.code, "deletion_in_progress");
  assertEquals(monde.jobs.get(PA1), avant, "le job de l'initiateur n'est pas modifié");
  assertEquals(monde.journal.slice(journalAvant).some((e) => e.startsWith("storage.") || e.startsWith("auth.deleteUser") || e.startsWith("families.")), false);
});

Deno.test("echec_suppression_auth_membre_500_sans_foyer", async () => {
  const monde = new Monde();
  monde.echecs.set(`auth.deleteUser:${CA}`, 1);
  const { status, corps } = await appeler(monde);
  assertEquals(status, 500);
  assertEquals(corps.code, "delete_failed");
  assertEquals(monde.familles.has(FOYER_A), true, "le foyer n'est pas supprimé tant que les comptes ne le sont pas");
  assertEquals(monde.jobs.get(PA1)?.phase, "storage_clean");
  assertEquals((await appeler(monde)).status, 200, "la reprise aboutit");
});

Deno.test("exception_inattendue_500_internal_error", async () => {
  const res = await handleDeleteFamily(requete({}), () => {
    throw new Error("boom");
  });
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "internal_error");
});
