/**
 * Contrôle des variables Supabase exigées au moment de la construction.
 *
 * Les valeurs `VITE_*` sont figées dans le JavaScript par Vite : si l'une manque, le site se construit
 * quand même mais ne parle à aucun backend. Il y avait autrefois des valeurs de repli vers l'ancien backend
 * Lovable ; elles ont masqué l'absence des variables du 2026-11-09 au 2026-12-12 (issue #53). On préfère donc
 * faire échouer la construction.
 *
 * Ce module est importé par `vite.config.ts` : il ne doit dépendre ni du navigateur ni de Vite.
 */

export const VARIABLES_SUPABASE_REQUISES = [
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
] as const;

/** Renvoie les noms des variables requises absentes ou vides (espaces seuls compris). */
export function variablesSupabaseManquantes(env: Record<string, string | undefined>): string[] {
  return VARIABLES_SUPABASE_REQUISES.filter((nom) => !env[nom]?.trim());
}

/** Lève une erreur explicite si une variable requise manque. */
export function exigerVariablesSupabase(env: Record<string, string | undefined>): void {
  const manquantes = variablesSupabaseManquantes(env);
  if (manquantes.length > 0) {
    throw new Error(
      `Variable(s) d'environnement manquante(s) : ${manquantes.join(", ")}. ` +
        "Renseignez-les dans .env (développement) ou dans les variables GitHub Actions (image de production)."
    );
  }
}
