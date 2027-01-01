# Guide de Déploiement et d'Exploitation — Stop-Repeat

Ce document détaille l'architecture de déploiement, les procédures d'exploitation, le protocole de rollback et les vérifications de santé pour Stop-Repeat (`family-flow`).

---

## 1. Architecture Globale

Le pipeline de déploiement et de sécurité de Stop-Repeat suit le standard industriel éprouvé sur PedagogIA :

```
[ Développeur ]
       │
       ▼ (git push)
[ GitHub : main ]
       ├──────────────────────────────────────────┐
       ▼                                          ▼
[ GitHub Actions : ci.yml ]             [ GitLab Ultimate : Mirror ]
  (Tests, Lint, deja_teste.py)           (SAST, Secrets, Deps, Container)
       │                                          │
       ▼ (succès)                                 ▼
[ GitHub Actions : image.yml ]          [ New Relic Security Event ]
  1. Construire : GHCR image
     (BuildKit secrets, Vite Sentry)
  2. Déployer : commit sur `production`
       │
       ▼ (webhook GitHub du dépôt, événement push)
[ Coolify de server2 ]
  Mode : Docker Compose
  Branche : `production`
  Build : AUCUN (zéro CPU)
  Pull : ghcr.io/tutotech/family-flow:<sha>
       │
       ▼
[ GitHub Actions : image.yml (suite) ]
  3. Vérifier : polling https://stop-repeat.tutotech.org/version.json
  4. Nettoyer : rétention des 30 dernières images GHCR
```

---

## 2. Déploiement Continu (CD)

### Déclenchement automatique
Chaque commit fusionné ou poussé sur `main` déclenche le workflow `.github/workflows/image.yml` :
1. **Construction & Publication** :
   - L'image Docker est construite avec Docker BuildKit et publiée sous `ghcr.io/tutotech/family-flow:<sha>` et `ghcr.io/tutotech/family-flow:main`.
   - Les sourcemaps sont transmises de manière sécurisée à Sentry via le secret BuildKit `sentry_auth_token` sans fuiter dans les layers Docker (`filesToDeleteAfterUpload: ["./dist/**/*.map"]`).
   - Le fichier `dist/version.json` est généré avec le SHA du commit et l'horodatage UTC.
2. **Épinglage sur la branche `production`** :
   - Le script `.github/scripts/compose_production.py` génère un fichier `docker-compose.yml` pointant explicitement sur `ghcr.io/tutotech/family-flow:<sha>`.
   - Le commit est poussé sur la branche orpheline `production`.
3. **Déploiement Coolify** :
   - Coolify détecte la mise à jour de la branche `production`.
   - Coolify exécute `docker compose pull` puis `docker compose up -d` sans reconstruire l'image sur le serveur.
4. **Vérification en ligne** :
   - Le script `.github/scripts/verifier_deploiement.py` sonde `https://stop-repeat.tutotech.org/version.json` jusqu'à validation de la version (timeout 5 minutes, tolérance aux erreurs transitoires 502/503).
5. **Nettoyage GHCR** :
   - Le script `.github/scripts/nettoyer_ghcr.py` conserve les 30 versions les plus récentes de l'image de package tout en sanctuarisant la version actuellement en production.

---

## 3. Procédure de Retour Arrière (Rollback)

En cas d'incident en production, le retour arrière est quasi-instantané (< 30 secondes) :

