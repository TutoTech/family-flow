import { afterEach, describe, expect, it, vi } from "vitest";
import { avecCors, extraireJeton } from "../../supabase/functions/_shared/http";

const sources = import.meta.glob<string>("/supabase/functions/*/*.ts", { query: "?raw", import: "default", eager: true });

const requete = (method: string, authorization?: string) =>
  new Request("http://localhost/fonction", { method, headers: authorization ? { Authorization: authorization } : {} });

describe("_shared/http", () => {
  afterEach(() => vi.restoreAllMocks());

  it("exception_masquee", async () => {
    const journal = vi.spyOn(console, "error").mockImplementation(() => {});
    const reponse = await avecCors({ contexte: "essai", siteUrl: "https://app.example.test" }, () => {
      throw new Error("DETAIL_INTERNE");
    })(requete("POST"));
    expect(reponse.status).toBe(500);
    expect(await reponse.json()).toEqual({ error: "internal_error" });
    expect(reponse.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.test");
    expect(journal.mock.calls[0][0]).toBe("essai : exception");
  });

  it("preflight", async () => {
    const gestionnaire = vi.fn(() => new Response("appelé"));
    const reponse = await avecCors({ contexte: "essai", siteUrl: "https://app.example.test" }, gestionnaire)(requete("OPTIONS"));
    expect(reponse.status).toBe(200);
    expect(reponse.headers.get("Access-Control-Allow-Origin")).toBe("https://app.example.test");
    const attendus = "authorization x-client-info apikey content-type x-supabase-client-platform " +
      "x-supabase-client-platform-version x-supabase-client-runtime x-supabase-client-runtime-version";
    expect(reponse.headers.get("Access-Control-Allow-Headers")?.split(", ")).toEqual(attendus.split(" "));
    expect(gestionnaire).not.toHaveBeenCalled();
  });

  it("extraire_jeton", () => {
    for (const entete of [undefined, "Bearer", "Basic abc", "Bearer a b"]) {
      expect(extraireJeton(requete("POST", entete))).toBeNull();
    }
    expect(extraireJeton(requete("POST", "bearer abc"))).toBe("abc");
  });

  it("aucun_message_interne_renvoye", () => {
    const fichiers = Object.entries(sources).filter(([chemin]) => !chemin.endsWith(".test.ts"));
    expect(fichiers.length).toBeGreaterThan(15);
    const fautifs = fichiers.flatMap(([chemin, source]) =>
      [...source.matchAll(/(?:\bjson|JSON\.stringify)\([^;]*?\.message/g)].map(() => chemin),
    );
    expect(fautifs).toEqual([]);
  });
});
