import { avecCors } from "../_shared/http.ts";
import { handleDeleteChildAccount, MAX_STORAGE_PAGES, type DeleteChildAccountClients } from "./handler.ts";

const PARENT = "00000000-0000-4000-8000-0000000000a1";
const CHILD = "00000000-0000-4000-8000-0000000000c1";
const FOYER_A = "a0000000-0000-4000-8000-00000000000a";
const FOYER_B = "b0000000-0000-4000-8000-00000000000b";
const HASH_1234 = "03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4";

function assertEquals<T>(actual: T, expected: T, message?: string) {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message ?? `attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`);
  }
}

interface Options {
  user?: { id: string } | null;
  callerRole?: string | null;
  callerFamily?: string | null;
  pinHash?: string | null;
  rpcResult?: string;
  rpcError?: boolean;
  childProfile?: { family_id: string } | null;
  childRole?: string | null;
  /** Utilisateur encore présent dans auth.users quand le profil est absent. */
  authUserExists?: boolean;
  avatarFiles?: string[];
  listErreur?: boolean;
  listPleine?: boolean;
  removeErreur?: boolean;
  deleteUserErreurs?: boolean[];
}

interface Espion {
  clients: DeleteChildAccountClients;
  journal: string[];
  mutations: string[];
  rpcAppels: { _user_id: string; _pin_hash: string }[];
  removeAppels: string[][];
  deleteUserAppels: string[];
  creations: number;
}

function creerEspion(options: Options = {}): Espion {
  const journal: string[] = [];
  const mutations: string[] = [];
  const rpcAppels: { _user_id: string; _pin_hash: string }[] = [];
  const removeAppels: string[][] = [];
  const deleteUserAppels: string[] = [];
  const echecs = [...(options.deleteUserErreurs ?? [])];
  const user = options.user === undefined ? { id: PARENT } : options.user;
  const childProfile = options.childProfile === undefined ? { family_id: FOYER_A } : options.childProfile;

  const adminClient = {
    from(table: string) {
      journal.push(`from:${table}`);
      return new Proxy({}, {
        get(_cible, prop: string) {
          if (["delete", "update", "insert", "upsert"].includes(prop)) {
            return () => {
              mutations.push(`${table}.${prop}`);
              throw new Error(`mutation interdite : ${table}.${prop}`);
            };
          }
          if (prop !== "select") throw new Error(`appel inattendu : ${table}.${prop}`);
          return (columns: string) => ({
            eq: (_colonne: string, valeur: string) => ({
              maybeSingle: () => {
                if (table === "user_roles") {
                  const role = valeur === PARENT ? (options.callerRole === undefined ? "parent" : options.callerRole) : (options.childRole === undefined ? "child" : options.childRole);
                  return Promise.resolve({ data: role ? { role } : null });
                }
                if (table === "profiles" && valeur === PARENT) {
                  const family = options.callerFamily === undefined ? FOYER_A : options.callerFamily;
                  return Promise.resolve({ data: family ? { family_id: family, ...(columns.includes("pin_code_hash") ? { pin_code_hash: options.pinHash ?? null } : {}) } : null });
                }
                if (table === "profiles") return Promise.resolve({ data: childProfile });
                throw new Error(`table inattendue : ${table}`);
              },
            }),
          });
        },
      }) as ReturnType<DeleteChildAccountClients["adminClient"]["from"]>;
    },
    rpc(fn: "verify_parent_pin_attempt", args: { _user_id: string; _pin_hash: string }) {
      journal.push(`rpc:${fn}`);
      rpcAppels.push(args);
      // Comme la vraie RPC : « no_pin » quand aucun PIN n'est enregistré côté serveur (options.pinHash absent).
      return Promise.resolve(options.rpcError
        ? { data: null, error: { message: "rpc" } }
        : { data: options.rpcResult ?? (options.pinHash ? "ok" : "no_pin"), error: null });
    },
    storage: {
      from(bucket: string) {
        return {
          list(path: string, pagination: { limit: number; offset: number }) {
            journal.push(`storage.list:${bucket}/${path}`);
            if (options.listErreur) return Promise.resolve({ data: null, error: { message: "list" } });
            if (options.listPleine) {
              return Promise.resolve({ data: Array.from({ length: pagination.limit }, (_, i) => ({ name: `f${pagination.offset + i}` })), error: null });
            }
            const fichiers = (options.avatarFiles ?? []).slice(pagination.offset, pagination.offset + pagination.limit);
            return Promise.resolve({ data: fichiers.map((name) => ({ name })), error: null });
          },
          remove(paths: string[]) {
            journal.push("storage.remove");
            removeAppels.push(paths);
            return Promise.resolve({ error: options.removeErreur ? { message: "remove" } : null });
          },
        };
      },
    },
    auth: {
      admin: {
        getUserById(userId: string) {
          journal.push(`auth.getUserById:${userId}`);
          return Promise.resolve(options.authUserExists
            ? { data: { user: { id: userId } }, error: null }
            : { data: null, error: { status: 404, code: "user_not_found" } });
        },
        deleteUser(userId: string) {
          journal.push("auth.deleteUser");
          deleteUserAppels.push(userId);
          return Promise.resolve({ error: echecs.shift() ? { message: "delete failed" } : null });
        },
      },
    },
  };

  const espion: Espion = {
    clients: {
      userClient: {
        auth: {
          getUser: () => {
            journal.push("auth.getUser");
            return Promise.resolve({ data: { user }, error: user ? null : { message: "jwt" } });
          },
        },
      },
      adminClient,
    },
    journal,
    mutations,
    rpcAppels,
    removeAppels,
    deleteUserAppels,
    creations: 0,
  };
  return espion;
}

