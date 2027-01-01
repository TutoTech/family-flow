// Origine publique de l'application, partagée par le CORS et les adresses de retour Stripe. Module pur, sans journal.

/** Origine de repli : constante publique, jamais fournie par l'appelant. */
export const ORIGINE_PAR_DEFAUT = "https://stop-repeat.tutotech.org";

/** Origine de PUBLIC_SITE_URL (https, ou http en local), sinon la production avec la raison du repli. */
export function analyserOrigine(siteUrl: string | undefined): { origine: string; probleme: "absent" | "invalide" | null } {
  const repli = (probleme: "absent" | "invalide") => ({ origine: ORIGINE_PAR_DEFAUT, probleme });
  const valeur = siteUrl?.trim();
  if (!valeur) return repli("absent");
  let url: URL;
  try {
    url = new URL(valeur);
  } catch {
    return repli("invalide");
  }
  const local = url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1");
  if (url.protocol !== "https:" && !local) return repli("invalide");
  return { origine: url.origin, probleme: null };
}
