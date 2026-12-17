/**
 * Fuseau horaire du foyer côté client : jour courant et heures d'échéance.
 * Le calcul vit dans un module sans dépendance partagé avec les Edge Functions, pour qu'une seule règle serve
 * à la base, aux rappels, à la remise à zéro quotidienne et à l'interface.
 */
import {
  FUSEAU_PAR_DEFAUT,
  dateDuJourDansFuseau,
  estFuseauValide,
  formaterHeureDansFuseau,
} from "../../supabase/functions/_shared/fuseau.ts";

export const DEFAULT_TIMEZONE = FUSEAU_PAR_DEFAUT;
export { estFuseauValide as isValidTimezone };

/** Date `YYYY-MM-DD` du jour dans le fuseau du foyer (repli sur Europe/Paris si absent ou invalide). */
export function getTodayInTimezone(timeZone?: string | null, now: Date = new Date()): string {
  return dateDuJourDansFuseau(timeZone, now);
}

/** Heure `HH:mm` d'un instant ISO dans le fuseau du foyer. */
export function formatTimeInTimezone(isoDate: string, timeZone?: string | null, locale?: string): string {
  return formaterHeureDansFuseau(isoDate, timeZone, locale);
}

/** Fuseaux proposés en tête de liste, pour ne pas obliger à parcourir toute la liste IANA. */
const COMMON_TIMEZONES = [
  "Europe/Paris",
  "Europe/Brussels",
  "Europe/Zurich",
  "Europe/London",
  "America/Montreal",
  "America/New_York",
  "America/Martinique",
  "America/Guadeloupe",
  "Indian/Reunion",
  "Pacific/Noumea",
  "Pacific/Tahiti",
  "Africa/Casablanca",
  "Africa/Dakar",
  "UTC",
];

/** Fuseaux IANA reconnus par le navigateur ; liste de repli si `Intl.supportedValuesOf` est absent. */
export function getSupportedTimezones(): string[] {
  // Intl.supportedValuesOf date d'ES2022, au-delà de la bibliothèque TypeScript du projet : on le détecte et on valide
  // son résultat sans assertion de type.
  let tous: string[] = [];
  const lister: unknown = "supportedValuesOf" in Intl ? Intl.supportedValuesOf : undefined;
  if (typeof lister === "function") {
    try {
      const valeurs: unknown = lister.call(Intl, "timeZone");
      if (Array.isArray(valeurs)) tous = valeurs.filter((v): v is string => typeof v === "string");
    } catch {
      tous = [];
    }
  }
  const communs = COMMON_TIMEZONES.filter((fuseau) => estFuseauValide(fuseau));
  const reste = tous.filter((fuseau) => !communs.includes(fuseau));
  return [...communs, ...reste];
}
