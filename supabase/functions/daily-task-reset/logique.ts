/**
 * Logique pure de la remise à zéro quotidienne (pénalités de retard), sans dépendance Deno,
 * pour être testée par Vitest. L'écriture et la déduction des points restent en base.
 */

import { FUSEAU_PAR_DEFAUT, dateDHierDansFuseau } from "../_shared/fuseau.ts";

/** Taux de conversion points -> argent utilisé quand le foyer n'a pas de réglage. */
export const TAUX_PAR_DEFAUT = 0.1;

export interface ModeleEnRetard {
  title: string;
  overdue_penalty_enabled: boolean | null;
  overdue_penalty_points: number | null;
}

export interface InstanceEnRetard {
  id: string;
  assigned_to_user_id: string;
  family_id: string;
  status: string;
  task_template: ModeleEnRetard | null;
}

export interface PenaliteRetard {
  task_instance_id: string;
  child_id: string;
  family_id: string;
  logged_by_parent_id: string;
  points_amount: number;
  wallet_amount: number;
  custom_title: string;
}

const estTexte = (v: unknown): v is string => typeof v === "string" && v.length > 0;

function normaliserModele(brut: unknown): ModeleEnRetard | null {
  // PostgREST renvoie un objet pour une relation « many-to-one », mais le typage de la requête peut l'annoncer en tableau.
  const m = Array.isArray(brut) ? brut[0] : brut;
  if (typeof m !== "object" || m === null) return null;
  const { title, overdue_penalty_enabled, overdue_penalty_points } = m as Record<string, unknown>;
  if (typeof title !== "string") return null;
  return {
    title,
    overdue_penalty_enabled: overdue_penalty_enabled === true,
    overdue_penalty_points: typeof overdue_penalty_points === "number" ? overdue_penalty_points : null,
  };
}

/**
 * Réduit la réponse brute de Supabase à la forme attendue, sans double cast : une ligne incomplète
 * est écartée plutôt que de produire une pénalité sur des identifiants invalides.
 */
export function normaliserInstances(brut: unknown): InstanceEnRetard[] {
  if (!Array.isArray(brut)) return [];
  const instances: InstanceEnRetard[] = [];
  for (const ligne of brut) {
    if (typeof ligne !== "object" || ligne === null) continue;
    const { id, assigned_to_user_id, family_id, status, task_template } = ligne as Record<string, unknown>;
    if (!estTexte(id) || !estTexte(assigned_to_user_id) || !estTexte(family_id) || !estTexte(status)) continue;
    instances.push({ id, assigned_to_user_id, family_id, status, task_template: normaliserModele(task_template) });
  }
  return instances;
}

export function calculerDeductionPortefeuille(pointsPenalite: number, taux: number): number {
  return Number((pointsPenalite * taux).toFixed(2));
}

/**
 * Ne retient que les instances dont le modèle prévoit une pénalité, dans un foyer qui a un parent
 * (colonne logged_by_parent_id obligatoire), une seule fois par instance. L'idempotence entre deux
 * exécutions est garantie par l'index unique de la base, pas par cette fonction.
 */
export function preparerPenalitesRetard(
  instances: InstanceEnRetard[],
  parentsParFoyer: Map<string, string>,
  tauxParFoyer: Map<string, number>,
): PenaliteRetard[] {
  const vues = new Set<string>();
  const penalites: PenaliteRetard[] = [];
  for (const instance of instances) {
    if (vues.has(instance.id)) continue;
    vues.add(instance.id);

    const modele = instance.task_template;
    const points = modele?.overdue_penalty_points ?? 0;
    if (!modele || !modele.overdue_penalty_enabled || points <= 0) continue;

    const parent = parentsParFoyer.get(instance.family_id);
    if (!parent) continue;

    const taux = tauxParFoyer.get(instance.family_id) ?? TAUX_PAR_DEFAUT;
    penalites.push({
      task_instance_id: instance.id,
      child_id: instance.assigned_to_user_id,
      family_id: instance.family_id,
      logged_by_parent_id: parent,
      points_amount: points,
      wallet_amount: calculerDeductionPortefeuille(points, taux),
      custom_title: modele.title,
    });
  }
  return penalites;
}

export interface ReglageFuseau {
  family_id: string;
  timezone: string | null;
}

/** « Hier » de chaque foyer, calculé dans son propre fuseau (repli sur le fuseau par défaut si absent ou invalide). */
export function calculerHierParFoyer(reglages: ReglageFuseau[], maintenant: Date): Map<string, string> {
  const hier = new Map<string, string>();
  for (const { family_id, timezone } of reglages) {
    hier.set(family_id, dateDHierDansFuseau(timezone, maintenant));
  }
  return hier;
}

/** Dates d'hier distinctes : une seule requête `.in("scheduled_for_date", …)` suffit pour tous les foyers. */
export function listerDatesDHierDistinctes(hierParFoyer: Map<string, string>, maintenant: Date): string[] {
  return Array.from(new Set([...hierParFoyer.values(), dateDHierDansFuseau(FUSEAU_PAR_DEFAUT, maintenant)]));
}

/**
 * Ne garde que les instances datées d'hier dans le fuseau de LEUR foyer : la requête groupée ramène aussi les
 * instances d'hier d'un autre fuseau, qui ne sont pas en retard pour leur foyer.
 */
export function conserverInstancesDHier<T extends { family_id: string; scheduled_for_date: string }>(
  instances: T[],
  hierParFoyer: Map<string, string>,
  maintenant: Date,
): T[] {
  const hierParDefaut = dateDHierDansFuseau(FUSEAU_PAR_DEFAUT, maintenant);
  return instances.filter((i) => i.scheduled_for_date === (hierParFoyer.get(i.family_id) ?? hierParDefaut));
}

/** Lecture minimale de family_settings : le client Supabase la satisfait, un double de test aussi. */
export interface SourceReglagesFuseau {
  from(table: "family_settings"): {
    select(colonnes: string): PromiseLike<{ data: unknown; error: { message: string } | null }>;
  };
}

/**
 * Lit les fuseaux de tous les foyers et calcule leur « hier ». En cas d'échec de lecture, la fonction lève :
 * un repli silencieux sur Europe/Paris ferait traiter, pour un foyer à l'ouest de l'UTC, des tâches encore
 * datées d'aujourd'hui localement, et leur appliquerait une pénalité prématurée. L'appelant doit donc l'exécuter
 * avant toute écriture.
 */
export async function lireHierParFoyer(source: SourceReglagesFuseau, maintenant: Date): Promise<Map<string, string>> {
  const { data, error } = await source.from("family_settings").select("family_id, timezone");
  if (error) throw new Error(`Lecture des fuseaux des foyers impossible : ${error.message}`);
  if (!Array.isArray(data)) throw new Error("Lecture des fuseaux des foyers impossible : réponse inattendue");
  const reglages: ReglageFuseau[] = [];
  for (const ligne of data) {
    if (typeof ligne !== "object" || ligne === null) continue;
    const { family_id, timezone } = ligne as Record<string, unknown>;
    if (typeof family_id !== "string" || family_id.length === 0) continue;
    reglages.push({ family_id, timezone: typeof timezone === "string" ? timezone : null });
  }
  return calculerHierParFoyer(reglages, maintenant);
}
