/**
 * Recette visuelle et d'accessibilité WORK-648 : textes `destructive`/`secondary` en
 * skin Maison sombre. Le script démarre Vite lui-même sur un port libre, se connecte
 * avec la fixture locale `supabase/fixtures/contrastes_maison_sombre_demo.sql`, visite
 * les écrans enfant et parent aux viewports 390×844 et 1440×900, et échoue si axe
 * signale un contraste sérieux/critique, si la console répond en erreur, si une
 * réponse HTTP est ≥ 500 ou si la page déborde horizontalement.
 *
 * Préparation (voir le ticket) : Supabase local démarré, fixture appliquée une ou deux
 * fois, puis
 *   VITE_SUPABASE_URL="http://127.0.0.1:54321" VITE_SUPABASE_PUBLISHABLE_KEY="<anon>" npm run test:contrastes
 * Aucune valeur sensible n'est journalisée : ni clé, ni mot de passe, ni session.
 */

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { mkdir, writeFile } from "node:fs/promises";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DOSSIER_ARTEFACTS = resolve(RACINE, "artifacts/contrastes-maison-sombre");
const AXE_SOURCE = readFileSync(resolve(RACINE, "node_modules/axe-core/axe.min.js"), "utf8");
const DELAI_SERVEUR_MS = 30_000;
const DELAI_DONNEES_MS = 20_000;

const COMPTES = {
  parent: {
    email: "parent.contrastes.648@example.test",
    motDePasse: "demo-locale-uniquement",
  },
  enfant: {
    prenom: "Noa",
    code: "CONT648A",
    motDePasse: "demo-locale-uniquement",
  },
};

const ONGLETS_ENFANT = [
  { id: "taches", libelle: "Mes tâches", capture: "taches", attendus: [/Préparer son cartable/] },
  { id: "penalites", libelle: "Mes pénalités", capture: "penalites", attendus: [/Respecter le calme/, /-1[,.]25/] },
  { id: "regles", libelle: "Règles de la maison", capture: "regles", attendus: [/Respecter le calme/, /-1[,.]25/] },
  { id: "recompenses", libelle: "Boutique", capture: "recompenses", attendus: [] },
  { id: "epargne", libelle: "Mes objectifs d'épargne", capture: "epargne", attendus: [] },
  { id: "historique", libelle: "Historique", capture: "historique", attendus: [/tâche validée/i, /pénalité/i] },
];

// `width`/`height` sont les clés attendues par Playwright ; utilisées telles quelles.
const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 1440, height: 900 },
];

// Données attendues à l'écran ; leur absence révèle une fixture non appliquée.
const ATTENDUS = {
  communEnfant: [/\+12/, /[−-]8/],
  livret: [/Préparer son cartable/, /Respecter le calme/, /\+12/, /[−-]8/],
  parent: [/Noa/, /tâche validée/i, /pénalité/i, /\+12/, /-8/],
};

function journal(message) {
  process.stdout.write(`[contrastes] ${message}\n`);
}

function verifierEnvironnement() {
  const manquantes = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"].filter((nom) => !process.env[nom]);
  if (manquantes.length > 0) {
    throw new Error(
      `Variables d'environnement manquantes : ${manquantes.join(", ")}. ` +
        "Exportez-les depuis `supabase status -o env` (API_URL, ANON_KEY) avant de relancer.",
    );
  }
}

function portLibre() {
  return new Promise((resoudre, rejeter) => {
    const serveur = createServer();
    serveur.unref();
    serveur.on("error", rejeter);
    serveur.listen(0, "127.0.0.1", () => {
      const { port } = serveur.address();
      serveur.close(() => resoudre(port));
    });
  });
}

