import { describe, it, expect } from "vitest";
import { exigerVariablesSupabase, variablesSupabaseManquantes } from "./supabaseEnv";

const COMPLET = {
  VITE_SUPABASE_URL: "https://supabase.example.org",
  VITE_SUPABASE_PUBLISHABLE_KEY: "cle-anonyme",
};

describe("variablesSupabaseManquantes", () => {
  it("ne signale rien quand tout est renseigné", () => {
    expect(variablesSupabaseManquantes(COMPLET)).toEqual([]);
  });

  it("signale les variables absentes, vides ou faites d'espaces", () => {
    expect(variablesSupabaseManquantes({})).toEqual([
      "VITE_SUPABASE_URL",
      "VITE_SUPABASE_PUBLISHABLE_KEY",
    ]);
    expect(
      variablesSupabaseManquantes({ VITE_SUPABASE_URL: "  ", VITE_SUPABASE_PUBLISHABLE_KEY: "cle" })
    ).toEqual(["VITE_SUPABASE_URL"]);
  });
});

describe("exigerVariablesSupabase", () => {
  it("laisse passer une configuration complète", () => {
    expect(() => exigerVariablesSupabase(COMPLET)).not.toThrow();
  });

  it("fait échouer la construction en nommant la variable manquante", () => {
    expect(() =>
      exigerVariablesSupabase({ VITE_SUPABASE_URL: "https://supabase.example.org" })
    ).toThrow(/VITE_SUPABASE_PUBLISHABLE_KEY/);
  });
});
