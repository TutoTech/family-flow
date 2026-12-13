import { describe, it, expect } from "vitest";
import {
  enLots,
  estAppelServiceRole,
  photosSupprimables,
} from "../../supabase/functions/cleanup-evidence-photos/selection";

describe("purge des photos de preuve (Edge Function cleanup-evidence-photos)", () => {
  it("ne touche jamais au préfixe avatars/ ni aux clés vides", () => {
    const photos = [
      { id: "1", storage_key: "famille/tache/photo.jpg" },
      { id: "2", storage_key: "avatars/utilisateur.png" },
      { id: "3", storage_key: null },
      { id: "4", storage_key: "  " },
    ];
    expect(photosSupprimables(photos)).toEqual([{ id: "1", storage_key: "famille/tache/photo.jpg" }]);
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
