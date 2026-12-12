# Déploiement Coolify

Coolify ne construit rien : il suit la branche **`production`**, réécrite automatiquement par
`.github/workflows/image.yml` à chaque fusion dans `main` (image `ghcr.io/tutotech/family-flow:<commit>`
construite par GitHub Actions). Ne jamais pousser `production` à la main.

Détail du circuit et retour arrière : [docs/deployment.md](docs/deployment.md).