1. Se rendre dans l'onglet **Actions** du dépôt GitHub : `https://github.com/TutoTech/family-flow/actions/workflows/image.yml`.
2. Cliquer sur **Run workflow** :
   - **Commit SHA à déployer** : Renseigner le hash (7 à 40 caractères) de la version saine antérieure.
   - **skip_verifier** : Laisser à `false` (ou passer à `true` uniquement en cas d'urgence opérationnelle).
3. Cliquer sur **Run workflow**.

**Pourquoi c'est instantané ?**
L'image Docker du commit antérieur existant déjà sur GHCR, l'étape de construction est sautée (`existe=oui`). Le workflow met immédiatement à jour la branche `production` avec l'image épinglée. Coolify télécharge et démarre le conteneur immédiatement.

### Migrations non rétrocompatibles : script obligatoire avant le retour arrière

Un retour arrière ne remet que l'image. La base n'est jamais ramenée en arrière : la tâche planifiée du backend
(toutes les 5 minutes) lit le commit en ligne, applique ses migrations qui manquent et recopie ses Edge Functions,
mais elle ne retire aucune migration et ne rejoue pas une migration déjà enregistrée dans
`supabase_migrations.schema_migrations`. En production, l'ordre réel est donc : interface, puis migration et Edge
Functions, jusqu'à 5 minutes plus tard.

Certaines migrations ne fonctionnent pas avec l'image précédente. Pour celles-ci, le dossier `supabase/retour-arriere/`
fournit deux scripts, à exécuter à la main avec le rôle `postgres` (`psql "<URL de la base>" -v ON_ERROR_STOP=1 -f
<script>`). Ils sont rejouables.

> ⚠️ **Ne jamais remettre en ligne une image antérieure à `20261222200000_verification_pin_serveur.sql` sans avoir
> d'abord exécuté `supabase/retour-arriere/20261222200000_avant_retour_version_precedente.sql`.** Sans ce script,
> l'image précédente ne peut plus faire aucune action parentale (validation, récompenses, réglages).

1. Exécuter `20261222200000_avant_retour_version_precedente.sql` (quelques millisecondes ; il affiche
   `compatibilite_version_precedente = t`).
2. Lancer le retour arrière de l'image (étapes ci-dessus).
3. Quand une image contenant cette migration est de nouveau en ligne, exécuter
   `20261222200000_apres_retour_version_actuelle.sql` (il affiche `compatibilite_version_precedente = f`). Sans lui,
   la vérification du code PIN côté serveur reste désactivée.

Pendant le retour arrière, les codes PIN changés dans l'une ou l'autre version restent valables dans les deux.

---

## 4. Test et Prévisualisation en Local

Pour tester l'image de production localement avant un déploiement :

```bash
# 1. Compiler l'image localement avec BuildKit
docker build -t family-flow:local .

# 2. Démarrer avec docker-compose
docker compose up -d

# 3. Vérifier le bon fonctionnement
curl -s http://localhost:8080/version.json
# Attendu: {"version":"dev","built_at":"..."}

# 4. Ouvrir dans le navigateur
# http://localhost:8080
```

---

## 5. Hébergement et configuration Coolify

Depuis le 2026-12-12, le frontend **et** le Supabase auto-hébergé tournent sur **server2** (VM Debian gérée par
Coolify), et non plus sur le serveur Azure `server.tutotech.org`. Les noms de domaine et les clés JWT sont restés les
mêmes : rien n'a changé pour les utilisateurs.

Application `stop-repeat` (frontend) dans le Coolify de server2 :
- **Source** : dépôt public `TutoTech/family-flow`, branche **`production`** (réécrite par `image.yml`, jamais à la main)
- **Build Pack** : `Docker Compose`, fichier `/docker-compose.yml` de la branche `production`
- **Image** : `ghcr.io/tutotech/family-flow:<sha>` ; le paquet GHCR est **public** (il ne contient que des valeurs
  publiques : URL Supabase, clé anonyme, DSN Sentry), aucun jeton de lecture n'est nécessaire
- **Déclenchement** : webhook GitHub du dépôt (événement `push`) vers le Coolify de server2, signé par un secret rangé
  dans OpenBao ; l'adresse publique n'accepte que ce chemin, en `POST`
- **Domaine** : `https://stop-repeat.tutotech.org`

Service `stop-repeat-supabase` (backend) dans le même Coolify :
- Supabase auto-hébergé en 13 conteneurs (PostgreSQL 15.8, Kong, GoTrue, PostgREST, Realtime, Storage, Edge Runtime…),
  versions d'images figées ; API publique `https://supabase.tutotech.org`, Studio réservé au réseau privé
- Les Edge Functions de `supabase/functions/` sont copiées dans le volume `functions` du service : une modification
  d'Edge Function **n'est pas** déployée par `image.yml` ; la tâche planifiée du backend (toutes les 5 minutes) recopie
  celles du commit en ligne et applique ses migrations (voir la section 3)
- Tâches planifiées (`pg_cron`) : `daily-task-reset` (05:00 UTC), `task-reminders` (toutes les 15 min),
  `cleanup-evidence-photos` (toutes les heures : appelle l'Edge Function du même nom, qui supprime les photos
  expirées par l'API Storage, seulement si leur clé est rangée sous `<family_id>/<task_instance_id>/` de leur
  propre tâche ; sinon seule la ligne est effacée)
- Appels de la base vers les Edge Functions (push à chaque notification, purge des photos) : fonction
  `private.invoke_edge_function()`, qui lit dans **Vault** la clé `service_role_key` (obligatoire) et l'adresse
  `edge_functions_url` (facultative, `http://kong:8000/functions/v1` par défaut). Ces secrets se créent une fois par
  environnement avec `vault.create_secret(...)` (voir la migration `20261213120000_appels_edge_functions_par_vault.sql`) ;
  sans eux, les appels sont ignorés avec un avertissement dans les journaux de Postgres
- Sauvegarde chiffrée chaque nuit (base, fichiers Storage, fonctions) et restauration testée

---

## 6. Satellite de Sécurité GitLab Ultimate

Le miroir privé `tutotech.org/family-flow` sur GitLab bénéficie des 50 000 minutes annuelles gratuites du programme GitLab for Nonprofits :
- **SAST (Semgrep)** : Analyse statique de code à chaque synchronisation.
- **Secret Detection (Gitleaks)** : Analyse automatique des fuites potentielles de clés ou mots de passe.
- **Dependency Scanning (Gemnasium)** : Analyse des vulnérabilités dans l'arbre des dépendances npm.
- **Container Scanning (Trivy)** : Analyse des vulnérabilités de l'image `ghcr.io/tutotech/family-flow:main`.
- **DAST** : Analyse dynamique hebdomadaire planifiée sur `https://stop-repeat.tutotech.org`.
- **Télémétrie New Relic** : Envoi automatique du récapitulatif de sécurité à New Relic (`scripts/notify-newrelic.py`).

---

## 7. Gestion des Secrets

**Construction de l'image (GitHub Actions)** : les valeurs `VITE_*` sont figées dans le JavaScript au moment de la
construction ; elles sont publiques par nature (ne jamais y mettre un secret serveur).

| Réglage GitHub Actions | Type | Valeur attendue |
|---|---|---|
| `VITE_SUPABASE_URL` | variable | `https://supabase.tutotech.org` |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | secret | `ANON_KEY` du Supabase auto-hébergé |
| `VITE_SENTRY_DSN`, `VITE_SENTRY_ENVIRONMENT`, `SENTRY_ORG`, `SENTRY_PROJECT` | variables | Projet Sentry `tutotech/stop-repeat-family-flow` |
| `SENTRY_AUTH_TOKEN` | secret | Jeton Sentry (envoi des sourcemaps) |

> ⚠️ Plus aucune valeur de repli (issue #53) : si `VITE_SUPABASE_URL` ou `VITE_SUPABASE_PUBLISHABLE_KEY` manque,
> `vite build` échoue, et `image.yml` refuse en plus une URL en `*.supabase.co` (ancien backend Lovable). Du
> 2026-11-09 au 2026-12-12, des replis vers ce backend disparu avaient produit un site construit mais inutilisable.
> La variable `VITE_SUPABASE_PROJECT_ID` n'est plus lue et peut être supprimée de GitHub.

**Supabase (serveur)** : tous les secrets (clés JWT, mot de passe Postgres, clés de chiffrement, SMTP, Stripe, VAPID,
Google OAuth) sont dans le coffre **OpenBao** de server2 ; Coolify ne garde que des références vers le coffre. Ne
jamais faire tourner (« rotation ») les clés JWT sans plan : toutes les sessions et la clé intégrée au frontend
seraient invalidées. L'Edge Function `create-payment` lit l'identifiant du prix Stripe du Plan Famille dans la variable
`STRIPE_PRICE_ID_FAMILY` : ce n'est pas un secret, mais elle est obligatoire (sans elle, la fonction répond
`payment_not_configured` et aucun achat n'est possible).
L'Edge Function `verify-payment` lit la même variable : seule une session dont tous les articles ont ce prix active le
plan ; sans elle, elle répond 500 `payment_not_configured` et n'active rien.
Elle lit aussi `PUBLIC_SITE_URL`, l'origine publique du frontend (ici `https://stop-repeat.tutotech.org`, pas un
secret) : c'est la seule base de `success_url` et `cancel_url`, l'en-tête `Origin` de l'appelant n'est jamais utilisé.
Absente ou invalide (autre que `https`, ou `http` hors `localhost` et `127.0.0.1`), la fonction utilise l'origine de
production et l'écrit dans le journal (`PUBLIC_SITE_URL absent` ou `invalide`) ; seule l'origine est gardée (chemin
et requête ignorés).
`PUBLIC_SITE_URL` fixe aussi l'origine CORS de toutes les Edge Functions appelées par le navigateur : elle seule est
autorisée (`Access-Control-Allow-Origin`). Les mêmes règles de repli s'appliquent : absente ou invalide, l'origine est
`https://stop-repeat.tutotech.org` et chaque fonction le journalise au démarrage
(`<fonction> : PUBLIC_SITE_URL absent, origine CORS par défaut`, ou `invalide`).

**Webhook Stripe** : l'Edge Function `stripe-webhook` (chemin `/functions/v1/stripe-webhook` du Supabase auto-hébergé)
active le Plan Famille à la réception d'un paiement et le révoque sur remboursement total. Elle est appelée par Stripe
**sans JWT** : la passerelle ne doit pas exiger de jeton pour cette fonction, l'authenticité venant de la signature
`Stripe-Signature`. Variables lues : `STRIPE_WEBHOOK_SECRET` (secret de signature fourni par Stripe à l'enregistrement
de l'adresse, à ranger dans le coffre ; sans lui, la fonction répond 500 `webhook_not_configured`), `STRIPE_SECRET_KEY`
(lecture des articles de la session), `STRIPE_PRICE_ID_FAMILY` (seul prix qui active le plan ; sans lui, les paiements
reçoivent 500 et Stripe les renverra), `SUPABASE_URL` et `SUPABASE_SERVICE_ROLE_KEY`. Événements à abonner chez Stripe :
`checkout.session.completed`, `checkout.session.async_payment_succeeded` et `charge.refunded` ; tout autre événement est
acquitté et ignoré. Ordre de mise en service : migration `…_webhook_stripe.sql`, copie des Edge Functions, puis
enregistrement de l'adresse chez Stripe.

---

## 8. En-têtes de sécurité HTTP

**Où ils sont posés.** Le TLS est terminé en amont par le proxy de Coolify (server2) ; le conteneur nginx écoute en
HTTP sur le port 8080 et c'est lui qui émet les en-têtes de sécurité, relayés tels quels par le proxy. Dans nginx, un
`add_header` placé dans une `location` annule l'héritage de ceux du niveau `server` (issue #81) : les en-têtes sont donc
regroupés dans `/etc/nginx/snippets/en-tetes-securite.conf`, inclus dans **chaque** `location` de `nginx.conf`, tous avec
`always` (ils accompagnent aussi les 404). Toute nouvelle `location` doit inclure ce fichier ; le test
`tests/test_nginx_en_tetes.py` échoue sinon.

| En-tête | Valeur |
|---|---|
| `X-Frame-Options` | `SAMEORIGIN` |
| `X-Content-Type-Options` | `nosniff` |
| `Referrer-Policy` | `strict-origin-when-cross-origin` |
| `Permissions-Policy` | `camera=(self), microphone=(), geolocation=()` |
| `Strict-Transport-Security` | `max-age=31536000` |
| `Content-Security-Policy` | calculée à la construction de l'image (ci-dessous) |

**HSTS.** `max-age=31536000` (un an), **sans** `includeSubDomains` (les autres sous-domaines ne relèvent pas de
l'application) et **sans** `preload` (quasi irréversible). Un navigateur ignore HSTS sur un accès HTTP direct au
conteneur ; il ne s'applique qu'à travers le proxy HTTPS. Retour arrière : passer la valeur à `max-age=0` dans
`nginx/generer-en-tetes-securite.sh` et déployer, les navigateurs oublient alors la règle à la visite suivante.

**CSP.** Le fichier est écrit par `nginx/generer-en-tetes-securite.sh` dans l'étage `builder` du `Dockerfile`, à partir
des mêmes valeurs publiques que le bundle : `VITE_SUPABASE_URL` (origine autorisée en `img-src` et `connect-src`, plus
son équivalent `wss://` pour Realtime) et `VITE_SENTRY_DSN` (origine de l'ingestion Sentry en `connect-src`, la clé du
DSN n'est jamais recopiée ; DSN vide = aucune origine Sentry). `VITE_SUPABASE_URL` doit être en `https://` ; sinon,
comme pour toute valeur invalide, la construction de l'image échoue et la production garde l'image précédente.
L'inventaire de chaque directive (polices Google, Stripe en simple lien de navigation, etc.) est commenté en tête du
script.

**Script en ligne d'`index.html`.** Le script qui pose le skin avant le premier rendu est autorisé par son empreinte
`sha256` (constante `EMPREINTE_SCRIPT_EN_LIGNE` du générateur). S'il change, recalculer l'empreinte après
`npm run build` et la reporter dans le script :

```bash
python3 -c "import re,hashlib,base64;s=open('dist/index.html',encoding='utf-8').read();m=re.findall(r'<script>(.*?)</script>',s,re.S);print(len(m),'sha256-'+base64.b64encode(hashlib.sha256(m[0].encode()).digest()).decode())"
```

Le test `test_empreinte_script_en_ligne` échoue tant que l'empreinte n'est pas à jour.

**Cache.** Un seul `Cache-Control` par réponse : fichiers hachés de Vite en `public, max-age=2592000, immutable`
(seulement sur les réponses 200, une 404 n'est jamais mise en cache comme immuable) ; `index.html`, routes de l'SPA,
`version.json`, `robots.txt` et le service worker `sw-push.js` en `no-store, no-cache, must-revalidate`.

**Diagnostic d'un blocage CSP.** Dans la console du navigateur, un message « Refused to … because it violates the
following Content Security Policy directive » indique la directive en cause. Vérifier les en-têtes servis avec
`curl -sI https://stop-repeat.tutotech.org/dashboard`. En cas de blocage en production, revenir immédiatement à la
version précédente par la procédure de la section 3, puis corriger le générateur.
