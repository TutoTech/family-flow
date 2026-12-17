/**
 * Logique pure de la remise à zéro quotidienne (pénalités de retard), sans dépendance Deno,
 * pour être testée par Vitest. L'écriture et la déduction des points restent en base.
 */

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