function requete(corps: unknown, init: { methode?: string; auth?: boolean; brut?: string } = {}): Request {
  const methode = init.methode ?? "POST";
  return new Request("http://localhost/delete-child-account", {
    method: methode,
    headers: init.auth === false ? {} : { Authorization: "Bearer jeton-fictif" },
    ...(methode === "POST" || methode === "DELETE" ? { body: init.brut ?? JSON.stringify(corps) } : {}),
  });
}

async function appeler(espion: Espion, req: Request): Promise<{ status: number; corps: Record<string, unknown>; headers: Headers }> {
  const res = await handleDeleteChildAccount(req, () => {
    espion.creations++;
    return espion.clients;
  });
  const texte = await res.text();
  let corps: Record<string, unknown> = {};
  try { corps = JSON.parse(texte); } catch { /* corps non JSON (preflight) */ }
  return { status: res.status, corps, headers: res.headers };
}

function aucunEffet(espion: Espion) {
  assertEquals(espion.mutations, [], "aucune mutation sur public.*");
  assertEquals(espion.removeAppels, [], "storage.remove non appelé");
  assertEquals(espion.deleteUserAppels, [], "deleteUser non appelé");
  assertEquals(espion.journal.some((e) => e.startsWith("storage.")), false, "Storage non touché");
}

Deno.test("nominal_parent_sans_pin_supprime_enfant_et_avatar_200", async () => {
  const espion = creerEspion({ avatarFiles: ["avatar"] });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 200);
  assertEquals(corps, { success: true });
  assertEquals(espion.rpcAppels, [{ _user_id: PARENT, _pin_hash: "" }], "le serveur confirme l'absence de PIN (no_pin)");
  assertEquals(espion.removeAppels, [[`${CHILD}/avatar`]]);
  assertEquals(espion.deleteUserAppels, [CHILD]);
  const iList = espion.journal.indexOf(`storage.list:avatars/${CHILD}`);
  const iRemove = espion.journal.indexOf("storage.remove");
  const iDelete = espion.journal.indexOf("auth.deleteUser");
  assertEquals(iList >= 0 && iList < iRemove && iRemove < iDelete, true, "list, remove puis deleteUser");
  assertEquals(espion.mutations, []);
});

Deno.test("pin_serveur_exige_meme_sans_colonne_profil", async () => {
  // Le PIN n'existe que côté serveur (aucune colonne lue dans profiles) : la saisie reste exigée.
  const espion = creerEspion({ rpcResult: "invalid_pin" });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 403);
  assertEquals(corps.code, "invalid_pin");
  assertEquals(espion.rpcAppels.length, 1);
  aucunEffet(espion);
});

