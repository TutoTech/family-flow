/**
 * Contrôle d'appel partagé par les Edge Functions réservées à l'ordonnanceur (sans dépendance Deno,
 * pour être testé par Vitest).
 */

/** Vérifie que l'appel porte la clé service_role (seuls pg_cron et l'administrateur la détiennent). */
export function estAppelServiceRole(entete: string | null, cleServiceRole: string | undefined): boolean {
  if (!cleServiceRole || !entete) return false;
  return entete === `Bearer ${cleServiceRole}`;
}
