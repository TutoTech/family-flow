/**
 * Logique pure de la purge des photos de preuve, sans dépendance Deno, pour être testée par Vitest.
 */

/** Préfixe des avatars, stockés dans le même bucket : la purge ne doit jamais y toucher. */
export const PREFIXE_AVATARS = "avatars/";

export interface PhotoExpiree {
  id: string;
  storage_key: string | null;
}

/** Garde les photos supprimables : clé présente et hors du préfixe des avatars. */
export function photosSupprimables(photos: PhotoExpiree[]): { id: string; storage_key: string }[] {
  return photos.filter(
    (p): p is { id: string; storage_key: string } =>
      typeof p.storage_key === "string" &&
      p.storage_key.trim() !== "" &&
      !p.storage_key.startsWith(PREFIXE_AVATARS)
  );
}

/** Découpe une liste en lots (l'API Storage et les filtres « in » de PostgREST ont des limites de taille). */
export function enLots<T>(elements: T[], taille: number): T[][] {
  if (taille < 1) throw new Error("taille de lot invalide");
  const lots: T[][] = [];
  for (let i = 0; i < elements.length; i += taille) {
    lots.push(elements.slice(i, i + taille));
  }
  return lots;
}

/** Vérifie que l'appel porte la clé service_role (seuls pg_cron et l'administrateur la détiennent). */
export function estAppelServiceRole(entete: string | null, cleServiceRole: string | undefined): boolean {
  if (!cleServiceRole || !entete) return false;
  return entete === `Bearer ${cleServiceRole}`;
}
