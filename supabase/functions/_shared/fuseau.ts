/**
 * Calculs de dates dans le fuseau horaire du foyer, sans dépendance : utilisable sous Deno (Edge Functions) et
 * sous Vite/Vitest (src/lib/timezone.ts le réexporte). Le « jour » d'un foyer ne se déduit jamais de l'UTC.
 */

/** Fuseau retenu quand le foyer n'en a pas, ou quand sa valeur n'est pas reconnue par le moteur JS. */
export const FUSEAU_PAR_DEFAUT = "Europe/Paris";

/** Vrai si le moteur JS reconnaît ce nom de fuseau IANA. */
export function estFuseauValide(fuseau: unknown): fuseau is string {
  if (typeof fuseau !== "string" || fuseau.length === 0) return false;
  try {
    new Intl.DateTimeFormat("en-CA", { timeZone: fuseau });
    return true;
  } catch {
    return false;
  }
}

/** Retourne le fuseau demandé s'il est valide, sinon le fuseau par défaut (jamais d'exception). */
export function resoudreFuseau(fuseau?: string | null): string {
  return estFuseauValide(fuseau) ? fuseau : FUSEAU_PAR_DEFAUT;
}

/** Date calendaire `YYYY-MM-DD` de l'instant `maintenant` dans le fuseau donné. */
export function dateDuJourDansFuseau(fuseau?: string | null, maintenant: Date = new Date()): string {
  const parties = new Intl.DateTimeFormat("en-CA", {
    timeZone: resoudreFuseau(fuseau),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(maintenant);
  const valeur = (type: string) => parties.find((p) => p.type === type)?.value ?? "";
  return `${valeur("year")}-${valeur("month")}-${valeur("day")}`;
}

/** Date calendaire `YYYY-MM-DD` de la veille locale (calcul sur le calendrier, insensible aux changements d'heure). */
export function dateDHierDansFuseau(fuseau?: string | null, maintenant: Date = new Date()): string {
  const [annee, mois, jour] = dateDuJourDansFuseau(fuseau, maintenant).split("-").map(Number);
  return new Date(Date.UTC(annee, mois - 1, jour - 1)).toISOString().slice(0, 10);
}

/** Heure `HH:mm` (24 h) d'un instant ISO dans le fuseau donné. */
export function formaterHeureDansFuseau(instantIso: string, fuseau?: string | null, locale = "fr-FR"): string {
  return new Date(instantIso).toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZone: resoudreFuseau(fuseau),
  });
}
