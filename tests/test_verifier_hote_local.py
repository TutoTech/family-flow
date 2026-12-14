#!/usr/bin/env python3
"""Garde-fou du harnais de concurrence (CA-24) : seule la pile Supabase locale est atteignable.
URL fictives (example.test), sans vrai mot de passe. Exécution : python3 -m unittest discover -s tests
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(RACINE / "supabase" / "scripts"))

import verifier_hote_local

LOCALE = "postgresql://postgres:x@127.0.0.1:54322/postgres"
DISTANTE = "postgresql://u:x@db.example.test:5432/postgres"
DEGUISEE = "postgresql://u:x@db.example.test:5432/postgres?o=@127.0.0.1:1"
REFUSEES = {
    "query déguisée": json.dumps({"DB_URL": DEGUISEE}),
    "identifiants déguisés": json.dumps({"DB_URL": "postgresql://127.0.0.1:x@db.example.test:5432/postgres"}),
    "suffixe localhost": json.dumps({"DB_URL": "postgresql://u:x@localhost.example.test:5432/postgres"}),
    "suffixe 127.0.0.1": json.dumps({"DB_URL": "postgresql://u:x@127.0.0.1.example.test:5432/postgres"}),
    "schéma http": json.dumps({"DB_URL": "http://u:x@127.0.0.1:54322/postgres"}),
    "sans schéma": json.dumps({"DB_URL": "u:x@127.0.0.1:54322/postgres"}),
    "port non numérique": json.dumps({"DB_URL": "postgresql://u:x@127.0.0.1:abc/postgres"}),
    "port absent": json.dumps({"DB_URL": "postgresql://u:x@127.0.0.1/postgres"}),
    # Paramètres libpq en query ou URI multi-hôtes : ils peuvent diriger la connexion hors de l'hôte validé.
    "hostaddr en query": json.dumps({"DB_URL": LOCALE + "?hostaddr=192.0.2.10"}),
    "host en query": json.dumps({"DB_URL": LOCALE + "?host=db.example.test"}),
    "service en query": json.dumps({"DB_URL": LOCALE + "?service=distant"}),
    "query quelconque": json.dumps({"DB_URL": LOCALE + "?sslmode=disable"}),
    "fragment": json.dumps({"DB_URL": LOCALE + "#hostaddr=192.0.2.10"}),
    "multi-hôtes": json.dumps({"DB_URL": "postgresql://u:x@127.0.0.1:54322,db.example.test:5432/postgres"}),
    "JSON invalide": "pas du json",
    "DB_URL absent": json.dumps({"API_URL": LOCALE}),
    "DB_URL non textuel": json.dumps({"DB_URL": 54322}),
}


class TestExtraireUrlLocale(unittest.TestCase):
    def test_urls_locales_acceptees(self):
        for url in (LOCALE, LOCALE.replace("127.0.0.1", "localhost")):
            with self.subTest(url=url):
                self.assertEqual(verifier_hote_local.extraire_url_locale(json.dumps({"DB_URL": url})), url)

    def test_urls_refusees_sans_les_reprendre_dans_le_message(self):
        for cas, statut in REFUSEES.items():
            with self.subTest(cas=cas):
                with self.assertRaises(ValueError) as ctx:
                    verifier_hote_local.extraire_url_locale(statut)
                message = str(ctx.exception)
                for fragment in ("example.test", "127.0.0.1", "192.0.2.10", "postgresql://", "54322"):
                    self.assertNotIn(fragment, message)


class TestScriptConcurrenceGardeFou(unittest.TestCase):
    """Le script ne lance psql qu'après avoir validé l'URL donnée par `supabase status -o json`."""

    def lancer(self, statut, code=0, env_db_url=None, env_libpq=None):
        with tempfile.TemporaryDirectory() as dossier:
            faux = Path(dossier)
            (faux / "supabase").write_text(
                '#!/bin/sh\nif [ "$*" = "status -o json" ]; then printf \'%s\' "$FAUX_STATUT"; exit "${FAUX_CODE:-0}"; fi\nexit 99\n'
            )
            # Le faux psql consigne aussi les variables libpq qui pourraient rediriger la connexion.
            (faux / "psql").write_text('#!/bin/sh\nprintf \'%s|%s|%s|%s\\n\' "$*" "${PGHOSTADDR-}" "${PGHOST-}" "${PGSERVICE-}" >> "$TEMOIN_PSQL"\nexit 1\n')
            for nom in ("supabase", "psql"):
                (faux / nom).chmod(0o755)
            temoin = faux / "temoin_psql"
            env = {k: v for k, v in os.environ.items() if k != "DB_URL"}
            env.update(PATH=f"{faux}:{os.environ['PATH']}", FAUX_STATUT=statut, FAUX_CODE=str(code), TEMOIN_PSQL=str(temoin))
            if env_db_url:
                env["DB_URL"] = env_db_url
            env.update(env_libpq or {})
            res = subprocess.run(["bash", "supabase/scripts/test_concurrence_derniere_place.sh"], cwd=RACINE, env=env,
                                 capture_output=True, text=True, timeout=30)
            appels = temoin.read_text() if temoin.exists() else None
        for fragment in ("example.test", "127.0.0.1:54322", "postgresql://"):
            self.assertNotIn(fragment, res.stdout + res.stderr)
        return res, appels

    def test_d1_pile_arretee(self):
        res, appels = self.lancer("", code=1)
        self.assertEqual(res.returncode, 2)
        self.assertIn("pile Supabase locale arrêtée", res.stderr)
        self.assertIsNone(appels)

    def test_d2_a_d5_echec_ferme_avant_psql(self):
        for cas, statut in {"d2 hôte distant": json.dumps({"DB_URL": DISTANTE}),
                            "d3 distant déguisé": json.dumps({"DB_URL": DEGUISEE}),
                            "d4 URI invalide": json.dumps({"DB_URL": "postgresql://127.0.0.1:abc/postgres"}),
                            "d4b hostaddr en query": json.dumps({"DB_URL": LOCALE + "?hostaddr=192.0.2.10"}),
                            "d5 sortie non JSON": "pas du json"}.items():
            with self.subTest(cas=cas):
                res, appels = self.lancer(statut)
                self.assertEqual(res.returncode, 2)
                self.assertIsNone(appels)

    def test_d6_db_url_de_l_environnement_ignoree(self):
        res, appels = self.lancer(json.dumps({"DB_URL": LOCALE}), env_db_url=DISTANTE)
        self.assertNotEqual(res.returncode, 0)
        self.assertIsNotNone(appels)
        self.assertIn("127.0.0.1", appels)
        self.assertNotIn("example.test", appels)

    def test_d7_variables_libpq_de_l_environnement_ignorees(self):
        res, appels = self.lancer(json.dumps({"DB_URL": LOCALE}),
                                  env_libpq={"PGHOSTADDR": "192.0.2.10", "PGHOST": "db.example.test", "PGSERVICE": "distant"})
        self.assertIsNotNone(appels)
        for valeur in ("192.0.2.10", "example.test", "distant"):
            self.assertNotIn(valeur, appels)


if __name__ == "__main__":
    unittest.main()