Deno.test("nominal_parent_avec_pin_valide_sans_avatar_200", async () => {
  const espion = creerEspion({ pinHash: HASH_1234, rpcResult: "ok" });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD, pin: "1234" }));
  assertEquals(status, 200);
  assertEquals(corps, { success: true });
  assertEquals(espion.rpcAppels, [{ _user_id: PARENT, _pin_hash: HASH_1234 }], "le hash est calculé côté serveur");
  assertEquals(espion.removeAppels, []);
  assertEquals(espion.deleteUserAppels, [CHILD]);
});

Deno.test("refus_non_authentifie_401", async () => {
  const espion = creerEspion();
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }, { auth: false }));
  assertEquals(status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(espion.journal, []);
  aucunEffet(espion);
});

Deno.test("refus_payload_invalide_400", async () => {
  for (const corpsEnvoye of [{}, { child_id: "../autre" }, { child_id: 12 }, [CHILD], null]) {
    const espion = creerEspion({ avatarFiles: ["avatar"] });
    const { status, corps } = await appeler(espion, requete(corpsEnvoye));
    assertEquals(status, 400, JSON.stringify(corpsEnvoye));
    assertEquals(corps.code, "invalid_payload");
    assertEquals(espion.rpcAppels, []);
    assertEquals(espion.journal, []);
    aucunEffet(espion);
  }
});

Deno.test("refus_non_parent_403", async () => {
  const espion = creerEspion({ user: { id: PARENT }, callerRole: "child" });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 403);
  assertEquals(corps.code, "parent_only");
  aucunEffet(espion);
});

Deno.test("refus_autre_foyer_403", async () => {
  const espion = creerEspion({ childProfile: { family_id: FOYER_B } });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 403);
  assertEquals(corps.code, "not_same_family");
  aucunEffet(espion);
});

Deno.test("refus_cible_parent_403", async () => {
  const autreParent = creerEspion({ childRole: "parent" });
  const r1 = await appeler(autreParent, requete({ child_id: CHILD }));
  assertEquals(r1.status, 403);
  assertEquals(r1.corps.code, "target_not_child");
  aucunEffet(autreParent);

  const soiMeme = creerEspion();
  const r2 = await appeler(soiMeme, requete({ child_id: PARENT }));
  assertEquals(r2.status, 403);
  assertEquals(r2.corps.code, "target_not_child");
  aucunEffet(soiMeme);
});

Deno.test("refus_pin_manquant_ou_incorrect_403", async () => {
  for (const pin of [undefined, "0000", "abc", 1234]) {
    const espion = creerEspion({ pinHash: HASH_1234, rpcResult: "invalid_pin" });
    const { status, corps } = await appeler(espion, requete({ child_id: CHILD, ...(pin === undefined ? {} : { pin }) }));
    assertEquals(status, 403, `pin ${String(pin)}`);
    assertEquals(corps.code, "invalid_pin");
    assertEquals(JSON.stringify(corps).includes(HASH_1234), false, "le hash stocké n'est jamais renvoyé");
    assertEquals(espion.rpcAppels.length, 1, "la RPC est appelée");
    assertEquals(espion.rpcAppels[0]._user_id, PARENT);
    assertEquals(typeof espion.rpcAppels[0]._pin_hash, "string");
    aucunEffet(espion);
  }
  // Une saisie absente ou invalide envoie un hash vide (jamais égal au hash stocké).
  const espion = creerEspion({ pinHash: HASH_1234, rpcResult: "invalid_pin" });
  await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(espion.rpcAppels[0]._pin_hash, "");
});

Deno.test("echec_rpc_pin_500", async () => {
  const espion = creerEspion({ pinHash: HASH_1234, rpcError: true });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD, pin: "1234" }));
  assertEquals(status, 500);
  assertEquals(corps.code, "internal_error");
  aucunEffet(espion);
});

Deno.test("echec_storage_remove_avant_deleteUser_500", async () => {
  const espion = creerEspion({ avatarFiles: ["avatar"], removeErreur: true });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 500);
  assertEquals(corps.code, "storage_cleanup_failed");
  assertEquals(espion.deleteUserAppels, []);
  assertEquals(espion.mutations, []);
});

