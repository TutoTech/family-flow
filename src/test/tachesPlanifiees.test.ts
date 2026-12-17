import { describe, it, expect } from "vitest";
import { estAppelServiceRole } from "../../supabase/functions/_shared/serviceRole";
import { estAppelServiceRole as reexport } from "../../supabase/functions/cleanup-evidence-photos/selection";
import {
  calculerDeductionPortefeuille,
  normaliserInstances,
  preparerPenalitesRetard,
  type InstanceEnRetard,
} from "../../supabase/functions/daily-task-reset/logique";

const SECRET = "secret-srv";

describe("contrôle d'appel des tâches planifiées", () => {
  it("accepte la clé service_role et refuse l'absence d'en-tête ou la clé anonyme", () => {
    expect(estAppelServiceRole(`Bearer ${SECRET}`, SECRET)).toBe(true);
    expect(estAppelServiceRole(null, SECRET)).toBe(false);
    expect(estAppelServiceRole("Bearer anon", SECRET)).toBe(false);
  });

  it("refuse un en-tête Authorization vide ou mal formé", () => {
    for (const entete of ["", "Bearer ", `Token ${SECRET}`, "Bearer undefined"]) {
      expect(estAppelServiceRole(entete, SECRET)).toBe(false);
    }
  });

  it("refuse tout appel lorsque le secret service_role est absent ou vide", () => {
    expect(estAppelServiceRole("Bearer secret", undefined)).toBe(false);
    expect(estAppelServiceRole("Bearer undefined", undefined)).toBe(false);
    expect(estAppelServiceRole("Bearer ", "")).toBe(false);
  });

  it("garde une implémentation unique réexportée par la purge des photos", () => {
    expect(reexport).toBe(estAppelServiceRole);
  });
});

const instance = (id: string, surcharge: Partial<InstanceEnRetard> = {}): InstanceEnRetard => ({
  id,
  assigned_to_user_id: "enfant-1",
  family_id: "foyer-1",
  status: "late",
  task_template: { title: "Ranger", overdue_penalty_enabled: true, overdue_penalty_points: 10 },
  ...surcharge,
});

describe("préparation des pénalités de retard", () => {
  it("convertit les points en argent avec deux décimales", () => {
    expect(calculerDeductionPortefeuille(10, 0.1)).toBe(1);
    expect(calculerDeductionPortefeuille(7, 0.15)).toBe(1.05);
  });

  it("prépare les pénalités éligibles avec déduplication par instance", () => {
    const parents = new Map([["foyer-1", "parent-1"]]);
    const taux = new Map([["foyer-1", 0.1]]);
    const resultat = preparerPenalitesRetard(
      [
        instance("i1"),
        instance("i1"),
        instance("i2", { task_template: { title: "Lire", overdue_penalty_enabled: false, overdue_penalty_points: 10 } }),
        instance("i3", { task_template: { title: "Lire", overdue_penalty_enabled: true, overdue_penalty_points: 0 } }),
        instance("i4", { task_template: null }),
        instance("i5", { family_id: "foyer-sans-parent" }),
      ],
      parents,
      taux,
    );
    expect(resultat).toEqual([
      {
        task_instance_id: "i1",
        child_id: "enfant-1",
        family_id: "foyer-1",
        logged_by_parent_id: "parent-1",
        points_amount: 10,
        wallet_amount: 1,
        custom_title: "Ranger",
      },
    ]);
  });

  it("applique le taux par défaut de 0,1 quand le foyer n'en a pas", () => {
    const [p] = preparerPenalitesRetard([instance("i1")], new Map([["foyer-1", "parent-1"]]), new Map());
    expect(p.wallet_amount).toBe(1);
  });
});

describe("normalisation de la réponse Supabase", () => {
  const ligne = {
    id: "i1",
    assigned_to_user_id: "enfant-1",
    family_id: "foyer-1",
    status: "pending",
    task_template: { title: "Ranger", overdue_penalty_enabled: true, overdue_penalty_points: 10 },
  };

  it("accepte le modèle sous forme d'objet ou de tableau à un élément", () => {
    expect(normaliserInstances([ligne])[0].task_template?.title).toBe("Ranger");
    expect(normaliserInstances([{ ...ligne, task_template: [ligne.task_template] }])[0].task_template?.title).toBe("Ranger");
  });

  it("écarte les lignes dont la forme est invalide et tolère l'absence de données", () => {
    expect(normaliserInstances(null)).toEqual([]);
    expect(normaliserInstances([{ ...ligne, id: 42 }, "x", null, { ...ligne, family_id: undefined }])).toEqual([]);
  });

  it("traite un modèle absent ou mal formé comme sans pénalité", () => {
    expect(normaliserInstances([{ ...ligne, task_template: null }])[0].task_template).toBeNull();
    expect(normaliserInstances([{ ...ligne, task_template: { title: 3 } }])[0].task_template).toBeNull();
  });
});
