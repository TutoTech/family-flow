import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { avecCors, json } from "../../supabase/functions/_shared/http";
import { handleCreatePayment } from "../../supabase/functions/create-payment/handler";
import { handleDeleteAccount } from "../../supabase/functions/delete-account/handler";
import { handleDeleteChildAccount } from "../../supabase/functions/delete-child-account/handler";
import { handleDeleteFamily } from "../../supabase/functions/delete-family/handler";
import { handleExportFamilyData } from "../../supabase/functions/export-family-data/handler";
import { handleRedeem } from "../../supabase/functions/redeem-activation-code/handler";
import { handleVerifyPayment } from "../../supabase/functions/verify-payment/handler";

const sources = import.meta.glob<string>("/supabase/functions/*/*.ts", { query: "?raw", import: "default", eager: true });
const fichiers = Object.entries(sources).filter(([chemin]) => !chemin.endsWith(".test.ts"));
const MODULE_PARTAGE = "/supabase/functions/_shared/http.ts";

const APPLICATION = "https://app.example.test";
const ETRANGER = "https://exemple.invalid";
const PRODUCTION = "https://stop-repeat.tutotech.org";

const requete = (method: string, entetes: Record<string, string> = {}) =>
  new Request("http://localhost/fonction", { method, headers: entetes });

const origineRenvoyee = (reponse: Response) => reponse.headers.get("Access-Control-Allow-Origin");

describe("origine CORS", () => {
  let journal: MockInstance<typeof console.error>;
  beforeEach(() => void (journal = vi.spyOn(console, "error").mockImplementation(() => {})));
  afterEach(() => vi.restoreAllMocks());

  const preflight = async (siteUrl: string | undefined, origin = APPLICATION) => {
    const gestionnaire = vi.fn(() => new Response("appelé"));
    const reponse = await avecCors({ contexte: "essai", siteUrl }, gestionnaire)(requete("OPTIONS", { Origin: origin }));
    return { reponse, gestionnaire };
  };

  it("origine_configuree", async () => {
    const { reponse, gestionnaire } = await preflight(APPLICATION);
    expect(reponse.status).toBe(200);
    expect(origineRenvoyee(reponse)).toBe(APPLICATION);
    expect(gestionnaire).not.toHaveBeenCalled();
  });

  it("origine_etrangere", async () => {
    const { reponse } = await preflight(APPLICATION, ETRANGER);
    expect(origineRenvoyee(reponse)).toBe(APPLICATION);
  });

  it("origine_etrangere_post", async () => {
    const reponse = await avecCors({ contexte: "essai", siteUrl: APPLICATION }, () => json({ ok: true }))(
      requete("POST", { Origin: ETRANGER }),
    );
    expect(origineRenvoyee(reponse)).toBe(APPLICATION);
  });

  it("origine_absente", async () => {
    const gestionnaire = avecCors({ contexte: "essai", siteUrl: undefined }, () => json({ ok: true }));
    for (const methode of ["OPTIONS", "POST"]) {
      expect(origineRenvoyee(await gestionnaire(requete(methode)))).toBe(PRODUCTION);
    }
    expect(journal.mock.calls).toEqual([["essai : PUBLIC_SITE_URL absent, origine CORS par défaut"]]);
  });

  it.each([
    ["origine_illisible", "pas-une-url"],
    ["origine_http_distante", "http://app.example.test"],
  ])("%s", async (_cas, siteUrl) => {
    const { reponse } = await preflight(siteUrl);
    expect(origineRenvoyee(reponse)).toBe(PRODUCTION);
    expect(journal.mock.calls).toEqual([["essai : PUBLIC_SITE_URL invalide, origine CORS par défaut"]]);
  });

  it("origine_locale", async () => {
    const { reponse } = await preflight("http://localhost:8080");
    expect(origineRenvoyee(reponse)).toBe("http://localhost:8080");
    expect(journal).not.toHaveBeenCalled();
  });

  it("origine_sans_chemin", async () => {
    const { reponse } = await preflight(`${APPLICATION}/chemin/?a=1`);
    expect(origineRenvoyee(reponse)).toBe(APPLICATION);
  });

  it("erreur_avec_cors", async () => {
    // Les en-têtes propres à une fonction doivent accompagner la vraie réponse, pas seulement la requête préalable.
    const entetes = {
      "Access-Control-Expose-Headers": "Content-Disposition",
      "access-control-allow-origin": "*",
      "Access-Control-Allow-Headers": "x-autre",
    };
    const reponse = await avecCors({ contexte: "essai", siteUrl: APPLICATION, entetes }, () =>
      json({ error: "unauthorized" }, 401))(requete("POST"));
    expect(reponse.status).toBe(401);
    expect(await reponse.json()).toEqual({ error: "unauthorized" });
    expect(origineRenvoyee(reponse)).toBe(APPLICATION);
    expect(reponse.headers.get("Access-Control-Expose-Headers")).toBe("Content-Disposition");
    expect(reponse.headers.get("Access-Control-Allow-Headers")).toContain("authorization");
    expect(reponse.headers.get("Access-Control-Allow-Headers")).not.toContain("x-autre");
  });
});

