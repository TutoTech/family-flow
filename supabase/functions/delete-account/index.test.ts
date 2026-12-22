import { handleDeleteAccount, type DeleteAccountClients } from "./handler.ts";

function assertEquals<T>(actual: T, expected: T, message?: string) {
  if (actual !== expected) {
    throw new Error(message ?? `attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`);
  }
}

interface Espion {
  clients: DeleteAccountClients;
  /** Toute écriture ou lecture passant par .from(...) : doit rester limitée à la lecture du rôle. */
  appelsFrom: string[];
  /** Appels de mutation (delete/update/insert/upsert) : doit rester vide. */
  mutations: string[];
  deleteUserAppels: string[];
  /** Foyers dont les rôles ont été lus : doit se limiter au foyer de l'appelant. */
  familyRolesAppels: string[];
}

interface Options {
  user: { id: string } | null;
  role: string | null;
  deleteUserErreur?: boolean;
  /** Foyer du profil authentifié ; absent = pas de foyer. */
  family?: string | null;
  /** Rôles des membres de ce foyer (ceux d'un autre foyer ne doivent jamais être demandés). */
  familyRoles?: string[];
  familyRolesErreur?: boolean;
  /** Réponse de has_recent_parent_pin : vrai par défaut ; « erreur » simule un échec de la RPC. */
  preuvePin?: boolean | "erreur";
}

const FOYER_A = "a0000000-0000-4000-8000-00000000000a";

function creerEspion(options: Options): Espion {
  const appelsFrom: string[] = [];
  const mutations: string[] = [];
  const deleteUserAppels: string[] = [];
  const familyRolesAppels: string[] = [];

  const adminClient = {
    familyRoles(familyId: string) {
      familyRolesAppels.push(familyId);
      if (options.familyRolesErreur) return Promise.resolve({ data: null, error: { message: "lecture" } });
      return Promise.resolve({ data: (options.familyRoles ?? []).map((role) => ({ role })), error: null });
    },
    from(table: string) {
      appelsFrom.push(table);
      return new Proxy({}, {
        get(_cible, prop: string) {
          if (["delete", "update", "insert", "upsert"].includes(prop)) {
            return () => {
              mutations.push(`${table}.${prop}`);
              throw new Error(`mutation interdite : ${table}.${prop}`);
            };
          }
          if (prop === "select") {
            return () => ({
              eq: () => ({
                single: () => Promise.resolve({
                  data: table === "profiles"
                    ? (options.family ? { family_id: options.family } : null)
                    : (options.role ? { role: options.role } : null),
                }),
              }),
            });
          }
          throw new Error(`appel inattendu : ${table}.${prop}`);
        },
      }) as ReturnType<DeleteAccountClients["adminClient"]["from"]>;
    },
    auth: {
      admin: {
        deleteUser(userId: string) {
          deleteUserAppels.push(userId);
          return Promise.resolve({ error: options.deleteUserErreur ? { message: "delete failed" } : null });
        },
      },
    },
  };

  return {
    clients: {
      userClient: {
        auth: {
          getUser: () => Promise.resolve({ data: { user: options.user }, error: options.user ? null : { message: "jwt" } }),
        },
        rpc: () => Promise.resolve(options.preuvePin === "erreur"
          ? { data: null, error: { message: "rpc" } }
          : { data: options.preuvePin ?? true, error: null }),
      },
      adminClient,
    },
    appelsFrom,
    mutations,
    deleteUserAppels,
    familyRolesAppels,
  };
}

function requete(avecAutorisation: boolean): Request {
  return new Request("http://localhost/delete-account", {
    method: "POST",
    headers: avecAutorisation ? { Authorization: "Bearer jeton-fictif" } : {},
  });
}

Deno.test("echec_deleteUser_ne_supprime_rien", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", deleteUserErreur: true });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 500);
  assertEquals(corps.code, "delete_failed");
  assertEquals(espion.deleteUserAppels.length, 1);
  assertEquals(espion.mutations.length, 0, "aucune mutation préalable attendue");
  assertEquals(espion.appelsFrom.join(","), "user_roles,profiles", "seules des lectures (rôle, foyer) précèdent la suppression");
});

