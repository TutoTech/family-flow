// Réponses HTTP partagées par les Edge Functions. Sans dépendance Deno ni import distant, pour être testé par Vitest.
import { journaliserErreur } from "./journalErreur.ts";

const ENTETES_CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
};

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

/** Répond à la requête préalable du navigateur, ajoute les en-têtes CORS et masque toute exception. */
export function avecCors({ contexte }: { contexte: string }, gestionnaire: Gestionnaire): Gestionnaire {
  return async (req) => {
    let reponse: Response;
    try {
      reponse = req.method === "OPTIONS" ? new Response("ok") : await gestionnaire(req);
    } catch (erreur) {
      reponse = erreurInterne(`${contexte} : exception`, erreur);
    }
    // Copie : les en-têtes d'une réponse reçue telle quelle peuvent être immuables.
    const headers = new Headers(reponse.headers);
    for (const [nom, valeur] of Object.entries(ENTETES_CORS)) headers.set(nom, valeur);
    return new Response(reponse.body, { status: reponse.status, headers });
  };
}
