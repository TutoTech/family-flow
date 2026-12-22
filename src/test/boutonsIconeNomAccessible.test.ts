import { describe, expect, it } from "vitest";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Garde-fou statique : un bouton composé d'une seule icône n'a pas de texte visible,
// son seul nom pour un lecteur d'écran est l'aria-label (RGAA 11.9, WCAG 4.1.2).
// L'expression `aria-label={…}` impose une valeur calculée (donc traduite), pas un littéral.
const sources = import.meta.glob<string>("/src/**/*.tsx", { query: "?raw", import: "default", eager: true });

const fichiers = Object.entries(sources).filter(
  ([chemin]) => !chemin.startsWith("/src/components/ui/") && !chemin.endsWith(".test.tsx"),
);

/** Renvoie la balise ouvrante qui commence à `debut`, en ignorant les `>` des expressions JSX et des fonctions fléchées. */
function baliseOuvrante(source: string, debut: number): string {
  let profondeur = 0;
  for (let i = debut; i < source.length; i++) {
    const c = source[i];
    if (c === "{") profondeur++;
    else if (c === "}") profondeur--;
    else if (c === ">" && profondeur === 0 && source[i - 1] !== "=") return source.slice(debut, i + 1);
  }
  return source.slice(debut);
}

function analyser() {
  const fautifs: string[] = [];
  let boutonsIcone = 0;
  for (const [chemin, source] of fichiers) {
    for (const occurrence of source.matchAll(/<Button[\s>]/g)) {
      const debut = occurrence.index ?? 0;
      const balise = baliseOuvrante(source, debut);
      if (!balise.includes('size="icon"')) continue;
      boutonsIcone++;
      if (!balise.includes("aria-label={")) {
        const ligne = source.slice(0, debut).split("\n").length;
        fautifs.push(`${chemin}:${ligne}`);
      }
    }
  }
  return { fautifs, boutonsIcone };
}

const CLES_AJOUTEES = [
  "nav.home",
  "nav.settings",
  "nav.signOut",
  "nav.menu",
  "theme.label",
  "common.duplicate",
  "common.moveUp",
  "common.moveDown",
  "common.actionsFor",
  "calendar.previousMonth",
  "calendar.nextMonth",
  "taskTemplates.duplicateAria",
  "taskTemplates.editAria",
  "taskTemplates.deleteAria",
  "taskTemplates.activeSwitch",
  "family.resetChildPasswordAria",
  "penalties.addRule",
];

function valeur(ressources: unknown, cle: string): unknown {
  return cle.split(".").reduce<unknown>(
    (noeud, segment) => (noeud && typeof noeud === "object" ? (noeud as Record<string, unknown>)[segment] : undefined),
    ressources,
  );
}

describe("boutons icône : nom accessible traduit", () => {
  it("aucun bouton icône sans aria-label traduit", () => {
    expect(analyser().fautifs).toEqual([]);
  });

  it("le scanner trouve bien les boutons icône", () => {
    // Sans ce plancher, un échec de lecture des sources ferait passer le premier test à vide.
    expect(analyser().boutonsIcone).toBeGreaterThanOrEqual(30);
  });

  it("les clés ajoutées existent en FR et en EN", () => {
    for (const cle of CLES_AJOUTEES) {
      for (const [langue, ressources] of [["fr", fr], ["en", en]] as const) {
        const texte = valeur(ressources, cle);
        expect(typeof texte === "string" && texte.trim().length > 0, `${langue} : ${cle}`).toBe(true);
      }
    }
  });
});