describe("module partagé", () => {
  it("aucune_origine_ouverte", () => {
    const fautifs = fichiers.filter(([, source]) => source.includes("Access-Control-Allow-Origin")).map(([chemin]) => chemin);
    expect(fautifs).toEqual([MODULE_PARTAGE]);
    expect(sources[MODULE_PARTAGE]).not.toMatch(/Access-Control-Allow-Origin[^\n]*["'`]\*["'`]/);
  });

  it("module_partage_utilise_partout", () => {
    const fabriques = fichiers.filter(([, source]) => /function json\(|const json =/.test(source)).map(([chemin]) => chemin);
    expect(fabriques).toEqual([MODULE_PARTAGE]);

    const dossier = (chemin: string) => chemin.split("/")[3];
    const dossiers = [...new Set(fichiers.map(([chemin]) => dossier(chemin)))].filter((nom) => nom !== "_shared");
    expect(dossiers).toHaveLength(15);
    const sansImport = dossiers.filter((nom) =>
      !fichiers.some(([chemin, source]) => dossier(chemin) === nom && source.includes('from "../_shared/http.ts"')));
    expect(sansImport).toEqual([]);
  });

  it("codes_snake_case", () => {
    const codes = fichiers.flatMap(([, source]) => [...source.matchAll(/\{\s*error: "([^"\n]*)"/g)].map((m) => m[1]));
    expect(codes.length).toBeGreaterThan(20);
    expect(codes.filter((code) => !/^[a-z][a-z_]*$/.test(code))).toEqual([]);
  });
});

describe("jeton_vide_401", () => {
  const interdit = vi.fn((): never => {
    throw new Error("aucune dépendance ne doit être appelée");
  });
  beforeEach(() => {
    interdit.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => vi.restoreAllMocks());

  const paiement = { priceId: "price_test", siteUrl: APPLICATION, getUser: interdit, isParent: interdit };

  it.each<[string, string, (req: Request) => Promise<Response>]>([
    ["handleCreatePayment", "POST", (req) =>
      handleCreatePayment(req, { ...paiement, findCustomerId: interdit, createSession: interdit })],
    ["handleVerifyPayment", "POST", (req) =>
      handleVerifyPayment(req, {
        getUser: interdit,
        isParent: interdit,
        getFamily: interdit,
        listSessions: interdit,
        prixPlanFamille: "price_test",
        prixDesArticles: interdit,
        claim: interdit,
      })],
    ["handleRedeem", "POST", (req) => handleRedeem(req, { getUser: interdit, isParent: interdit, redeem: interdit })],
    ["handleDeleteAccount", "POST", (req) => handleDeleteAccount(req, interdit)],
    ["handleDeleteChildAccount", "POST", (req) => handleDeleteChildAccount(req, interdit)],
    ["handleDeleteFamily", "POST", (req) => handleDeleteFamily(req, interdit)],
    ["handleExportFamilyData", "GET", (req) => handleExportFamilyData(req, interdit)],
  ])("%s", async (_nom, methode, appeler) => {
    const reponse = await appeler(requete(methode, { Authorization: "Bearer" }));
    expect(reponse.status).toBe(401);
    expect(interdit).not.toHaveBeenCalled();
  });
});