Deno.test("refus_non_authentifie_401", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent" });
  const res = await handleDeleteAccount(requete(false), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(espion.deleteUserAppels.length, 0);
  assertEquals(espion.mutations.length, 0);
});

Deno.test("refus_jeton_invalide_401", async () => {
  const espion = creerEspion({ user: null, role: null });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 401);
  assertEquals(corps.code, "unauthorized");
  assertEquals(espion.deleteUserAppels.length, 0);
  assertEquals(espion.mutations.length, 0);
});

Deno.test("refus_compte_enfant_403", async () => {
  const espion = creerEspion({ user: { id: "enfant-1" }, role: "child" });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 403);
  assertEquals(corps.code, "parent_only");
  assertEquals(espion.deleteUserAppels.length, 0);
  assertEquals(espion.mutations.length, 0);
});

Deno.test("nominal_parent_supprime_200", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent" });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 200);
  assertEquals(corps.success, true);
  assertEquals(espion.deleteUserAppels.join(","), "parent-1");
  assertEquals(espion.mutations.length, 0);
});

Deno.test("exception_inattendue_500_internal_error", async () => {
  const res = await handleDeleteAccount(requete(true), () => {
    throw new Error("boom");
  });
  const corps = await res.json();
  assertEquals(res.status, 500);
  assertEquals(corps.code, "internal_error");
});

Deno.test("dernier_parent_avec_enfant_409", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: FOYER_A, familyRoles: ["parent", "child"] });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 409);
  assertEquals(corps.code, "last_parent_with_children");
  assertEquals(espion.deleteUserAppels.length, 0, "aucune suppression Auth");
  assertEquals(espion.mutations.length, 0, "aucune mutation préalable");
  assertEquals(espion.familyRolesAppels.join(","), FOYER_A, "le décompte est borné au foyer de l'appelant");
});

Deno.test("parent_non_dernier_200", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: FOYER_A, familyRoles: ["parent", "parent", "child"] });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 200);
  assertEquals(espion.deleteUserAppels.join(","), "parent-1");
});

Deno.test("foyer_sans_enfant_200", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: FOYER_A, familyRoles: ["parent"] });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 200);
  assertEquals(espion.deleteUserAppels.join(","), "parent-1");
});

Deno.test("parent_sans_foyer_200", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: null });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 200);
  assertEquals(espion.familyRolesAppels.length, 0, "pas de foyer, pas de décompte");
});

Deno.test("enfant_refuse_403", async () => {
  const espion = creerEspion({ user: { id: "enfant-1" }, role: "child", family: FOYER_A, familyRoles: ["parent", "child"] });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals((await res.json()).code, "parent_only");
  assertEquals(espion.familyRolesAppels.length, 0, "aucune lecture de foyer avant le refus du rôle");
  assertEquals(espion.deleteUserAppels.length, 0);
});

Deno.test("lecture_membres_en_echec_ne_supprime_rien", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: FOYER_A, familyRolesErreur: true });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 500);
  assertEquals((await res.json()).code, "internal_error");
  assertEquals(espion.deleteUserAppels.length, 0, "une erreur de lecture n'est pas un foyer sans enfant");
});

Deno.test("refuse_sans_preuve_pin", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", family: FOYER_A, familyRoles: ["parent", "parent"], preuvePin: false });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 403);
  assertEquals(corps.error, "pin_proof_required");
  assertEquals(corps.code, "pin_proof_required");
  assertEquals(espion.deleteUserAppels.length, 0, "aucune suppression sans preuve PIN");
  assertEquals(espion.mutations.length, 0);
});

Deno.test("refuse_si_verification_preuve_echoue", async () => {
  const espion = creerEspion({ user: { id: "parent-1" }, role: "parent", preuvePin: "erreur" });
  const res = await handleDeleteAccount(requete(true), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals((await res.json()).code, "pin_proof_required");
  assertEquals(espion.deleteUserAppels.length, 0, "une RPC en échec n'est pas une preuve");
});
