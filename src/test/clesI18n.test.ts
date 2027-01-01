import ts from "typescript";
import { describe, expect, it } from "vitest";
import fr from "@/i18n/fr.json";
import en from "@/i18n/en.json";

// Garde-fou : une clé absente s'affiche telle quelle à l'écran, ou reste en français en anglais
// quand un texte de repli la masque. L'arbre syntaxique évite de lire les commentaires.
const sources = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/test/**"], {
  query: "?raw",
  import: "default",
  eager: true,
});

interface Appel {
  cle: string;
  ligne: number;
  tableau: boolean;
}

/** Clés lisibles statiquement : littéral, gabarit sans variable ou deux branches d'une condition. */
function clesLitterales(noeud: ts.Expression): string[] {
  if (ts.isStringLiteralLike(noeud)) return [noeud.text];
  if (ts.isParenthesizedExpression(noeud)) return clesLitterales(noeud.expression);
  if (ts.isConditionalExpression(noeud)) {
    return [...clesLitterales(noeud.whenTrue), ...clesLitterales(noeud.whenFalse)];
  }
  return [];
}

function demandeUnTableau(appel: ts.CallExpression): boolean {
  return appel.arguments.some(
    (argument) =>
      ts.isObjectLiteralExpression(argument) &&
      argument.properties.some(
        (propriete) =>
          ts.isPropertyAssignment(propriete) &&
          propriete.name.getText() === "returnObjects" &&
          propriete.initializer.kind === ts.SyntaxKind.TrueKeyword,
      ),
  );
}

function lireAppels(chemin: string, code: string): Appel[] {
  const source = ts.createSourceFile(chemin, code, ts.ScriptTarget.Latest, true);
  const appels: Appel[] = [];
  const visiter = (noeud: ts.Node) => {
    if (ts.isCallExpression(noeud) && noeud.arguments.length > 0) {
      const appelee = noeud.expression;
      const estTraduction =
        (ts.isIdentifier(appelee) && appelee.text === "t") ||
        (ts.isPropertyAccessExpression(appelee) && appelee.name.text === "t");
      if (estTraduction) {
        const ligne = source.getLineAndCharacterOfPosition(noeud.getStart()).line + 1;
        const tableau = demandeUnTableau(noeud);
        for (const cle of clesLitterales(noeud.arguments[0])) appels.push({ cle, ligne, tableau });
      }
    }
    ts.forEachChild(noeud, visiter);
  };
  visiter(source);
  return appels;
}

function valeur(ressources: unknown, cle: string): unknown {
  return cle.split(".").reduce<unknown>(
    (noeud, segment) => (noeud && typeof noeud === "object" ? (noeud as Record<string, unknown>)[segment] : undefined),
    ressources,
  );
}

function estPresente(ressources: unknown, { cle, tableau }: Appel): boolean {
  if (tableau) return Array.isArray(valeur(ressources, cle));
  if (typeof valeur(ressources, cle) === "string") return true;
  return (
    typeof valeur(ressources, `${cle}_one`) === "string" && typeof valeur(ressources, `${cle}_other`) === "string"
  );
}

function clesAbsentes(chemin: string, code: string): string[] {
  return lireAppels(chemin, code).flatMap((appel) =>
    ([["fr", fr], ["en", en]] as const)
      .filter(([, ressources]) => !estPresente(ressources, appel))
      .map(([langue]) => `${langue} ${chemin}:${appel.ligne} ${appel.cle}`),
  );
}

function feuilles(noeud: unknown, prefixe = ""): string[] {
  if (!noeud || typeof noeud !== "object") return [prefixe];
  return Object.entries(noeud).flatMap(([nom, enfant]) => feuilles(enfant, prefixe ? `${prefixe}.${nom}` : nom));
}

describe("clés de traduction", () => {
  it("aucune clé littérale manquante", () => {
    const fichiers = Object.entries(sources);
    // Sans ces planchers, un échec de lecture des sources ferait passer le test à vide.
    expect(fichiers.length).toBeGreaterThan(100);
    expect(fichiers.flatMap(([chemin, code]) => lireAppels(chemin, code)).length).toBeGreaterThan(900);
    expect(fichiers.flatMap(([chemin, code]) => clesAbsentes(chemin, code))).toEqual([]);
  });

  it("détecte une clé absente", () => {
    const extrait = [
      "// t(\"cle.en.commentaire\")",
      "t(\"cle.inexistante\");",
      "i18n.t(ok ? `cle.si_vrai` : \"common.save\");",
    ].join("\n");

    expect(clesAbsentes("extrait.ts", extrait)).toEqual([
      "fr extrait.ts:2 cle.inexistante",
      "en extrait.ts:2 cle.inexistante",
      "fr extrait.ts:3 cle.si_vrai",
      "en extrait.ts:3 cle.si_vrai",
    ]);
  });

  it("accepte une clé au pluriel", () => {
    expect(clesAbsentes("extrait.ts", "t(\"accountSwitcher.attemptsRemaining\", { count: 2 })")).toEqual([]);
  });

  it("mêmes clés en français et en anglais", () => {
    const clesFr = new Set(feuilles(fr));
    const clesEn = new Set(feuilles(en));

    expect([...clesFr].filter((cle) => !clesEn.has(cle))).toEqual([]);
    expect([...clesEn].filter((cle) => !clesFr.has(cle))).toEqual([]);
  });
});
