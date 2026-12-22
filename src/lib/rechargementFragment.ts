/**
 * Récupération après un échec de chargement de fragment (code-splitting).
 *
 * Après un déploiement, un onglet resté ouvert référence encore les anciens
 * fragments `assets/<Page>-<hash>.js`, qui n'existent plus sur le serveur :
 * l'import() de la page échoue. Recharger la page récupère le nouvel index et
 * les nouveaux fragments. La garde en sessionStorage empêche une boucle de
 * rechargements si l'échec persiste (réseau coupé, fragment réellement absent).
 */

export const CLE_RECHARGEMENT_FRAGMENT = "sr-rechargement-fragment";
export const DELAI_GARDE_RECHARGEMENT_MS = 60_000;

/** Messages des navigateurs (Chrome, Firefox, Safari) et de Vite quand un import() échoue. */
const MOTIF_ERREUR_FRAGMENT =
  /Failed to fetch dynamically imported module|error loading dynamically imported module|Importing a module script failed|Unable to preload CSS/i;

export function estErreurChargementFragment(erreur: unknown): boolean {
  return erreur instanceof Error && MOTIF_ERREUR_FRAGMENT.test(erreur.message);
}

/**
 * Recharge la page au plus une fois par fenêtre de DELAI_GARDE_RECHARGEMENT_MS.
 * Renvoie true si le rechargement a été lancé. Si le stockage est indisponible
 * (navigation privée stricte, quota plein), on ne recharge pas : sans garde,
 * un rechargement automatique pourrait boucler indéfiniment.
 */
export function tenterRechargementUnique(
  stockage: Pick<Storage, "getItem" | "setItem">,
  maintenant: number,
  recharger: () => void,
): boolean {
  try {
    const brut = stockage.getItem(CLE_RECHARGEMENT_FRAGMENT);
    const dernier = Number(brut);
    if (brut !== null && Number.isFinite(dernier) && maintenant - dernier < DELAI_GARDE_RECHARGEMENT_MS) {
      return false;
    }
    stockage.setItem(CLE_RECHARGEMENT_FRAGMENT, String(maintenant));
  } catch {
    return false;
  }
  recharger();
  return true;
}
