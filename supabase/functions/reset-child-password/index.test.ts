import { handleResetChildPassword, type ResetChildPasswordClients } from "./handler.ts";

function assertEquals<T>(actual: T, expected: T, message?: string) {
  if (actual !== expected) {
    throw new Error(message ?? `attendu ${JSON.stringify(expected)}, reçu ${JSON.stringify(actual)}`);
  }
}

const FOYER_A = "a0000000-0000-4000-8000-00000000000a";
const FOYER_B = "b0000000-0000-4000-8000-00000000000b";

interface Options {
  role: string;
  /** Réponse de has_recent_parent_pin ; « erreur » simule un échec de la RPC. */
  preuvePin: boolean | "erreur";
  foyerEnfant?: string;
  roleCible?: string;
  sansSession?: boolean;
  erreurAuth?: string;
}

interface Espion {
  clients: ResetChildPasswordClients;
  resets: string[];
}

function creerEspion(options: Options): Espion {
  const resets: string[] = [];
  const lignes: Record<string, { role?: string; family_id?: string | null }> = {
    "user_roles:parent-1": { role: options.role },
    "user_roles:enfant-1": { role: options.roleCible ?? "child" },
    "profiles:parent-1": { family_id: FOYER_A },
    "profiles:enfant-1": { family_id: options.foyerEnfant ?? FOYER_A },
  };
  return {
    resets,
    clients: {
      userClient: {
        auth: { getUser: () => Promise.resolve({ data: { user: options.sansSession ? null : { id: "parent-1" } }, error: null }) },
        rpc: () => Promise.resolve(options.preuvePin === "erreur"
          ? { data: null, error: { message: "rpc" } }
          : { data: options.preuvePin, error: null }),
      },
      adminClient: {
        from: (table) => ({
          select: () => ({
            eq: (_colonne: string, valeur: string) => ({
              single: () => Promise.resolve({ data: lignes[`${table}:${valeur}`] ?? null }),
            }),
          }),
        }),
        auth: {
          admin: {
            updateUserById: (userId: string) => {
              resets.push(userId);
              return Promise.resolve({ error: options.erreurAuth ? { message: options.erreurAuth } : null });
            },
          },
        },
      },
    },
  };
}

const CORPS = { child_id: "enfant-1", new_password: "motdepasse" };

function requete(corps: unknown = CORPS, authorization: string | null = "Bearer jeton-fictif"): Request {
  return new Request("http://localhost/reset-child-password", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(authorization ? { Authorization: authorization } : {}) },
    body: typeof corps === "string" ? corps : JSON.stringify(corps),
  });
}

/** Exécute l'action et renvoie les contextes passés à console.error. */
async function contextesJournalises(action: () => Promise<void>): Promise<unknown[]> {
  const contextes: unknown[] = [];
  const consoleError = console.error;
  console.error = (contexte: unknown) => void contextes.push(contexte);
  try {
    await action();
  } finally {
    console.error = consoleError;
  }
  return contextes;
}

/** Vérifie le statut, le corps exact et le nombre de réinitialisations ; renvoie les contextes journalisés. */
function assertRefus(req: Request, status: number, error: string, options: Partial<Options> = {}) {
  const espion = creerEspion({ role: "parent", preuvePin: true, ...options });
  return contextesJournalises(async () => {
    const res = await handleResetChildPassword(req, () => espion.clients);
    assertEquals(res.status, status);
    assertEquals(await res.text(), JSON.stringify({ error }));
    // Un échec de l'API Auth survient pendant la tentative : elle a forcément été appelée.
    assertEquals(espion.resets.length, options.erreurAuth ? 1 : 0);
  });
}

Deno.test("refuse_sans_preuve_pin", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: false });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 403);
  assertEquals(corps.error, "pin_proof_required");
  assertEquals(corps.code, "pin_proof_required");
  assertEquals(espion.resets.length, 0, "aucune réinitialisation sans preuve PIN");
});

Deno.test("refuse_si_verification_preuve_echoue", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: "erreur" });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, "pin_proof_required");
  assertEquals(espion.resets.length, 0);
});

Deno.test("refuse_enfant_403", async () => {
  const espion = creerEspion({ role: "child", preuvePin: true });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, "parent_only");
  assertEquals(espion.resets.length, 0);
});

Deno.test("refuse_enfant_autre_foyer_403", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: true, foyerEnfant: FOYER_B });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals((await res.json()).error, "not_same_family");
  assertEquals(espion.resets.length, 0);
});

Deno.test("nominal_parent_avec_preuve_200", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: true });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).success, true);
  assertEquals(espion.resets.join(","), "enfant-1");
});

Deno.test("sans_jeton_401", async () => {
  // Si un client était créé, cette exception donnerait un 500.
  const res = await handleResetChildPassword(requete(CORPS, null), () => {
    throw new Error("aucun client ne doit être créé");
  });
  assertEquals(res.status, 401);
  assertEquals(await res.text(), JSON.stringify({ error: "unauthorized" }));
});

const REFUS: [string, Request, number, string, Partial<Options>?][] = [
  ["refuse_cible_parent_403", requete(), 403, "target_not_child", { roleCible: "parent" }],
  ["jeton_mal_forme_401", requete(CORPS, "Basic abc"), 401, "unauthorized"],
  ["session_invalide_401", requete(), 401, "unauthorized", { sansSession: true }],
  ["corps_illisible_400", requete("pas du json"), 400, "invalid_payload"],
  ["champ_mauvais_type_400", requete({ ...CORPS, new_password: 123456 }), 400, "invalid_payload"],
];
for (const [nom, req, status, error, options] of REFUS) {
  Deno.test(nom, async () => void await assertRefus(req, status, error, options));
}

Deno.test("echec_auth_masque", async () => {
  const contextes = await assertRefus(requete(), 500, "password_update_failed", { erreurAuth: "DETAIL_INTERNE" });
  assertEquals(contextes[0], "reset-child-password : mise à jour du mot de passe");
});

Deno.test("exception_masquee_500", async () => {
  const contextes = await contextesJournalises(async () => {
    const res = await handleResetChildPassword(requete(), () => {
      throw new Error("DETAIL_INTERNE");
    });
    assertEquals(res.status, 500);
    assertEquals(await res.text(), JSON.stringify({ error: "internal_error" }));
  });
  assertEquals(contextes[0], "reset-child-password : exception");
});