Deno.test("preflight_options_200", async () => {
  const espion = creerEspion();
  const gestionnaire = avecCors({ contexte: "delete-child-account", siteUrl: "https://app.example.test" }, (req) =>
    handleDeleteChildAccount(req, () => {
      espion.creations++;
      return espion.clients;
    }));
  const res = await gestionnaire(new Request("http://localhost/delete-child-account", { method: "OPTIONS" }));
  assertEquals(res.status, 200);
  assertEquals(res.headers.get("Access-Control-Allow-Origin"), "https://app.example.test");
  assertEquals(espion.creations, 0, "createClients non appelé");
  assertEquals(espion.journal, []);
});

Deno.test("refus_methode_non_post_405", async () => {
  for (const methode of ["GET", "DELETE"]) {
    const espion = creerEspion();
    const { status, corps } = await appeler(espion, requete({ child_id: CHILD }, { methode }));
    assertEquals(status, 405, methode);
    assertEquals(corps.code, "method_not_allowed");
    assertEquals(espion.journal, []);
    aucunEffet(espion);
  }
});

Deno.test("refus_json_illisible_400", async () => {
  const espion = creerEspion();
  const { status, corps } = await appeler(espion, requete(null, { brut: "{non-json" }));
  assertEquals(status, 400);
  assertEquals(corps.code, "invalid_payload");
  assertEquals(espion.journal, []);
  aucunEffet(espion);
});

Deno.test("echec_storage_limite_pagination_500", async () => {
  const espion = creerEspion({ listPleine: true });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 500);
  assertEquals(corps.code, "storage_cleanup_failed");
  assertEquals(espion.journal.filter((e) => e.startsWith("storage.list")).length, MAX_STORAGE_PAGES);
  assertEquals(espion.removeAppels, []);
  assertEquals(espion.deleteUserAppels, []);
});

Deno.test("echec_storage_list_avant_deleteUser_500", async () => {
  const espion = creerEspion({ listErreur: true });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 500);
  assertEquals(corps.code, "storage_cleanup_failed");
  assertEquals(espion.removeAppels, []);
  assertEquals(espion.deleteUserAppels, []);
  assertEquals(espion.mutations, []);
});

Deno.test("echec_deleteUser_500_puis_reprise_idempotente_200", async () => {
  const espion = creerEspion({ avatarFiles: ["avatar"], deleteUserErreurs: [true] });
  const premier = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(premier.status, 500);
  assertEquals(premier.corps.code, "delete_failed");
  assertEquals(espion.removeAppels, [[`${CHILD}/avatar`]]);
  assertEquals(espion.mutations, []);

  // L'avatar a été supprimé au premier passage : la seconde tentative ne trouve plus rien à retirer.
  const repris = creerEspion({ avatarFiles: [] });
  const second = await appeler(repris, requete({ child_id: CHILD }));
  assertEquals(second.status, 200);
  assertEquals(second.corps, { success: true });
  assertEquals(repris.removeAppels, []);
  assertEquals(repris.deleteUserAppels, [CHILD]);
});

Deno.test("refus_jeton_invalide_401", async () => {
  const espion = creerEspion({ user: null });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(espion.journal, ["auth.getUser"]);
  aucunEffet(espion);
});

Deno.test("refus_pin_rate_limit_429", async () => {
  const espion = creerEspion({ pinHash: HASH_1234, rpcResult: "rate_limited" });
  const { status, corps, headers } = await appeler(espion, requete({ child_id: CHILD, pin: "1234" }));
  assertEquals(status, 429);
  assertEquals(corps.code, "pin_rate_limited");
  assertEquals(headers.get("Retry-After"), "900");
  aucunEffet(espion);
});

Deno.test("reprise_idempotente_enfant_deja_supprime_200", async () => {
  const espion = creerEspion({ childProfile: null, authUserExists: false, pinHash: HASH_1234, rpcResult: "ok" });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD, pin: "1234" }));
  assertEquals(status, 200);
  assertEquals(corps, { success: true, already_deleted: true });
  aucunEffet(espion);
  assertEquals(espion.journal.includes(`auth.getUserById:${CHILD}`), true);
});

Deno.test("refus_auth_orphelin_sans_profil_403", async () => {
  const espion = creerEspion({ childProfile: null, authUserExists: true });
  const { status, corps } = await appeler(espion, requete({ child_id: CHILD }));
  assertEquals(status, 403);
  assertEquals(corps.code, "not_same_family");
  aucunEffet(espion);
});
