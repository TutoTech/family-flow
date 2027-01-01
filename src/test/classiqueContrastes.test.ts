import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import colors from "tailwindcss/colors";
import { describe, expect, it } from "vitest";
import { TASK_COLORS } from "@/utils/taskColors";

// WORK-647 : garantit que les jetons du skin Classique (clair et sombre)
// atteignent tous un contraste WCAG AA de 4,5:1 minimum, en lisant directement
// les valeurs HSL déclarées dans src/index.css (aucune copie manuelle).

type Rgb = [number, number, number];

function lireBloc(css: string, selecteur: string): Map<string, string> {
  const index = css.indexOf(selecteur + " {");
  if (index === -1) throw new Error(`Sélecteur introuvable : ${selecteur}`);
  const ouverture = css.indexOf("{", index);
  let profondeur = 0;
  let fermeture = -1;
  for (let i = ouverture; i < css.length; i++) {
    if (css[i] === "{") profondeur++;
    else if (css[i] === "}") {
      profondeur--;
      if (profondeur === 0) {
        fermeture = i;
        break;
      }
    }
  }
  const corps = css.slice(ouverture + 1, fermeture);
  const jetons = new Map<string, string>();
  const regex = /--([a-z0-9-]+)\s*:\s*([^;]+);/gi;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(corps))) {
    jetons.set(`--${m[1]}`, m[2].trim());
  }
  return jetons;
}

function hsl(jetons: Map<string, string>, nom: string): Rgb {
  const brut = jetons.get(nom);
  if (!brut) throw new Error(`Jeton manquant : ${nom}`);
  const parties = brut.split(/\s+/);
  return hslVersRgb(
    parseFloat(parties[0]),
    parseFloat(parties[1]),
    parseFloat(parties[2]),
  );
}

function hslVersRgb(h: number, s: number, l: number): Rgb {
  h /= 360;
  s /= 100;
  l /= 100;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return l - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return [f(0), f(8), f(4)];
}

function composanteLineaire(c: number): number {
  return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
}

function luminance(rgb: Rgb): number {
  return (
    0.2126 * composanteLineaire(rgb[0]) +
    0.7152 * composanteLineaire(rgb[1]) +
    0.0722 * composanteLineaire(rgb[2])
  );
}

function ratio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// Compose une couleur `fg` à opacité `alpha` par-dessus un fond `bg` (sRGB).
function composer(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return [
    fg[0] * alpha + bg[0] * (1 - alpha),
    fg[1] * alpha + bg[1] * (1 - alpha),
    fg[2] * alpha + bg[2] * (1 - alpha),
  ];
}

// Extrait les arrêts HSL d'un gradient (ex. « linear-gradient(135deg, hsl(...), ...) »).
function arretsGradient(jetons: Map<string, string>, nom: string): Rgb[] {
  const brut = jetons.get(nom);
  if (!brut) throw new Error(`Gradient manquant : ${nom}`);
  const arrets: Rgb[] = [];
  const regex = /hsl\(\s*([\d.]+)\s+([\d.]+)%\s+([\d.]+)%\s*\)/g;
  let m: RegExpExecArray | null;
  while ((m = regex.exec(brut))) {
    arrets.push(hslVersRgb(parseFloat(m[1]), parseFloat(m[2]), parseFloat(m[3])));
  }
  if (arrets.length === 0) throw new Error(`Aucun arrêt dans ${nom}`);
  return arrets;
}

const SEUIL = 4.5;

const css = readFileSync(resolve(__dirname, "../index.css"), "utf8");
const CLAIR = lireBloc(css, '[data-skin="classique"]');
const SOMBRE = lireBloc(css, '[data-skin="classique"].dark');

const COULEURS = [
  "primary",
  "secondary",
  "warning",
  "info",
  "destructive",
  "success",
  "accent",
  "spark",
  "brass",
] as const;

const FOREGROUND: Record<string, string> = {
  primary: "--primary-foreground",
  secondary: "--secondary-foreground",
  warning: "--warning-foreground",
  info: "--info-foreground",
  destructive: "--destructive-foreground",
  success: "--success-foreground",
  accent: "--accent-foreground",
  spark: "--spark-foreground",
  brass: "--brass-foreground",
};

const modes: Array<["clair" | "sombre", Map<string, string>, string]> = [
  ["clair", CLAIR, "background"],
  ["sombre", SOMBRE, "background"],
];

