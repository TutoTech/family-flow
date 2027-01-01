// Réponses HTTP partagées par les Edge Functions. Sans dépendance Deno ni import distant, pour être testé par Vitest.
import { journaliserErreur } from "./journalErreur.ts";
import { analyserOrigine } from "./origine.ts";

const ENTETES_AUTORISES =
  "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version";

export type Gestionnaire = (req: Request) => Response | Promise<Response>;

/** Réponse JSON, sans en-tête CORS. */
export function json(corps: unknown, status = 200, entetes: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(corps), { status, headers: { "Content-Type": "application/json", ...entetes } });
}

/** Jeton de « Bearer <jeton> » (casse du schéma ignorée), ou null si absent, vide ou mal formé. */
export function extraireJeton(req: Request): string | null {
  return req.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1] ?? null;
}

/** Réserve le détail au journal serveur : le client ne reçoit qu'un code stable. */
export function erreurInterne(contexte: string, erreur: unknown, code = "internal_error"): Response {
  journaliserErreur(contexte, erreur);
  return json({ error: code }, 500);
}

export interface OptionsCors {
  contexte: string;
  /** PUBLIC_SITE_URL. Clé obligatoire : un oubli doit échouer au typage, pas retomber sur la production. */
  siteUrl: string | undefined;
  /** En-têtes propres à la fonction, ajoutés à toutes les réponses. */
  entetes?: Record<string, string>;
}

/** Répond à la requête préalable du navigateur, ajoute les en-têtes CORS et masque toute exception. */
export function avecCors({ contexte, siteUrl, entetes }: OptionsCors, gestionnaire: Gestionnaire): Gestionnaire {
  // L'origine vient de la seule configuration : l'en-tête Origin, choisi par l'appelant, n'est jamais lu.
  const { origine, probleme } = analyserOrigine(siteUrl);
  if (probleme) console.error(`${contexte} : PUBLIC_SITE_URL ${probleme}, origine CORS par défaut`);
  // Posés après ceux de la fonction (noms insensibles à la casse) : elle ne peut pas rouvrir le CORS.
  const entetesCors = new Headers(entetes);
  entetesCors.set("Access-Control-Allow-Origin", origine);
  entetesCors.set("Access-Control-Allow-Headers", ENTETES_AUTORISES);

  return async (req) => {
    let reponse: Response;
    try {
      reponse = req.method === "OPTIONS" ? new Response("ok") : await gestionnaire(req);
    } catch (erreur) {
      reponse = erreurInterne(`${contexte} : exception`, erreur);
    }
    // Copie : les en-têtes d'une réponse reçue telle quelle peuvent être immuables.
    const headers = new Headers(reponse.headers);
    entetesCors.forEach((valeur, nom) => headers.set(nom, valeur));
    return new Response(reponse.body, { status: reponse.status, headers });
  };
}
