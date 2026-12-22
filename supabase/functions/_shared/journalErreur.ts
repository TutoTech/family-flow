/**
 * Journal d'erreur sans donnée personnelle (sans dépendance Deno, pour être testé partout).
 */

const CHAMPS_TECHNIQUES = ["type", "code", "requestId"] as const;

/**
 * Journal d'erreur sans donnée personnelle : le message d'une erreur Stripe ou PostgREST peut reprendre les paramètres
 * envoyés (adresse e-mail). On ne garde que les identifiants techniques utiles au support.
 */
export function journaliserErreur(contexte: string, erreur: unknown): void {
  const champs: Record<string, string> = {};
  try {
    if (typeof erreur === "object" && erreur !== null) {
      const source = erreur as Record<string, unknown>;
      for (const cle of CHAMPS_TECHNIQUES) {
        const valeur = source[cle];
        if (typeof valeur === "string" && valeur.length > 0) champs[cle] = valeur;
      }
    }
  } catch {
    // Un accesseur qui lève ne doit ni masquer l'erreur d'origine ni faire fuiter de champ partiel.
    console.error(contexte);
    return;
  }
  if (Object.keys(champs).length > 0) console.error(contexte, champs);
  else console.error(contexte);
}
