import { FunctionsHttpError } from "@supabase/supabase-js";

/**
 * Code métier ({ "error": "<code>" }) renvoyé par une Edge Function avec un statut non 2xx.
 * Dans ce cas, functions.invoke ne fournit pas de data : le corps n'est lisible que dans la Response
 * portée par error.context. Renvoie undefined pour toute autre erreur ou un corps inexploitable.
 */
export async function lireCodeErreurFonction(error: unknown): Promise<string | undefined> {
  if (!(error instanceof FunctionsHttpError)) return undefined;
  try {
    const corps: unknown = await (error.context as Response).clone().json();
    if (typeof corps === "object" && corps !== null && "error" in corps) {
      const code = (corps as { error: unknown }).error;
      if (typeof code === "string" && code) return code;
    }
  } catch {
    // Corps absent ou non JSON : l'appelant garde le message de l'erreur d'origine.
  }
  return undefined;
}
