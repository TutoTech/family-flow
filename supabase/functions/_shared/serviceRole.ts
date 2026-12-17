/**
 * Contrôle d'appel partagé par les Edge Functions réservées à l'ordonnanceur (sans dépendance Deno,
 * pour être testé par Vitest).
 */

/**
 * Vérifie que l'appel porte la clé service_role (seuls pg_cron et l'administrateur la détiennent).
 * Comparaison sans sortie anticipée sur le premier caractère différent, pour ne pas révéler la clé par le temps de réponse.
 */
export function estAppelServiceRole(entete: string | null, cleServiceRole: string | undefined): boolean {
  if (!cleServiceRole || !entete) return false;
  const attendu = `Bearer ${cleServiceRole}`;
  if (entete.length !== attendu.length) return false;
  let ecart = 0;
  for (let i = 0; i < attendu.length; i++) {
    ecart |= entete.charCodeAt(i) ^ attendu.charCodeAt(i);
  }
  return ecart === 0;
}
