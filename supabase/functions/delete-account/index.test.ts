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
}

function creerEspion(options: { user: { id: string } | null; role: string | null; deleteUserErreur?: boolean }): Espion {
  const appelsFrom: string[] = [];
  const mutations: string[] = [];
  const deleteUserAppels: string[] = [];

  const adminClient = {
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
                single: () => Promise.resolve({ data: options.role ? { role: options.role } : null }),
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
      },
      adminClient,
    },
    appelsFrom,
    mutations,
    deleteUserAppels,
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
  assertEquals(espion.appelsFrom.join(","), "user_roles", "seule la lecture du rôle est autorisée");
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
