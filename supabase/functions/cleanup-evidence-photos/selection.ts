/**
 * Logique pure de la purge des photos de preuve, sans dépendance Deno, pour être testée par Vitest.
 */

/** Préfixe des avatars, longtemps stockés dans le même bucket : la purge ne doit jamais y toucher. */
export const PREFIXE_AVATARS = "avatars/";

export interface PhotoExpiree {
  id: string;
  storage_key: string | null;
  task_instance_id: string | null;
  family_id: string | null;
}

export interface Tri {
  /** Photos dont le fichier peut être supprimé, avec la clé normalisée à passer à l'API Storage. */
  fichiers: { id: string; cle: string }[];
  /** Lignes à clé invalide ou étrangère à leur tâche : on efface la ligne, jamais un fichier. */
  lignesSeules: string[];
}

/**
 * Normalise une clé comme le fait l'API Storage (« / » initiaux retirés) et refuse tout chemin ambigu.
 * Sans cela, « /avatars/x » passerait le filtre du préfixe puis supprimerait « avatars/x ».
 */
export function cleNormalisee(cle: string | null): string | null {
  if (typeof cle !== "string") return null;
  const k = cle.trim().replace(/^\/+/, "");
  if (!k || k.includes("\\") || k.includes("//")) return null;
  if (k.split("/").some((segment) => segment === "." || segment === "..")) return null;
  return k;
}

/**
 * Une photo n'est supprimable que si sa clé est rangée sous le dossier de sa propre tâche,
 * `<family_id>/<task_instance_id>/…`, comme l'écrit l'application. Une ligne qui pointe ailleurs
 * (autre foyer, avatar, chemin forgé) ne doit jamais faire supprimer le fichier visé.
 */
export function trierPhotos(photos: PhotoExpiree[]): Tri {
  const tri: Tri = { fichiers: [], lignesSeules: [] };
  for (const p of photos) {
    const cle = cleNormalisee(p.storage_key);
    const dossier = p.family_id && p.task_instance_id ? `${p.family_id}/${p.task_instance_id}/` : null;
    if (cle && dossier && cle.startsWith(dossier) && !cle.startsWith(PREFIXE_AVATARS)) {
      tri.fichiers.push({ id: p.id, cle });
    } else {
      tri.lignesSeules.push(p.id);
    }
  }
  return tri;
}

const UUID = "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}";
/** Gabarit d'écriture de l'application : <family_id>/<task_instance_id>/<fichier>, tous deux UUID. */
const GABARIT_ORPHELIN = new RegExp(`^${UUID}/${UUID}/[^/]+$`, "i");

/**
 * Orphelins proposés par la base (list_orphan_evidence_objects) : seuls comptent les objets du gabarit
 * exact `<uuid foyer>/<uuid tâche>/<fichier>`. Un ancien avatar (bucket task-evidence), un chemin court
 * ou forgé n'est jamais supprimé par cette passe ; le filtre est refait ici pour ne jamais faire confiance
 * au seul SQL (défense en profondeur, testé par Vitest).
 */
export function trierOrphelins(noms: (string | null | undefined)[]): string[] {
  const retenus: string[] = [];
  for (const brut of noms) {
    const cle = cleNormalisee(brut ?? null);
    if (cle && !cle.startsWith(PREFIXE_AVATARS) && GABARIT_ORPHELIN.test(cle)) {
      retenus.push(cle);
    }
  }
  return retenus;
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

/** Implémentation unique partagée avec les autres tâches planifiées : deux copies finiraient par diverger. */
export { estAppelServiceRole } from "../_shared/serviceRole.ts";
