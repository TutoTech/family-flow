# syntax=docker/dockerfile:1.7

# ---------- Build stage ----------
FROM node:22-alpine AS builder
WORKDIR /app

# Install deps first for better cache
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund

# Configuration Supabase figée à la construction (build-args de image.yml) ; vite.config.ts échoue si elle manque
ARG VITE_SUPABASE_URL
ARG VITE_SUPABASE_PUBLISHABLE_KEY
ENV VITE_SUPABASE_URL=$VITE_SUPABASE_URL
ENV VITE_SUPABASE_PUBLISHABLE_KEY=$VITE_SUPABASE_PUBLISHABLE_KEY

# Version and Sentry build-time config
ARG APP_VERSION
ARG VITE_SENTRY_DSN
ARG VITE_SENTRY_ENVIRONMENT
ARG VITE_SENTRY_RELEASE
ARG SENTRY_ORG
ARG SENTRY_PROJECT
ENV APP_VERSION=$APP_VERSION \
    VITE_SENTRY_DSN=$VITE_SENTRY_DSN \
    VITE_SENTRY_ENVIRONMENT=$VITE_SENTRY_ENVIRONMENT \
    VITE_SENTRY_RELEASE=$VITE_SENTRY_RELEASE \
    SENTRY_ORG=$SENTRY_ORG \
    SENTRY_PROJECT=$SENTRY_PROJECT

COPY . .
# SENTRY_AUTH_TOKEN is mounted via BuildKit secret to avoid persisting credentials in image layers
RUN --mount=type=secret,id=sentry_auth_token \
    SENTRY_AUTH_TOKEN=$(cat /run/secrets/sentry_auth_token 2>/dev/null || echo "") \
    npm run build
# En-têtes de sécurité (CSP comprise) calculés depuis les mêmes valeurs publiques que le bundle (issue #81).
# Une valeur invalide fait échouer la construction : la production garde alors l'image précédente.
RUN sh nginx/generer-en-tetes-securite.sh > /app/en-tetes-securite.conf

# ---------- Runtime stage ----------
FROM nginxinc/nginx-unprivileged:1.30-alpine

# Correctifs Alpine appliqués à chaque construction : l'image de base n'est mise à jour qu'à ses publications,
# donc on remonte les paquets système (libcrypto3, libssl3, brotli-libs, libexpat, libxml2, libpng, curl…)
# dès la construction. La variable APP_VERSION (build-arg différent à chaque commit, transmis par image.yml)
# est référencée dans la couche pour que BuildKit/GHA ne la reprenne pas du cache d'un commit précédent.
ARG APP_VERSION=dev
USER root
RUN echo "APP_VERSION=${APP_VERSION}" && apk upgrade --no-cache
# On repasse en utilisateur sans privilèges (101, uid « nginx » de l'image upstream) avant de copier les fichiers
# et d'exécuter nginx : l'image publiée ne doit jamais tourner en root.
USER 101

COPY --from=builder /app/dist /usr/share/nginx/html
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=builder /app/en-tetes-securite.conf /etc/nginx/snippets/en-tetes-securite.conf
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=5s --retries=5 \
  CMD wget -qO- http://127.0.0.1:8080/ || exit 1