async function demarrerVite() {
  const port = await portLibre();
  const enfant = spawn(
    process.execPath,
    [
      resolve(RACINE, "node_modules/vite/bin/vite.js"),
      "--host",
      "127.0.0.1",
      "--port",
      String(port),
      "--strictPort",
    ],
    { cwd: RACINE, stdio: ["ignore", "pipe", "pipe"] },
  );
  const sortie = [];
  enfant.stdout.on("data", (d) => sortie.push(String(d)));
  enfant.stderr.on("data", (d) => sortie.push(String(d)));

  const base = `http://127.0.0.1:${port}`;
  const echeance = Date.now() + DELAI_SERVEUR_MS;
  while (Date.now() < echeance) {
    if (enfant.exitCode !== null) {
      throw new Error(`Vite s'est arrêté prématurément :\n${sortie.join("")}`);
    }
    try {
      const reponse = await fetch(base);
      if (reponse.ok) return { base, enfant };
    } catch {
      // Serveur pas encore prêt : nouvelle tentative jusqu'à l'échéance.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Vite n'a pas répondu en ${DELAI_SERVEUR_MS / 1000} s :\n${sortie.join("")}`);
}

function arreterVite(enfant) {
  return new Promise((resoudre) => {
    if (!enfant || enfant.exitCode !== null) return resoudre();
    enfant.once("exit", () => resoudre());
    enfant.kill("SIGTERM");
    setTimeout(() => {
      if (enfant.exitCode === null) enfant.kill("SIGKILL");
      resoudre();
    }, 5_000).unref();
  });
}

async function analyserAxe(page) {
  await page.addScriptTag({ content: AXE_SOURCE });
  return page.evaluate(async () => {
    const axe = globalThis.axe;
    const resultat = await axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
    return resultat.violations.map((v) => ({
      id: v.id,
      impact: v.impact,
      aide: v.help,
      cibles: v.nodes.map((n) => n.target.join(" ")),
    }));
  });
}

function contrasteBloquant(violations) {
  return violations.filter((v) => v.id === "color-contrast" && (v.impact === "serious" || v.impact === "critical"));
}

async function attendreDonnees(page, motifs) {
  for (const motif of motifs) {
    await page.getByText(motif).first().waitFor({ state: "visible", timeout: DELAI_DONNEES_MS });
  }
  // Laisse les animations d'entrée se terminer avant la capture et l'analyse.
  await page.waitForTimeout(600);
}

async function capture(page, nom) {
  await page.screenshot({ path: resolve(DOSSIER_ARTEFACTS, `${nom}.png`), fullPage: true });
}

async function preparerContexte(navigateur, viewport) {
  const contexte = await navigateur.newContext({
    viewport,
    colorScheme: "dark",
    locale: "fr-FR",
  });
  await contexte.addInitScript(() => {
    // Les notifications push sont hors périmètre : leur API est indisponible dans les
    // contextes isolés de Chromium. Exercer le chemin de repli prévu par l'application
    // évite une erreur native du navigateur sans neutraliser aucune autre erreur console.
    delete globalThis.PushManager;
    delete globalThis.Navigator.prototype.serviceWorker;
  });
  await contexte.addInitScript(() => {
    // Le skin est posé par le script inline de index.html avant le premier paint ;
    // l'écrire ici garantit un démarrage direct en Maison sombre.
    localStorage.setItem("sr-skin", "maison");
    localStorage.setItem("i18nextLng", "fr");
    localStorage.setItem("theme", "dark");
  });
  return contexte;
}

function instrumenter(page) {
  const erreursConsole = [];
  const erreursHttp = [];
  page.on("console", (message) => {
    if (message.type() === "error") erreursConsole.push(message.text());
  });
  page.on("response", (reponse) => {
    if (reponse.status() >= 500) erreursHttp.push(`${reponse.status()} ${reponse.url()}`);
  });
  return { erreursConsole, erreursHttp };
}

async function ouvrirApplication(page, base) {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-skin="maison"]').first().waitFor({ timeout: DELAI_DONNEES_MS });
  await page.locator("html.dark").waitFor({ timeout: DELAI_DONNEES_MS });
}

async function connexionParent(page) {
  await page.getByRole("button", { name: "Parent", exact: true }).click();
  await page.locator("#email").fill(COMPTES.parent.email);
  await page.locator("#password").fill(COMPTES.parent.motDePasse);
  await page.getByRole("button", { name: /Se connecter/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: DELAI_DONNEES_MS });
}

async function connexionEnfant(page) {
  await page.getByRole("button", { name: "Enfant", exact: true }).click();
  await page.locator("#child-name").fill(COMPTES.enfant.prenom);
  await page.locator("#family-code").fill(COMPTES.enfant.code);
  await page.locator("#password").fill(COMPTES.enfant.motDePasse);
  await page.getByRole("button", { name: /Se connecter/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: DELAI_DONNEES_MS });
}

async function debordementHorizontal(page) {
  return page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
}

async function verifierEcran({ rapport, page, role, viewport, nom, attendus, survol, erreurs }) {
  const url = page.url();
  const debutConsole = erreurs.erreursConsole.length;
  const debutHttp = erreurs.erreursHttp.length;
  await attendreDonnees(page, attendus);
  if (survol) {
    const premiereLigne = page.locator('[class*="hover:bg-muted/50"]').first();
    if (await premiereLigne.count()) await premiereLigne.hover();
    await page.waitForTimeout(200);
  }
  const violations = await analyserAxe(page);
  const bloquantes = contrasteBloquant(violations);
  const deborde = await debordementHorizontal(page);
  await capture(page, nom);
  rapport.push({
    role,
    viewport: `${viewport.width}x${viewport.height}`,
    ecran: nom,
    url,
    violations,
    contrastesBloquants: bloquantes.length,
    erreursConsole: erreurs.erreursConsole.slice(debutConsole),
    erreursHttp: erreurs.erreursHttp.slice(debutHttp),
    debordementHorizontal: deborde,
    capture: `artifacts/contrastes-maison-sombre/${nom}.png`,
  });
}

async function parcourirEnfant(page, rapport, viewport) {
  const erreurs = instrumenter(page);
  await ouvrirApplication(page, rapport.base);
  await connexionEnfant(page);
  for (const onglet of ONGLETS_ENFANT) {
    await page.getByRole("button", { name: onglet.libelle, exact: true }).click();
    await verifierEcran({
      rapport: rapport.ecrans,
      page,
      role: "enfant",
      viewport,
      nom: `enfant-${viewport.width}-${onglet.capture}`,
      attendus: [...ATTENDUS.communEnfant, ...onglet.attendus],
      survol: onglet.id === "historique",
      erreurs,
    });
  }
  // Le livret est la carte signature de l'enfant : toujours visible sous les onglets.
  await page.getByRole("button", { name: "Mes tâches", exact: true }).click();
  await verifierEcran({
    rapport: rapport.ecrans,
    page,
    role: "enfant",
    viewport,
    nom: `enfant-${viewport.width}-livret`,
    attendus: ATTENDUS.livret,
    survol: false,
    erreurs,
  });
}

async function parcourirParent(page, rapport, viewport) {
  const erreurs = instrumenter(page);
  await ouvrirApplication(page, rapport.base);
  await connexionParent(page);
  await page.getByRole("button", { name: "Historique", exact: true }).click();
  await verifierEcran({
    rapport: rapport.ecrans,
    page,
    role: "parent",
    viewport,
    nom: `parent-${viewport.width}-historique`,
    attendus: ATTENDUS.parent,
    survol: true,
    erreurs,
  });
}

async function atteindreAuTab(page, bouton) {
  for (let tentative = 0; tentative < 60; tentative++) {
    await page.keyboard.press("Tab");
    if (await bouton.evaluate((el) => el === document.activeElement).catch(() => false)) return true;
  }
  return false;
}

/** Teste Tab, Shift+Tab puis Entrée sans recentrer le focus avec la souris. */
async function activerAuClavier(page, role, onglet, attendus) {
  const resultat = {
    role,
    onglet: onglet.libelle,
    atteignableAuTab: false,
    navigationArriere: false,
    retourAuTab: false,
    activeAuClavier: false,
    panneauVisible: false,
  };
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  const bouton = page.getByRole("button", { name: onglet.libelle, exact: true });
  resultat.atteignableAuTab = await atteindreAuTab(page, bouton);
  if (!resultat.atteignableAuTab) return resultat;
  await page.keyboard.press("Shift+Tab");
  resultat.navigationArriere = await bouton.evaluate((el) => el !== document.activeElement);
  resultat.retourAuTab = await atteindreAuTab(page, bouton);
  if (!resultat.retourAuTab) return resultat;
  await page.keyboard.press("Enter");
  resultat.activeAuClavier = (await bouton.getAttribute("aria-pressed")) === "true";
  await attendreDonnees(page, attendus);
  resultat.panneauVisible = true;
  return resultat;
}

async function parcourirClavier(page, rapport, role) {
  const erreurs = instrumenter(page);
  await ouvrirApplication(page, rapport.base);
  if (role === "enfant") await connexionEnfant(page);
  else await connexionParent(page);
  const onglets = role === "enfant"
    ? ONGLETS_ENFANT.map((onglet) => ({ ...onglet, attendus: [...ATTENDUS.communEnfant, ...onglet.attendus] }))
    : [{ libelle: "Historique", attendus: ATTENDUS.parent }];
  for (const onglet of onglets) rapport.clavier.push(await activerAuClavier(page, role, onglet, onglet.attendus));
  rapport.clavierConsole.push(...erreurs.erreursConsole);
  rapport.clavierHttp.push(...erreurs.erreursHttp);
}

async function principal() {
  verifierEnvironnement();
  if (!existsSync(resolve(RACINE, "node_modules/axe-core/axe.min.js"))) {
    throw new Error("axe-core introuvable : lancez `npm install` avant `npm run test:contrastes`.");
  }
  await mkdir(DOSSIER_ARTEFACTS, { recursive: true });

  const rapport = { base: "", ecrans: [], clavier: [], clavierConsole: [], clavierHttp: [] };
  let vite;
  let navigateur;
  try {
    const serveur = await demarrerVite();
    vite = serveur.enfant;
    rapport.base = serveur.base;
    journal(`Vite prêt sur ${serveur.base}`);

    navigateur = await chromium.launch();
    for (const viewport of VIEWPORTS) {
      const contexteEnfant = await preparerContexte(navigateur, viewport);
      const pageEnfant = await contexteEnfant.newPage();
      await parcourirEnfant(pageEnfant, rapport, viewport);
      await contexteEnfant.close();

      const contexteParent = await preparerContexte(navigateur, viewport);
      const pageParent = await contexteParent.newPage();
      await parcourirParent(pageParent, rapport, viewport);
      await contexteParent.close();
    }

    for (const role of ["enfant", "parent"]) {
      const contexteClavier = await preparerContexte(navigateur, VIEWPORTS[0]);
      const pageClavier = await contexteClavier.newPage();
      await parcourirClavier(pageClavier, rapport, role);
      await contexteClavier.close();
    }

    rapport.reussite = true;
  } catch (erreur) {
    rapport.reussite = false;
    rapport.erreur = String(erreur instanceof Error ? erreur.message : erreur);
  } finally {
    if (navigateur) await navigateur.close();
    await arreterVite(vite);
  }

  const echecs = [];
  for (const ecran of rapport.ecrans) {
    if (ecran.contrastesBloquants > 0) echecs.push(`${ecran.ecran} : ${ecran.contrastesBloquants} contraste(s) bloquant(s)`);
    if (ecran.erreursConsole.length > 0) echecs.push(`${ecran.ecran} : ${ecran.erreursConsole.length} erreur(s) console`);
    if (ecran.erreursHttp.length > 0) echecs.push(`${ecran.ecran} : ${ecran.erreursHttp.length} réponse(s) HTTP ≥ 500`);
    if (ecran.debordementHorizontal) echecs.push(`${ecran.ecran} : débordement horizontal`);
  }
  if (rapport.clavierConsole.length > 0) echecs.push(`clavier : ${rapport.clavierConsole.length} erreur(s) console`);
  if (rapport.clavierHttp.length > 0) echecs.push(`clavier : ${rapport.clavierHttp.length} réponse(s) HTTP ≥ 500`);
  for (const onglet of rapport.clavier ?? []) {
    if (!onglet.atteignableAuTab || !onglet.navigationArriere || !onglet.retourAuTab || !onglet.activeAuClavier || !onglet.panneauVisible) {
      echecs.push(`clavier : ${onglet.role}/${onglet.onglet} inatteignable, non activé ou panneau incorrect`);
    }
  }
  if (!rapport.reussite) echecs.push(rapport.erreur ?? "exécution interrompue");
  rapport.reussite = echecs.length === 0;
  await writeFile(resolve(DOSSIER_ARTEFACTS, "rapport.json"), `${JSON.stringify(rapport, null, 2)}\n`, "utf8");

  if (echecs.length > 0) {
    journal(`ÉCHEC : ${echecs.join(" | ")}`);
    journal(`Rapport : ${resolve(DOSSIER_ARTEFACTS, "rapport.json")}`);
    process.exitCode = 1;
    return;
  }
  journal(`OK : ${rapport.ecrans.length} écrans analysés, rapport ${resolve(DOSSIER_ARTEFACTS, "rapport.json")}`);
}

principal().catch((erreur) => {
  journal(`ERREUR : ${erreur instanceof Error ? erreur.message : erreur}`);
  process.exitCode = 1;
});
