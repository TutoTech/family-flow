#!/usr/bin/env python3
"""Extrait l'URL de la pile Supabase locale depuis `supabase status -o json` et refuse tout hôte non local.

Garde-fou du harnais de concurrence : l'hôte est comparé par égalité sur l'autorité analysée par
urllib.parse.urlsplit, jamais par recherche de sous-chaîne. Toute query ou fragment est refusé : libpq y accepte
des paramètres (hostaddr, host, service…) qui dirigeraient la connexion hors de l'hôte validé. Les messages
d'erreur ne reprennent jamais l'URL.
Usage : supabase status -o json | python3 -I supabase/scripts/verifier_hote_local.py
"""
import json
import sys
import urllib.parse

SCHEMAS = {"postgresql", "postgres"}
HOTES_LOCAUX = {"127.0.0.1", "localhost"}


def extraire_url_locale(statut_json: str) -> str:
    try:
        statut = json.loads(statut_json)
    except json.JSONDecodeError:
        raise ValueError("statut non JSON") from None
    if not isinstance(statut, dict):
        raise ValueError("statut JSON inattendu")
    url = statut.get("DB_URL")
    if not isinstance(url, str):
        raise ValueError("champ DB_URL absent ou non textuel")
    parts = urllib.parse.urlsplit(url)
    if parts.query or parts.fragment or "?" in url or "#" in url:
        raise ValueError("paramètres de connexion en query ou fragment refusés")
    if "," in parts.netloc:
        raise ValueError("URI multi-hôtes refusée")
    if parts.scheme not in SCHEMAS:
        raise ValueError("schéma non pris en charge")
    if parts.hostname not in HOTES_LOCAUX:
        raise ValueError("hôte non local")
    try:
        port = parts.port
    except ValueError:
        raise ValueError("port invalide") from None
    if port is None:
        raise ValueError("port absent")
    return url


def main() -> int:
    try:
        url = extraire_url_locale(sys.stdin.read())
    except ValueError as erreur:
        print(f"URL de la pile locale refusée : {erreur}", file=sys.stderr)
        return 3
    sys.stdout.write(url)
    return 0


if __name__ == "__main__":
    sys.exit(main())
