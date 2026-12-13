import { describe, it, expect } from "vitest";
import {
  cleNormalisee,
  enLots,
  estAppelServiceRole,
  trierPhotos,
} from "../../supabase/functions/cleanup-evidence-photos/selection";

const F = "famille-1";
const T = "tache-1";
const photo = (id: string, storage_key: string | null, family_id: string | null = F, task_instance_id: string | null = T) => ({
  id,
  storage_key,
  family_id,
  task_instance_id,
});

describe("purge des photos de preuve (Edge Function cleanup-evidence-photos)", () => {
  it("supprime le fichier rangé sous le dossier de sa tâche", () => {
    expect(trierPhotos([photo("1", `${F}/${T}/123.jpg`)])).toEqual({
      fichiers: [{ id: "1", cle: `${F}/${T}/123.jpg` }],
      lignesSeules: [],
    });
  });

  it("normalise la clé comme l'API Storage avant de la contrôler", () => {
    expect(cleNormalisee(`//${F}/${T}/a.jpg`)).toBe(`${F}/${T}/a.jpg`);
    expect(cleNormalisee("/avatars/u.png")).toBe("avatars/u.png");
    expect(cleNormalisee(`${F}/${T}/../../avatars/u.png`)).toBeNull();
    expect(cleNormalisee(`${F}//${T}/a.jpg`)).toBeNull();
    expect(cleNormalisee("  ")).toBeNull();
    expect(cleNormalisee(null)).toBeNull();
  });

  it("n'efface que la ligne quand la clé vise un avatar, un autre foyer ou un chemin forgé", () => {
    const tri = trierPhotos([
      photo("a", "/avatars/utilisateur.png"),
      photo("b", "avatars/utilisateur.png"),
      photo("c", `autre-famille/${T}/x.jpg`),
      photo("d", `${F}/autre-tache/x.jpg`),
      photo("e", `${F}/${T}/../../autre-famille/t/x.jpg`),
      photo("f", null),
      photo("g", `${F}/${T}/x.jpg`, null),
    ]);
    expect(tri.fichiers).toEqual([]);
    expect(tri.lignesSeules).toEqual(["a", "b", "c", "d", "e", "f", "g"]);
  });

  it("découpe en lots de taille fixe", () => {
    expect(enLots([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(enLots([], 100)).toEqual([]);
    expect(() => enLots([1], 0)).toThrow();
  });

  it("n'accepte que la clé service_role", () => {
    expect(estAppelServiceRole("Bearer secret", "secret")).toBe(true);
    expect(estAppelServiceRole("Bearer anon", "secret")).toBe(false);
    expect(estAppelServiceRole(null, "secret")).toBe(false);
    expect(estAppelServiceRole("Bearer ", undefined)).toBe(false);
    expect(estAppelServiceRole("Bearer undefined", undefined)).toBe(false);
  });
});
