import { describe, expect, it, vi } from "vitest";
import {
  CLE_RECHARGEMENT_FRAGMENT,
  estErreurChargementFragment,
  tenterRechargementUnique,
} from "@/lib/rechargementFragment";

/** Stockage en mémoire conforme à la partie de l'API Storage utilisée par la garde. */
function creerStockage(valeurInitiale?: string): Pick<Storage, "getItem" | "setItem"> & {
  valeurs: Map<string, string>;
} {
  const valeurs = new Map<string, string>();
  if (valeurInitiale !== undefined) valeurs.set(CLE_RECHARGEMENT_FRAGMENT, valeurInitiale);
  return {
    valeurs,
    getItem: (cle) => valeurs.get(cle) ?? null,
    setItem: (cle, valeur) => {
      valeurs.set(cle, valeur);
    },
  };
}

describe("estErreurChargementFragment", () => {
  it.each<[string, unknown, boolean]>([
    ["Chrome", new TypeError("Failed to fetch dynamically imported module: /assets/A.js"), true],
    ["Firefox", new TypeError("error loading dynamically imported module: /assets/A.js"), true],
    ["Safari", new TypeError("Importing a module script failed."), true],
    ["Vite (CSS)", new Error("Unable to preload CSS for /assets/A.css"), true],
    ["erreur ordinaire", new Error("boom"), false],
    ["chaîne, pas une Error", "Failed to fetch dynamically imported module", false],
    ["null", null, false],
    ["undefined", undefined, false],
  ])("detection_erreur_fragment : %s", (_cas, erreur, attendu) => {
    expect(estErreurChargementFragment(erreur)).toBe(attendu);
  });
});

describe("tenterRechargementUnique", () => {
  it("garde_absente_autorise_rechargement : recharge et mémorise l'horodatage", () => {
    const stockage = creerStockage();
    const recharger = vi.fn();
    expect(tenterRechargementUnique(stockage, 200_000, recharger)).toBe(true);
    expect(recharger).toHaveBeenCalledTimes(1);
    expect(stockage.valeurs.get(CLE_RECHARGEMENT_FRAGMENT)).toBe("200000");
  });

  it("garde_expiree_autorise_nouveau_rechargement : écart de 100 000 ms", () => {
    const stockage = creerStockage("100000");
    const recharger = vi.fn();
    expect(tenterRechargementUnique(stockage, 200_000, recharger)).toBe(true);
    expect(recharger).toHaveBeenCalledTimes(1);
    expect(stockage.valeurs.get(CLE_RECHARGEMENT_FRAGMENT)).toBe("200000");
  });

  it("garde_recente_bloque_rechargement : écart de 30 000 ms", () => {
    const stockage = creerStockage("170000");
    const recharger = vi.fn();
    expect(tenterRechargementUnique(stockage, 200_000, recharger)).toBe(false);
    expect(recharger).not.toHaveBeenCalled();
    expect(stockage.valeurs.get(CLE_RECHARGEMENT_FRAGMENT)).toBe("170000");
  });

  it("garde_illisible_traitee_comme_absente : valeur non numérique", () => {
    const stockage = creerStockage("pas-un-nombre");
    const recharger = vi.fn();
    expect(tenterRechargementUnique(stockage, 200_000, recharger)).toBe(true);
    expect(recharger).toHaveBeenCalledTimes(1);
    expect(stockage.valeurs.get(CLE_RECHARGEMENT_FRAGMENT)).toBe("200000");
  });

  it("stockage_indisponible_sans_rechargement : getItem ou setItem lève", () => {
    const recharger = vi.fn();
    const lectureImpossible: Pick<Storage, "getItem" | "setItem"> = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {},
    };
    const ecritureImpossible: Pick<Storage, "getItem" | "setItem"> = {
      getItem: () => null,
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };

    expect(tenterRechargementUnique(lectureImpossible, 200_000, recharger)).toBe(false);
    expect(tenterRechargementUnique(ecritureImpossible, 200_000, recharger)).toBe(false);
    expect(recharger).not.toHaveBeenCalled();
  });
});
