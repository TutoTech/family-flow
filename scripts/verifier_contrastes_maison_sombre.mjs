/** Recette WORK-648 : préparer Supabase local et exporter les VITE_SUPABASE_* depuis `supabase status -o env`. */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
const RACINE = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ARTEFACTS = "artifacts/contrastes-maison-sombre", DOSSIER = resolve(RACINE, ARTEFACTS);
const DELAI_SERVEUR = Number(process.env.CONTRASTES_DELAI_SERVEUR_MS ?? 30_000);
const DELAI_DONNEES = 20_000, MOT_DE_PASSE = "demo-locale-uniquement";
const VIEWPORTS = [{ width: 390, height: 844 }, { width: 1440, height: 900 }];
const ONGLETS_ENFANT = [
  { id: "taches", libelle: "Mes tâches", attendus: [/Préparer son cartable/] },
  { id: "penalites", libelle: "Mes pénalités", attendus: [/Respecter le calme/, /-1[,.]25/] },
  { id: "regles", libelle: "Règles de la maison", attendus: [/Respecter le calme/, /-1[,.]25/] },
  { id: "recompenses", libelle: "Boutique", attendus: [] },
  { id: "epargne", libelle: "Mes objectifs d'épargne", attendus: [] },
  { id: "historique", libelle: "Historique", attendus: [/tâche validée/i, /pénalité/i] },
];
const ATTENDUS = {
  enfant: [/\+12/, /[−-]8/],
  livret: [/Préparer son cartable/, /Respecter le calme/, /\+12/, /[−-]8/],
  parent: [/Noa/, /tâche validée/i, /pénalité/i, /\+12/, /-8/],
};
const ongletsPour = (role) => role === "enfant" ? ONGLETS_ENFANT : [{ id: "historique", libelle: "Historique", attendus: ATTENDUS.parent }];
function verifierEnvironnement() {
  const absentes = ["VITE_SUPABASE_URL", "VITE_SUPABASE_PUBLISHABLE_KEY"].filter((nom) => !process.env[nom]);
  if (absentes.length) throw new Error(`Variables manquantes : ${absentes.join(", ")}. Exportez API_URL et ANON_KEY depuis supabase status -o env.`);
}
const portLibre = () => new Promise((resoudre, rejeter) => {
  const serveur = createServer().unref().on("error", rejeter);
  serveur.listen(0, "127.0.0.1", () => { const { port } = serveur.address(); serveur.close(() => resoudre(port)); });
});
function lancerVite(port) {
  const enfant = spawn(process.execPath, [resolve(RACINE, "node_modules/vite/bin/vite.js"), "--host", "127.0.0.1", "--port", String(port), "--strictPort"], { cwd: RACINE, stdio: ["ignore", "pipe", "pipe"] });
  const sortie = [];
  for (const flux of [enfant.stdout, enfant.stderr]) flux.on("data", (donnees) => sortie.push(String(donnees)));
  return { base: `http://127.0.0.1:${port}`, enfant, sortie };
}
async function attendreVite({ base, enfant, sortie }) {
  const echeance = Date.now() + DELAI_SERVEUR;
  while (Date.now() < echeance) {
    if (enfant.exitCode !== null || enfant.signalCode !== null) throw new Error(`Vite arrêté prématurément : ${sortie.join("")}`);
    try { if ((await fetch(base)).ok) return; } catch { /* Vite n'est pas encore prêt. */ }
    await new Promise((resoudre) => setTimeout(resoudre, 250));
  }
  throw new Error(`Vite n'a pas répondu en ${DELAI_SERVEUR} ms : ${sortie.join("")}`);
}
async function arreterVite(enfant) {
  if (!enfant || enfant.exitCode !== null || enfant.signalCode !== null) return;
  const sortie = new Promise((resoudre) => enfant.once("exit", resoudre));
  const minuteur = setTimeout(() => enfant.kill("SIGKILL"), 5_000);
  if (!enfant.kill("SIGTERM")) { clearTimeout(minuteur); return; }
  await sortie;
  clearTimeout(minuteur);
}
async function preparerContexte(navigateur, viewport) {
  const contexte = await navigateur.newContext({ viewport, colorScheme: "dark", locale: "fr-FR" });
  await contexte.addInitScript(() => {
    for (const [cle, valeur] of [["sr-skin", "maison"], ["i18nextLng", "fr"], ["theme", "dark"]]) localStorage.setItem(cle, valeur);
    // Exercer le repli push sans masquer les autres erreurs applicatives.
    delete globalThis.PushManager;
    delete globalThis.Navigator.prototype.serviceWorker;
  });
  return contexte;
}
function instrumenter(page) {
  const erreurs = { console: [], http: [] };
  page.on("console", (message) => { if (message.type() === "error") erreurs.console.push(message.text()); });
  page.on("response", (reponse) => { if (reponse.status() >= 500) erreurs.http.push(`${reponse.status()} ${reponse.url()}`); });
  return erreurs;
}
async function ouvrirEtConnecter(page, base, role) {
  await page.goto(`${base}/login`, { waitUntil: "domcontentloaded" });
  await page.locator('[data-skin="maison"]').first().waitFor({ timeout: DELAI_DONNEES });
  await page.locator("html.dark").waitFor({ timeout: DELAI_DONNEES });
  await page.getByRole("button", { name: role === "enfant" ? "Enfant" : "Parent", exact: true }).click();
  if (role === "enfant") {
    await page.locator("#child-name").fill("Noa"); await page.locator("#family-code").fill("CONT648A");
  } else await page.locator("#email").fill("parent.contrastes.648@example.test");
  await page.locator("#password").fill(MOT_DE_PASSE);
  await page.getByRole("button", { name: /Se connecter/i }).click();
  await page.waitForURL(/\/dashboard/, { timeout: DELAI_DONNEES });
}
async function attendreDonnees(page, motifs) {
  for (const motif of motifs) await page.getByText(motif).first().waitFor({ state: "visible", timeout: DELAI_DONNEES });
  await page.waitForTimeout(600); // Laisser finir les animations avant analyse et capture.
}
async function capture(page, nom) {
  const chemin = `${ARTEFACTS}/${nom}.png`;
  await page.screenshot({ path: resolve(RACINE, chemin), fullPage: true });
  return chemin;
}
async function analyserAxe(page) {
  await page.addScriptTag({ path: resolve(RACINE, "node_modules/axe-core/axe.min.js") });
  return page.evaluate(async () => {
    const resultat = await globalThis.axe.run(document, { runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] } });
    return resultat.violations.map(({ id, impact, help, nodes }) => ({ id, impact, aide: help, cibles: nodes.map((n) => n.target.join(" ")) }));
  });
}
async function verifierEcran({ page, rapport, role, viewport, nom, attendus, survol, erreurs }) {
  const debut = { console: erreurs.console.length, http: erreurs.http.length };
  await attendreDonnees(page, attendus);
  if (survol) {
    const ligne = page.locator('[class*="hover:bg-muted/50"]').first();
    if (await ligne.count()) await ligne.hover();
    await page.waitForTimeout(200);
  }
  const violations = await analyserAxe(page);
  rapport.push({ role, viewport: `${viewport.width}x${viewport.height}`, ecran: nom, url: page.url(), violations,
    contrastesBloquants: violations.filter((v) => v.id === "color-contrast" && ["serious", "critical"].includes(v.impact)).length,
    erreursConsole: erreurs.console.slice(debut.console), erreursHttp: erreurs.http.slice(debut.http),
    debordementHorizontal: await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1), capture: await capture(page, nom) });
}
async function parcourirEcrans(page, rapport, viewport, role) {
  const erreurs = instrumenter(page);
  await ouvrirEtConnecter(page, rapport.base, role);
  for (const onglet of ongletsPour(role)) {
    await page.getByRole("button", { name: onglet.libelle, exact: true }).click();
    const attendus = role === "enfant" ? [...ATTENDUS.enfant, ...onglet.attendus] : onglet.attendus;
    await verifierEcran({ page, rapport: rapport.ecrans, role, viewport, erreurs, attendus, nom: `${role}-${viewport.width}-${onglet.id}`, survol: onglet.id === "historique" });
  }
  if (role === "enfant") {
    await page.getByRole("button", { name: "Mes tâches", exact: true }).click();
    await verifierEcran({ page, rapport: rapport.ecrans, role, viewport, erreurs, attendus: ATTENDUS.livret, nom: `enfant-${viewport.width}-livret`, survol: false });
  }
}
async function atteindreAuTab(page, bouton) {
  for (let tentative = 0; tentative < 60; tentative++) {
    await page.keyboard.press("Tab");
    if (await bouton.evaluate((element) => element === document.activeElement).catch(() => false)) return true;
  }
  return false;
}
async function activerAuClavier(page, role, onglet) {
  const resultat = { role, onglet: onglet.libelle, atteignableAuTab: false, navigationArriere: false, retourAuTab: false, activeAuClavier: false, panneauVisible: false };
  await page.evaluate(() => { if (document.activeElement instanceof HTMLElement) document.activeElement.blur(); });
  const bouton = page.getByRole("button", { name: onglet.libelle, exact: true });
  resultat.atteignableAuTab = await atteindreAuTab(page, bouton);
  if (!resultat.atteignableAuTab) return resultat;
  await page.keyboard.press("Shift+Tab");
  resultat.navigationArriere = await bouton.evaluate((element) => element !== document.activeElement);
  resultat.retourAuTab = await atteindreAuTab(page, bouton);
  if (!resultat.retourAuTab) return resultat;
  await page.keyboard.press("Enter");
  resultat.activeAuClavier = await bouton.getAttribute("aria-pressed") === "true";
  await attendreDonnees(page, role === "enfant" ? [...ATTENDUS.enfant, ...onglet.attendus] : onglet.attendus);
  resultat.panneauVisible = true;
  resultat.capture = await capture(page, `${role}-390-${onglet.id}`);
  return resultat;
}
async function parcourirClavier(page, rapport, role) {
  const erreurs = instrumenter(page);
  await ouvrirEtConnecter(page, rapport.base, role);
  for (const onglet of ongletsPour(role)) {
    const debut = { console: erreurs.console.length, http: erreurs.http.length };
    const resultat = await activerAuClavier(page, role, onglet);
    resultat.erreursConsole = erreurs.console.slice(debut.console); resultat.erreursHttp = erreurs.http.slice(debut.http);
    rapport.clavier.push(resultat);
  }
}
async function principal() {
  verifierEnvironnement();
  await mkdir(DOSSIER, { recursive: true });
  const rapport = { base: "", ecrans: [], clavier: [] };
  let vite, navigateur;
  try {
    const serveur = lancerVite(await portLibre());
    vite = serveur.enfant; // Conserver le PID avant readiness pour couvrir aussi son timeout.
    rapport.base = serveur.base; console.log(`[contrastes] Vite lancé sur ${serveur.base} (PID ${vite.pid})`);
    await attendreVite(serveur);
    navigateur = await chromium.launch();
    for (const viewport of VIEWPORTS) for (const role of ["enfant", "parent"]) {
      const contexte = await preparerContexte(navigateur, viewport);
      await parcourirEcrans(await contexte.newPage(), rapport, viewport, role);
      if (viewport.width === 390) await parcourirClavier(await contexte.newPage(), rapport, role);
      await contexte.close();
    }
  } catch (erreur) {
    rapport.erreur = String(erreur instanceof Error ? erreur.message : erreur);
  } finally {
    if (navigateur) await navigateur.close(); await arreterVite(vite);
  }
  const echecs = [];
  for (const ecran of rapport.ecrans) {
    if (ecran.contrastesBloquants) echecs.push(`${ecran.ecran} : contraste bloquant`);
    if (ecran.erreursConsole.length) echecs.push(`${ecran.ecran} : erreur console`); if (ecran.erreursHttp.length) echecs.push(`${ecran.ecran} : HTTP ≥ 500`);
    if (ecran.debordementHorizontal) echecs.push(`${ecran.ecran} : débordement horizontal`);
  }
  for (const onglet of rapport.clavier) {
    const complet = onglet.atteignableAuTab && onglet.navigationArriere && onglet.retourAuTab && onglet.activeAuClavier && onglet.panneauVisible && onglet.capture;
    if (!complet) echecs.push(`clavier ${onglet.role}/${onglet.onglet} : navigation, activation, panneau ou capture en échec`);
    if (onglet.erreursConsole.length) echecs.push(`clavier ${onglet.role}/${onglet.onglet} : erreur console`); if (onglet.erreursHttp.length) echecs.push(`clavier ${onglet.role}/${onglet.onglet} : HTTP ≥ 500`);
  }
  if (rapport.erreur) echecs.push(rapport.erreur);
  rapport.reussite = echecs.length === 0;
  await writeFile(resolve(DOSSIER, "rapport.json"), `${JSON.stringify(rapport, null, 2)}\n`, "utf8");
  if (echecs.length) process.exitCode = 1;
  console.log(`[contrastes] ${echecs.length ? `ÉCHEC : ${echecs.join(" | ")} ; rapport ${resolve(DOSSIER, "rapport.json")}` : `OK : ${rapport.ecrans.length} écrans et ${rapport.clavier.length} parcours clavier capturés.`}`);
}
principal().catch((erreur) => { console.error(`[contrastes] ERREUR : ${erreur instanceof Error ? erreur.message : erreur}`); process.exitCode = 1; });
