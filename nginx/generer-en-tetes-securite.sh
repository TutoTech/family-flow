#!/bin/sh
# Écrit sur stdout le fichier d'en-têtes de sécurité inclus dans chaque `location` de nginx.conf (issue #81).
# Lancé à la construction de l'image (étage builder du Dockerfile) et par tests/test_nginx_en_tetes.py.
#
# Entrées (valeurs publiques, déjà figées dans le bundle par Vite) :
#   VITE_SUPABASE_URL  obligatoire, https://hôte[:port][/chemin] ; seule l'origine est reprise
#   VITE_SENTRY_DSN    facultative (vide ou absente = pas de Sentry) ; la clé publique n'est jamais recopiée
#
# Les valeurs sont insérées dans une chaîne nginx entre guillemets : les expressions ci-dessous n'admettent dans
# l'origine ni guillemet, ni point-virgule, ni `$`, ni espace, et toute valeur sur plusieurs lignes est refusée
# (grep travaille ligne par ligne). Une valeur invalide arrête tout : rien sur stdout, code retour 1, et donc
# échec de la construction de l'image plutôt qu'une CSP fausse en production.
#
# Inventaire de la CSP :
#   script-src  : le bundle Vite (même origine) et le script en ligne d'index.html qui pose le skin avant le
#                 premier rendu, autorisé par son empreinte (pas de 'unsafe-inline').
#   style-src   : 'unsafe-inline' car sonner injecte un <style> et src/components/ui/chart.tsx en écrit un ;
#                 polices Google importées par src/index.css.
#   img-src     : Supabase Storage (URL signées des avatars et des photos de preuve), data: et blob: pour les
#                 aperçus locaux.
#   connect-src : API Supabase (REST, Auth, Storage, Edge Functions) et Realtime en wss://, Sentry si configuré
#                 (sans replay, donc aucun worker blob:).
#   Stripe      : redirection (navigation) vers la page Checkout hébergée par Stripe, ni Stripe.js ni iframe : aucune directive.
#   OAuth Google: navigation via Supabase, aucune directive.
set -eu
export LC_ALL=C

# Empreinte du contenu du <script> en ligne d'index.html : à recalculer si ce script change
# (commande dans docs/deployment.md, section 8) ; le test test_empreinte_script_en_ligne échoue sinon.
EMPREINTE_SCRIPT_EN_LIGNE="sha256-9gDr5YQZA2smHaXFO0/7aIJJG3eAx1RdTOualmYop7Q="

NL=$(printf '\nx')
NL=${NL%x}
CR=$(printf '\r')

# Vrai si la valeur tient sur une seule ligne et correspond entièrement à l'expression étendue donnée.
valeur_valide() {
    case "$1" in
        *"$NL"* | *"$CR"*) return 1 ;;
    esac
    printf '%s\n' "$1" | grep -Eq "$2"
}

supabase_url=${VITE_SUPABASE_URL:-}
if ! valeur_valide "$supabase_url" '^https://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/.*)?$'; then
    echo "Erreur : VITE_SUPABASE_URL absente ou invalide (https://hôte[:port] attendu)." >&2
    exit 1
fi
supabase=$(printf '%s\n' "$supabase_url" | sed -E 's#^(https://[A-Za-z0-9.-]+(:[0-9]{1,5})?).*$#\1#')
supabase_wss="wss://${supabase#https://}"

sentry=""
sentry_dsn=${VITE_SENTRY_DSN:-}
if [ -n "$sentry_dsn" ]; then
    if ! valeur_valide "$sentry_dsn" '^https://[A-Za-z0-9:]+@[A-Za-z0-9.-]+(:[0-9]{1,5})?/[A-Za-z0-9/_-]+$'; then
        echo "Erreur : VITE_SENTRY_DSN invalide (https://clé@hôte/projet attendu)." >&2
        exit 1
    fi
    sentry=" $(printf '%s\n' "$sentry_dsn" | sed -E 's#^https://[^@]+@([A-Za-z0-9.-]+(:[0-9]{1,5})?)/.*$#https://\1#')"
fi

csp="default-src 'self'; script-src 'self' '$EMPREINTE_SCRIPT_EN_LIGNE'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob: $supabase; connect-src 'self' $supabase $supabase_wss$sentry; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"

printf '%s\n' \
    "# Généré par nginx/generer-en-tetes-securite.sh à la construction de l'image : ne pas modifier à la main." \
    'add_header X-Frame-Options "SAMEORIGIN" always;' \
    'add_header X-Content-Type-Options "nosniff" always;' \
    'add_header Referrer-Policy "strict-origin-when-cross-origin" always;' \
    'add_header Permissions-Policy "camera=(self), microphone=(), geolocation=()" always;' \
    'add_header Strict-Transport-Security "max-age=31536000" always;' \
    "add_header Content-Security-Policy \"$csp\" always;"