describe("WORK-647 — contrastes du skin Classique (AA 4,5:1)", () => {
  describe.each(modes)("Mode %s", (_mode, jetons) => {
    const fond = hsl(jetons, "--background");
    const carte = hsl(jetons, "--card");
    const muted = hsl(jetons, "--muted");

    it.each(COULEURS)(
      "%s : foreground sur la couleur pleine",
      (couleur) => {
      const fg = hsl(jetons, FOREGROUND[couleur]);
      const bg = hsl(jetons, `--${couleur}`);
      expect(ratio(fg, bg)).toBeGreaterThanOrEqual(SEUIL);
      },
    );

    it.each(COULEURS)(
      "%s : foreground sur la couleur composée à /80 sur card",
      (couleur) => {
      const fg = hsl(jetons, FOREGROUND[couleur]);
      const bg = composer(hsl(jetons, `--${couleur}`), carte, 0.8);
      expect(ratio(fg, bg)).toBeGreaterThanOrEqual(SEUIL);
      },
    );

    it.each(COULEURS)(
      "%s : couleur utilisée comme texte sur background, card, muted",
      (couleur) => {
      const c = hsl(jetons, `--${couleur}`);
      expect(ratio(c, fond)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(c, carte)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(c, muted)).toBeGreaterThanOrEqual(SEUIL);
      },
    );

    it.each(COULEURS)(
      "%s : couleur utilisée comme texte sur son propre /10 (card et muted)",
      (couleur) => {
        const c = hsl(jetons, `--${couleur}`);
        expect(ratio(c, composer(c, carte, 0.1))).toBeGreaterThanOrEqual(SEUIL);
        expect(ratio(c, composer(c, muted, 0.1))).toBeGreaterThanOrEqual(SEUIL);
      },
    );

    it("foreground sur les teintes /10, /20 et /25 des onglets enfant", () => {
      const fg = hsl(jetons, "--foreground");
      for (const couleur of COULEURS) {
        const c = hsl(jetons, `--${couleur}`);
        for (const alpha of [0.1, 0.2, 0.25]) {
          expect(ratio(fg, composer(c, carte, alpha))).toBeGreaterThanOrEqual(
            SEUIL,
          );
        }
      }
    });

    it("muted-foreground sur background, card et muted", () => {
      const mf = hsl(jetons, "--muted-foreground");
      expect(ratio(mf, fond)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(mf, carte)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(mf, muted)).toBeGreaterThanOrEqual(SEUIL);
    });

    it("primary-foreground sur chaque arrêt de gradient-hero et gradient-teal", () => {
      const fg = hsl(jetons, "--primary-foreground");
      for (const arret of arretsGradient(jetons, "--gradient-hero")) {
        expect(ratio(fg, arret)).toBeGreaterThanOrEqual(SEUIL);
      }
      for (const arret of arretsGradient(jetons, "--gradient-teal")) {
        expect(ratio(fg, arret)).toBeGreaterThanOrEqual(SEUIL);
      }
    });

    it("chaque arrêt de gradient-hero comme texte sur background et card", () => {
      for (const arret of arretsGradient(jetons, "--gradient-hero")) {
        expect(ratio(arret, fond)).toBeGreaterThanOrEqual(SEUIL);
        expect(ratio(arret, carte)).toBeGreaterThanOrEqual(SEUIL);
      }
    });
  });

  it("le skin Maison n'est pas concerné par ce test (blocs séparés)", () => {
    expect(CLAIR.has("--primary")).toBe(true);
    expect(SOMBRE.has("--primary")).toBe(true);
  });
});

// WORK-648 : en Maison sombre, `text-destructive` et `text-secondary` servaient de
// couleur de texte sur `card` (3,37:1 et 2,00:1). Plutôt que d'assombrir les fonds
// (boutons, badges), deux jetons de texte dédiés séparent la couleur de texte de la
// couleur de surface. Ce test vérifie les quatre skins, clair et sombre inclus.
const SKINS: Array<[string, string, Map<string, string>]> = [
  ["Maison clair", ":root", lireBloc(css, ":root")],
  ["Maison sombre", ".dark", lireBloc(css, ".dark")],
  ["Classique clair", '[data-skin="classique"]', CLAIR],
  ["Classique sombre", '[data-skin="classique"].dark', SOMBRE],
];

// Valeurs exactes arrêtées par la spec ; un écart ici change le rendu validé.
const VALEURS_ATTENDUES: Record<string, [string, string]> = {
  "Maison clair": ["168 22% 38%", "4 60% 44%"],
  "Maison sombre": ["168 20% 65%", "4 70% 68%"],
  "Classique clair": ["172 45% 24%", "0 72% 41%"],
  "Classique sombre": ["172 45% 57%", "0 72% 73%"],
};

const tailwind = readFileSync(resolve(__dirname, "../../tailwind.config.ts"), "utf8");

