#!/usr/bin/env python3
"""Garde-fou des migrations Supabase (WORK-496) : chaque fichier de supabase/migrations/
porte un préfixe horodaté de 14 chiffres, et ce préfixe est unique (le CLI Supabase s'en
sert comme version dans schema_migrations). Exécution : python3 -m unittest discover -s tests
"""
import re
import tempfile
import unittest
from collections import defaultdict
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
DOSSIER_MIGRATIONS = RACINE / "supabase" / "migrations"
MOTIF = re.compile(r"^(\d{14})_.+\.sql$")


def verifier_migrations(dossier: Path) -> None:
    """Lève AssertionError si un nom est malformé ou si une version est dupliquée."""
    par_version = defaultdict(list)
    for fichier in sorted(dossier.glob("*.sql")):
        correspondance = MOTIF.match(fichier.name)
        if correspondance is None:
            raise AssertionError(
                f"Nom de migration invalide (attendu AAAAMMJJHHMMSS_nom.sql) : {fichier.name}"
            )
        par_version[correspondance.group(1)].append(fichier.name)
    doublons = {version: noms for version, noms in par_version.items() if len(noms) > 1}
    if doublons:
        details = "; ".join(f"{version} : {', '.join(noms)}" for version, noms in sorted(doublons.items()))
        raise AssertionError(f"Version de migration dupliquée — {details}")


def _creer(dossier: Path, noms: list) -> None:
    for nom in noms:
        (dossier / nom).write_text("select 1;\n", encoding="utf-8")


class TestMigrationsSupabase(unittest.TestCase):
    def test_migrations_depot_sans_doublon(self):
        self.assertTrue(DOSSIER_MIGRATIONS.is_dir())
        verifier_migrations(DOSSIER_MIGRATIONS)

    def test_dossier_valide(self):
        with tempfile.TemporaryDirectory() as tmp:
            _creer(Path(tmp), ["20261217180000_a.sql", "20261217180100_b.sql"])
            verifier_migrations(Path(tmp))

    def test_refus_prefixe_duplique(self):
        with tempfile.TemporaryDirectory() as tmp:
            _creer(Path(tmp), ["20261217180000_a.sql", "20261217180000_b.sql", "20261217180100_c.sql"])
            with self.assertRaises(AssertionError) as ctx:
                verifier_migrations(Path(tmp))
        message = str(ctx.exception)
        self.assertIn("20261217180000", message)
        self.assertIn("20261217180000_a.sql", message)
        self.assertIn("20261217180000_b.sql", message)
        self.assertNotIn("20261217180100_c.sql", message)

    def test_refus_nom_malforme(self):
        for nom in ("migration_sans_prefixe.sql", "202612_trop_court.sql"):
            with self.subTest(nom=nom), tempfile.TemporaryDirectory() as tmp:
                _creer(Path(tmp), ["20261217180000_a.sql", nom])
                with self.assertRaises(AssertionError) as ctx:
                    verifier_migrations(Path(tmp))
                self.assertIn(nom, str(ctx.exception))


if __name__ == "__main__":
    unittest.main()
