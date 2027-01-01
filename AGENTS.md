# AGENTS.md — Contrat de développement de Stop Repeat (`family-flow`)

> **Source unique de vérité** pour tous les agents IA (`Architecte-StopRepeat`, `Codeur-StopRepeat`, `Relecteur-StopRepeat`, `Gardien-Securite`, `Livreur`, `Sentinelle` ou tout agent local) et les humains travaillant sur `TutoTech/family-flow`.
>
> **Règles d'or :**
> 1. **Toujours en français** : messages de commit, titres et descriptions de PR, commentaires de revue, commentaires de code ajoutés (expliquer **pourquoi**, pas **quoi**) et documentation.
> 2. **Mode 100 % non-interactif** : toute commande ci-dessous tourne sans prompt humain ni mode `watch` bloquant.
> 3. **Zéro secret en clair** : ne jamais commiter, afficher ou journaliser de clé/token (`service_role` Supabase, jeton Sentry, mot de passe). Les variables `VITE_*` sont exposées au navigateur et ne doivent jamais contenir de secret serveur.

---

## 1. Vue d'ensemble & Stack technique

* **Description :** **Stop Repeat** (`stop-repeat.tutotech.org`) — application web familiale (mobile-first) de gestion des tâches récurrentes, points, récompenses, objectifs d'épargne et pénalités éducatives.
* **Branche principale :** `main` — **tout push/fusion sur `main` déclenche `.github/workflows/image.yml`**, qui construit l'image `ghcr.io/tutotech/family-flow:<commit>`, met à jour la branche `production` suivie par Coolify puis vérifie `https://stop-repeat.tutotech.org/version.json`. **Ne jamais pousser `production` à la main.**
* **Stack :**
  * Frontend : React 18 + TypeScript 5 + Vite (`vite.config.ts`) + Tailwind CSS 3 + shadcn/ui (Radix UI) + TanStack Query + React Hook Form + Zod + i18next + Sentry
  * Données & Auth : Supabase (`supabase/migrations/`, `supabase/functions/`, politiques RLS par foyer)
  * Tests : Vitest (`vitest run`) + Testing Library (`@testing-library/react`, `jsdom`) + `pytest`/`unittest` pour `tests/test_ci_scripts.py`
* **Gestionnaire de paquets :** `npm` (`package-lock.json` — utiliser `npm ci` pour installer).
* **CI de référence (économie de minutes GitHub Actions) :**
  * **GitHub Actions** : `ci.yml` (lint non bloquant, `tsc --noEmit`, tests unitaires frontend + scripts CI, `vite build`) sur PR et `main` ; `image.yml` au merge sur `main`.
  * **GitLab Ultimate** (`.gitlab-ci.yml`, 50 000 min/an) : satellite de sécurité (SAST Semgrep, Secret Detection Gitleaks, Dependency Scanning, Container Scanning, DAST).

---

## 2. Cartographie du dépôt

```text
.
├── src/
│   ├── components/           # Composants UI & shadcn/ui
│   ├── pages/                # Pages (tableau de bord parent/enfant, boutique, calendrier…)
│   ├── hooks/                # Hooks métier (foyer, tâches, points, profils)
│   ├── integrations/         # Client & types Supabase
│   ├── i18n/                 # Traductions i18next (maintenir les clés cohérentes)
│   ├── lib/ & utils/         # Utilitaires purs
│   └── test/                 # Tests unitaires Vitest
├── supabase/
│   ├── migrations/           # Migrations SQL & politiques RLS (immuables une fois publiées)
│   └── functions/            # Edge Functions Supabase
├── public/                   # Assets statiques & Service Worker push (sw-push.js)
├── tests/                    # Tests Python des scripts CI/CD (.github/scripts/)
├── .github/workflows/        # ci.yml et image.yml [PROTÉGÉ]
├── .gitlab-ci.yml            # Scans sécurité GitLab Ultimate [PROTÉGÉ]
├── eslint.config.js          # Config ESLint [PROTÉGÉ]
├── tsconfig*.json            # Config TypeScript [PROTÉGÉ]
└── AGENTS.md                 # Ce fichier [PROTÉGÉ]
```