describe("WORK-648 — jetons de texte dédiés (secondary-text / destructive-text)", () => {
  it("jetons et mappings : les quatre skins portent les deux couleurs de texte", () => {
    for (const [nom, , jetons] of SKINS) {
      expect(jetons.get("--secondary-text"), nom).toBe(VALEURS_ATTENDUES[nom][0]);
      expect(jetons.get("--destructive-text"), nom).toBe(VALEURS_ATTENDUES[nom][1]);
    }
    // Les classes Tailwind utiles doivent exister pour que les composants puissent
    // remplacer `text-secondary` / `text-destructive` sans toucher aux fonds.
    expect(tailwind).toMatch(/text:\s*"hsl\(var\(--secondary-text\)\)"/);
    expect(tailwind).toMatch(/text:\s*"hsl\(var\(--destructive-text\)\)"/);
  });

  describe.each(SKINS)("Contrastes texte %s", (_nom, _selecteur, jetons) => {
    const carte = hsl(jetons, "--card");
    const mutedSurCarte = composer(hsl(jetons, "--muted"), carte, 0.5);
    // `bg-destructive/5` n'ajoute que 5 % de rouge sur card (reste à ~95 % de card).
    const destructiveSurCarte = composer(hsl(jetons, "--destructive"), carte, 0.05);

    it("secondary-text sur card et muted/50 composé sur card", () => {
      const texte = hsl(jetons, "--secondary-text");
      expect(ratio(texte, carte)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(texte, mutedSurCarte)).toBeGreaterThanOrEqual(SEUIL);
    });

    it("destructive-text sur card, destructive/5 et muted/50 composés sur card", () => {
      const texte = hsl(jetons, "--destructive-text");
      expect(ratio(texte, carte)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(texte, destructiveSurCarte)).toBeGreaterThanOrEqual(SEUIL);
      expect(ratio(texte, mutedSurCarte)).toBeGreaterThanOrEqual(SEUIL);
    });

    it("boutons inchangés : foreground sur secondary et destructive pleins", () => {
      // Surveillance de non-régression : ces couples existaient déjà et ne doivent
      // pas bouger avec l'ajout des jetons de texte.
      expect(ratio(hsl(jetons, "--secondary-foreground"), hsl(jetons, "--secondary"))).toBeGreaterThanOrEqual(SEUIL);
      expect(
        ratio(hsl(jetons, "--destructive-foreground"), hsl(jetons, "--destructive")),
      ).toBeGreaterThanOrEqual(SEUIL);
    });
  });
});

// WORK-576 : le texte secondaire est aussi posé sur des fonds que les tests précédents
// ne couvraient pas (cartes de tâche colorées, compteur des filtres, jour courant).
const MODES_576: Array<[string, Map<string, string>]> = [
  ["clair", CLAIR],
  ["sombre", SOMBRE],
];

// « bg-red-100 » → teinte Tailwind, avec son opacité éventuelle (« /40 »).
function teinte(classe: string): { rgb: Rgb; alpha: number } {
  const m = /bg-([a-z]+)-(\d+)(?:\/(\d+))?$/.exec(classe);
  if (!m) throw new Error(`Classe de fond inattendue : ${classe}`);
  const [, nom, niveau, opacite] = m;
  const palettes = colors as unknown as Record<string, Record<string, string>>;
  const hex = palettes[nom][niveau];
  const rgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb;
  return { rgb, alpha: opacite ? Number(opacite) / 100 : 1 };
}

const FONDS_COLORES = TASK_COLORS.filter((couleur) => couleur.value !== "").map(
  (couleur): [string, string, string] => {
    const [clair, sombre] = couleur.value.split(" ");
    return [couleur.id, clair, sombre.replace(/^dark:/, "")];
  },
);

describe("WORK-576 : muted-foreground sur les couleurs de tâche", () => {
  it.each(FONDS_COLORES)("%s, mode clair", (_id, classeClaire) => {
    const texte = hsl(CLAIR, "--muted-foreground");
    expect(ratio(texte, teinte(classeClaire).rgb)).toBeGreaterThanOrEqual(SEUIL);
  });

  it.each(FONDS_COLORES)("%s, mode sombre sur background et card", (_id, _clair, classeSombre) => {
    const texte = hsl(SOMBRE, "--muted-foreground");
    const { rgb, alpha } = teinte(classeSombre);
    for (const support of ["--background", "--card"]) {
      expect(ratio(texte, composer(rgb, hsl(SOMBRE, support), alpha)), support).toBeGreaterThanOrEqual(SEUIL);
    }
  });
});

describe("WORK-576 : compteur des filtres", () => {
  // Cas le plus défavorable : la pastille `bg-muted-foreground/10` sur un filtre survolé (`bg-muted`).
  it.each(MODES_576)("mode %s", (_mode, jetons) => {
    const texte = hsl(jetons, "--muted-foreground");
    const fond = composer(texte, hsl(jetons, "--muted"), 0.1);
    expect(ratio(texte, fond)).toBeGreaterThanOrEqual(SEUIL);
  });
});

describe("WORK-576 : jour courant du calendrier", () => {
  // `bg-primary/5` remplace `bg-card` : la case laisse voir le `bg-border` de la grille.
  it.each(MODES_576)("mode %s", (_mode, jetons) => {
    const fond = composer(hsl(jetons, "--primary"), hsl(jetons, "--border"), 0.05);
    expect(ratio(hsl(jetons, "--muted-foreground"), fond)).toBeGreaterThanOrEqual(SEUIL);
  });
});
