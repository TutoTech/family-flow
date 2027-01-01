import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { avecCors } from "../../supabase/functions/_shared/http";
import { handleCreateChildAccount } from "../../supabase/functions/create-child-account/handler";

const FOYER_A = "a0000000-0000-4000-8000-00000000000a";
const FOYER_B = "b0000000-0000-4000-8000-00000000000b";
const NOUVEAU = "c0000000-0000-4000-8000-00000000000c";

type Etape = "code" | "membres" | "roles" | "creation" | "rattachement" | "suppression";
interface Scenario {
  plan?: string;
  foyer?: string;
  codeInconnu?: boolean;
  profilAbsent?: boolean;
  echecs?: Partial<Record<Etape, string>>;
}

const repondre = (corps: unknown, status = 200) =>
  new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json" } });

/** Vrai client Supabase branché sur un faux réseau, qui applique les filtres PostgREST reçus. */
function fauxSupabase({ plan = "family", foyer = FOYER_A, codeInconnu, profilAbsent, echecs = {} }: Scenario) {
  const appels: { methode: string; url: URL; corps: Record<string, unknown> | null }[] = [];
  const profils = [
    { user_id: "enfant-anna", name: "Anna", family_id: FOYER_A, role: "child" },
    { user_id: "parent-b", name: "Claude", family_id: FOYER_B, role: "parent" },
  ];
  const fauxFetch = async (entree: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(entree));
    const methode = init?.method ?? "GET";
    const corps = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    appels.push({ methode, url, corps });
    const repondreOu = (etape: Etape, succes: unknown) =>
      echecs[etape] ? repondre({ message: echecs[etape], code: "XX000" }, 500) : repondre(succes);

    switch (url.pathname) {
      case "/rest/v1/rpc/find_family_for_child_signup":
        return repondreOu("code", codeInconnu ? [] : [{ found_family_id: foyer, found_family_name: "Foyer fictif", found_family_plan: plan }]);
      case "/rest/v1/profiles": {
        const [famille, id, motif] = ["family_id", "user_id", "name"].map((cle) => url.searchParams.get(cle));
        // Comme PostgreSQL : dans un motif ilike, % et _ sont des jokers.
        const ilike = motif && new RegExp(`^${motif.slice("ilike.".length).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*").replace(/_/g, ".")}$`, "i");
        return repondreOu("membres", profils.filter((p) =>
          (!famille || famille === `eq.${p.family_id}`) && (!id || id === `eq.${p.user_id}`) && (!ilike || ilike.test(p.name))));
      }
      case "/rest/v1/user_roles":
        return repondreOu("roles", profils.filter((p) => url.searchParams.get("user_id")?.includes(p.user_id)));
      case "/auth/v1/admin/users":
        // Le message reprend le prénom et l'e-mail, comme peut le faire une vraie erreur Auth.
        if (echecs.creation) return repondre({ msg: `${echecs.creation} ${corps.user_metadata.name} ${corps.email}` }, 500);
        if (!profilAbsent) profils.push({ user_id: NOUVEAU, name: corps.user_metadata.name, family_id: "", role: "child" });
        return repondre({ id: NOUVEAU, email: corps.email });
      case `/auth/v1/admin/users/${NOUVEAU}`:
        return repondreOu("suppression", {});
      case "/rest/v1/rpc/attach_child_to_family":
        return repondreOu("rattachement", null);
      default:
        throw new Error(`appel inattendu : ${url.pathname}`);
    }
  };
  const client = createClient("http://supabase.test", "cle-factice", { auth: { persistSession: false }, global: { fetch: fauxFetch } });
  return { client, appels };
}

const demande = (name: string, password: unknown = "motdepasse") => ({ name, family_invite_code: "CODE-FICTIF", password });

async function inscrire(corps: unknown, scenario: Scenario = {}, faux = fauxSupabase(scenario)) {
  const gestionnaire = avecCors({ contexte: "create-child-account", siteUrl: "https://app.example.test" }, (req) => handleCreateChildAccount(req, faux.client));
  const reponse = await gestionnaire(new Request("http://localhost/create-child-account", {
    method: "POST",
    headers: { "x-forwarded-for": "203.0.113.7" },
    body: typeof corps === "string" ? corps : JSON.stringify(corps),
  }));
  const appelsA = (methode: string, chemin: string) => faux.appels.filter((a) => a.methode === methode && a.url.pathname.startsWith(chemin));
  const comptesCrees = appelsA("POST", "/auth/v1/admin/users").length;
  return { status: reponse.status, corps: await reponse.json(), appels: faux.appels, appelsA, comptesCrees };
}

