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
}

interface Espion {
  clients: ResetChildPasswordClients;
  resets: string[];
}

function creerEspion(options: Options): Espion {
  const resets: string[] = [];
  const lignes: Record<string, { role?: string; family_id?: string | null }> = {
    "user_roles:parent-1": { role: options.role },
    "user_roles:enfant-1": { role: "child" },
    "profiles:parent-1": { family_id: FOYER_A },
    "profiles:enfant-1": { family_id: options.foyerEnfant ?? FOYER_A },
  };
  return {
    resets,
    clients: {
      userClient: {
        auth: { getUser: () => Promise.resolve({ data: { user: { id: "parent-1" } }, error: null }) },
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
              return Promise.resolve({ error: null });
            },
          },
        },
      },
    },
  };
}

function requete(): Request {
  return new Request("http://localhost/reset-child-password", {
    method: "POST",
    headers: { Authorization: "Bearer jeton-fictif", "Content-Type": "application/json" },
    body: JSON.stringify({ child_id: "enfant-1", new_password: "motdepasse" }),
  });
}

Deno.test("refuse_sans_preuve_pin", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: false });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  const corps = await res.json();
  assertEquals(res.status, 403);
  assertEquals(corps.error, "pin_proof_required");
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
  assertEquals(espion.resets.length, 0);
});

Deno.test("refuse_enfant_autre_foyer_403", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: true, foyerEnfant: FOYER_B });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 403);
  assertEquals(espion.resets.length, 0);
});

Deno.test("nominal_parent_avec_preuve_200", async () => {
  const espion = creerEspion({ role: "parent", preuvePin: true });
  const res = await handleResetChildPassword(requete(), () => espion.clients);
  assertEquals(res.status, 200);
  assertEquals((await res.json()).success, true);
  assertEquals(espion.resets.join(","), "enfant-1");
});