* **Fichiers/dossiers générés (NE PAS modifier à la main) :** `dist/`, `node_modules/`.

---

## 3. Commandes canoniques (Non-interactives & Locales d'abord)

> **Économie de minutes GitHub Actions :** exécuter **100 % des vérifications locales avant le premier `git push`**.

| Étape | Commande exacte | Attendu |
|---|---|---|
| **Installation** | `npm ci` | Réutiliser `node_modules` si à jour |
| **Typecheck** | `npx tsc --noEmit` | Code retour `0` (strictement bloquant) |
| **Linter** | `npm run lint` | Ne jamais introduire de nouvelle erreur ni de nouveau `any` |
| **Tests unitaires frontend** | `npm test` (`vitest run`) | Code retour `0`, sans mode watch |
| **Tests scripts CI (si touchés)** | `python3 -m unittest discover -s tests` | Code retour `0` |
| **Build de production** | `npm run build` | Code retour `0` (`vite build`) |

---

## 4. Vérification visuelle autonome (`playwright-mcp`)

Stop Repeat est utilisé au quotidien **sur smartphone** par les parents et les enfants. Toute PR touchant `src/` ou `public/` exige un contrôle visuel via `playwright-mcp` :

1. Démarrer un serveur local éphémère sur un port libre : `npm run preview -- --port <PORT_LIBRE> --host 127.0.0.1` (après `npm run build`) ou `npm run dev -- --port <PORT_LIBRE> --host 127.0.0.1`.
2. Vérifier en **mobile (`390×844`)** ET en **desktop (`1440×900`)** :
   * 0 erreur console, 0 requête HTTP 5xx, aucun débordement horizontal.
   * Zones tactiles confortables, lisibilité, cohérence des thèmes clair/sombre.
3. **Arrêter immédiatement le serveur éphémère** (`kill` / `trap`) avant de terminer la tâche.

---

## 5. Règles métier, sécurité & anti-contournement

* **Isolation par foyer (RLS Supabase) :** toute nouvelle table ou requête Supabase doit cloisonner strictement les données par foyer (`family_id`) et respecter le contrôle parental (code PIN sur changement de profil et impersonation).
* **Traductions (`i18n`) :** ne pas coder en dur des libellés visibles si le composant utilise `useTranslation()` ; maintenir les clés de traduction cohérentes (français soigné).
* **Migrations Supabase :** ne jamais modifier une migration déjà publiée dans `supabase/migrations/` ; toujours en ajouter une nouvelle horodatée.
* **Seed de démonstration :** `supabase/seed.sql` est réservé à la pile locale de la CLI ; ne jamais l'exécuter avec psql dans le conteneur `db` de server2, où l'on n'applique que les fichiers de `supabase/migrations/`.
* **Anti-contournement :** interdiction stricte d'`eslint-disable`, `@ts-ignore`, `@ts-expect-error`, `test.skip`, ou de suppression/affaiblissement d'un test existant sans accord explicite dans la spec.
* **Branches & PR :** travailler sur `feat/<ticket-id>-<slug>` ou `fix/<ticket-id>-<slug>`, inclure `Closes <TICKET-ID>` dans la description de la PR, et ne jamais pousser directement sur `main` ou `production`.
* **Issues GitHub :** un agent qui crée une issue (`gh issue create`, API) suit le formulaire de son type dans `.github/ISSUE_TEMPLATE/` (`bug.yml`, `evolution.yml` ou `entretien.yml`) : mêmes étiquettes (`labels`), et chaque rubrique obligatoire sous un titre `### <label exact>`. Pour une liste, recopier une des options telle quelle. Une rubrique dont l'information manque reste vide : l'import Multica marque alors le ticket `a-completer`.