describe("create-child-account", () => {
  let journal: MockInstance<typeof console.error>;
  const contextes = () => journal.mock.calls.map(([contexte]) => contexte);
  beforeEach(() => void (journal = vi.spyOn(console, "error").mockImplementation(() => {})));
  afterEach(() => vi.restoreAllMocks());

  it.each([["prenom_avec_souligne_accepte", "An_a"], ["prenom_avec_pourcent_accepte", "A%"]])("%s", async (_cas, prenom) => {
    const r = await inscrire(demande(prenom));
    expect(r.status).toBe(200);
    expect(r.comptesCrees).toBe(1);
  });

  it("prenom_autre_foyer_accepte", async () => {
    const r = await inscrire(demande("Anna"), { foyer: FOYER_B });
    expect(r.status).toBe(200);
    expect(r.appelsA("GET", "/rest/v1/profiles")[0].url.searchParams.get("family_id")).toBe(`eq.${FOYER_B}`);
  });

  it.each([["lecture_membres_en_echec", "membres", "lecture des membres"], ["lecture_roles_en_echec", "roles", "lecture des rôles"]] as const)(
    "%s", async (_cas, etape, libelle) => {
      const r = await inscrire(demande("Léo"), { echecs: { [etape]: "DETAIL_INTERNE" } });
      expect([r.status, r.corps]).toEqual([500, { error: "internal_error" }]);
      expect(r.comptesCrees).toBe(0);
      expect(contextes()[0]).toBe(`create-child-account : ${libelle}`);
    });

  it("creation_auth_en_echec", async () => {
    const r = await inscrire(demande("Léo"), { echecs: { creation: "DETAIL_INTERNE" } });
    expect([r.status, r.corps]).toEqual([500, { error: "user_creation_failed" }]);
  });

  it("journal_sans_donnee_personnelle", async () => {
    await inscrire(demande("Zoé-Test"), { echecs: { creation: "DETAIL_INTERNE" } });
    expect(journal).toHaveBeenCalled();
    expect(contextes()[0]).toBe("create-child-account : création du compte");
    // JSON.stringify ignore le message d'une Error : on l'ajoute pour qu'une fuite ne passe pas inaperçue.
    const trace = JSON.stringify(journal.mock.calls, (_cle, v) => (v instanceof Error ? [v.message, { ...v }] : v));
    for (const interdit of ["Zoé-Test", "@child.stoprepeat.app", "DETAIL_INTERNE"]) expect(trace).not.toContain(interdit);
  });

  it("rattachement_en_echec", async () => {
    const r = await inscrire(demande("Léo"), { echecs: { rattachement: "DETAIL_INTERNE" } });
    expect([r.status, r.corps]).toEqual([500, { error: "profile_update_failed" }]);
    expect(r.appelsA("DELETE", `/auth/v1/admin/users/${NOUVEAU}`)).toHaveLength(1);
    expect(contextes()[0]).toBe("create-child-account : rattachement au foyer");
  });

  it.each([
    ["compte_orphelin_journalise", {}, "rattachement", "profile_update_failed"],
    ["profil_absent_compte_orphelin", { profilAbsent: true }, "suppression", "profile_not_created_by_trigger"],
  ] as const)("%s", async (_cas, scenario, etape, code) => {
    const r = await inscrire(demande("Léo"), { ...scenario, echecs: { [etape]: "DETAIL_INTERNE", suppression: "DETAIL_INTERNE" } });
    expect([r.status, r.corps]).toEqual([500, { error: code }]);
    expect(contextes()).toContain("create-child-account : compte orphelin non supprimé");
  });

  it.each([
    ["corps_illisible", "pas du json", "invalid_payload"],
    ["champ_mauvais_type", demande("Léo", 123456), "invalid_payload"],
    ["prenom_vide", demande("   "), "invalid_payload"],
    ["mot_de_passe_trop_court", demande("Léo", "12345"), "password_too_short"],
  ])("%s", async (_cas, corps, code) => {
    const r = await inscrire(corps);
    expect([r.status, r.corps]).toEqual([400, { error: code }]);
    expect(r.appels).toHaveLength(0);
  });

  it("inscription_nominale", async () => {
    const r = await inscrire(demande("Léo"));
    const succes = { success: true, auth_email: expect.stringMatching(/@child\.stoprepeat\.app$/), family_name: "Foyer fictif" };
    expect([r.status, r.corps]).toEqual([200, succes]);
    expect(r.appelsA("POST", "/rest/v1/rpc/find_family_for_child_signup")[0].corps?._forwarded_for).toBe("203.0.113.7");
  });

  it.each([
    ["prenom_identique_refuse", "  ANNA ", {}, 409, "name_already_taken"],
    ["quota_avant_prenom", "Anna", { plan: "free" }, 403, "plan_limit_reached"],
    ["code_inconnu", "Léo", { codeInconnu: true }, 404, "invalid_invite_code"],
    ["trop_d_essais", "Léo", { echecs: { code: "too_many_attempts" } }, 429, "too_many_attempts"],
    ["verification_code_en_echec", "Léo", { echecs: { code: "DETAIL_INTERNE" } }, 500, "invite_code_check_failed"],
  ] as const)("%s", async (_cas, prenom, scenario, status, code) => {
    const r = await inscrire(demande(prenom), scenario);
    expect([r.status, r.corps]).toEqual([status, { error: code }]);
    expect(r.comptesCrees).toBe(0);
  });

  it("exception_inscription_masquee", async () => {
    const faux = fauxSupabase({});
    vi.spyOn(faux.client, "rpc").mockImplementation(() => { throw new Error("DETAIL_INTERNE"); });
    const r = await inscrire(demande("Léo"), {}, faux);
    expect([r.status, r.corps]).toEqual([500, { error: "internal_error" }]);
    expect(contextes()).toContain("create-child-account : exception");
  });
});
