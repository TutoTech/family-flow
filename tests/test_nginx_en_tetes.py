#!/usr/bin/env python3
"""En-têtes de sécurité HTTP servis par nginx (issue #81).

Un `add_header` dans une `location` annule l'héritage de ceux du niveau `server` : les en-têtes sont donc
générés dans un fichier unique (nginx/generer-en-tetes-securite.sh) inclus dans chaque `location`.
- TestGenerateur : la CSP calculée et le refus des valeurs dangereuses (sans Docker).
- TestCoherenceDepot : nginx.conf, Dockerfile et index.html restent alignés sur le fichier généré (sans Docker).
- TestNginxConteneur : nginx démarré dans l'image de base de production renvoie les bons en-têtes (Docker).
URL fictives (example.test), aucune donnée réelle. Exécution : python3 -m unittest discover -s tests
"""
import base64
import hashlib
import os
import re
import shutil
import subprocess
import tempfile
import time
import unittest
import urllib.error
import urllib.request
from pathlib import Path

RACINE = Path(__file__).resolve().parent.parent
SCRIPT = RACINE / "nginx" / "generer-en-tetes-securite.sh"
NGINX_CONF = RACINE / "nginx.conf"
DOCKERFILE = RACINE / "Dockerfile"
INDEX_HTML = RACINE / "index.html"

IMAGE_NGINX = "nginxinc/nginx-unprivileged:1.30-alpine"
CHEMIN_SNIPPET = "/etc/nginx/snippets/en-tetes-securite.conf"
SUPABASE_TEST = "https://supabase.example.test"
DSN_TEST = "https://clepublique@o1.ingest.example.test/42"

EMPREINTE = "sha256-9gDr5YQZA2smHaXFO0/7aIJJG3eAx1RdTOualmYop7Q="
SANS_CACHE = "no-store, no-cache, must-revalidate"
CACHE_IMMUABLE = "public, max-age=2592000, immutable"


def csp(connect_src_extra):
    return (
        "default-src 'self'; "
        f"script-src 'self' '{EMPREINTE}'; "
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
        "font-src 'self' https://fonts.gstatic.com; "
        "img-src 'self' data: blob: https://supabase.example.test; "
        f"connect-src 'self' https://supabase.example.test wss://supabase.example.test{connect_src_extra}; "
        "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; "
        "form-action 'self'; frame-ancestors 'self'"
    )


CSP_AVEC_SENTRY = csp(" https://o1.ingest.example.test")
CSP_SANS_SENTRY = csp("")

EN_TETES_SECURITE = {
    "X-Frame-Options": "SAMEORIGIN",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": "camera=(self), microphone=(), geolocation=()",
    "Strict-Transport-Security": "max-age=31536000",
    "Content-Security-Policy": CSP_AVEC_SENTRY,
}


def sortie_attendue(valeur_csp):
    lignes = [
        "# Généré par nginx/generer-en-tetes-securite.sh à la construction de l'image : ne pas modifier à la main."
    ]
    lignes += [f'add_header {nom} "{valeur}" always;' for nom, valeur in EN_TETES_SECURITE.items()]
    lignes[-1] = f'add_header Content-Security-Policy "{valeur_csp}" always;'
    return "\n".join(lignes) + "\n"


def generer(**variables):
    """Lance le générateur avec un environnement réduit à PATH et aux variables données (None = absente)."""
    env = {"PATH": os.environ.get("PATH", "")}
    env.update({nom: valeur for nom, valeur in variables.items() if valeur is not None})
    return subprocess.run(["sh", str(SCRIPT)], env=env, capture_output=True, text=True, check=False)


def lignes_utiles(chemin):
    """Lignes de configuration sans les commentaires ni les lignes vides."""
    lignes = (ligne.split("#", 1)[0].strip() for ligne in chemin.read_text(encoding="utf-8").splitlines())
    return [ligne for ligne in lignes if ligne]


class TestGenerateur(unittest.TestCase):
    def test_csp_avec_sentry(self):
        resultat = generer(VITE_SUPABASE_URL=SUPABASE_TEST + "/", VITE_SENTRY_DSN=DSN_TEST)
        self.assertEqual(resultat.returncode, 0, resultat.stderr)
        self.assertEqual(resultat.stdout, sortie_attendue(CSP_AVEC_SENTRY))
        self.assertNotIn("clepublique", resultat.stdout)
        for ligne in resultat.stdout.splitlines()[1:]:
            self.assertTrue(ligne.startswith("add_header ") and ligne.endswith(" always;"), ligne)

    def test_csp_sans_sentry(self):
        for cas, dsn in (("vide", ""), ("absente", None)):
            with self.subTest(dsn=cas):
                resultat = generer(VITE_SUPABASE_URL=SUPABASE_TEST, VITE_SENTRY_DSN=dsn)
                self.assertEqual(resultat.returncode, 0, resultat.stderr)
                self.assertEqual(resultat.stdout, sortie_attendue(CSP_SANS_SENTRY))
                self.assertIn("connect-src 'self' https://supabase.example.test wss://supabase.example.test;",
                              resultat.stdout)

    def test_url_supabase_invalide_refusee(self):
        for valeur in (
            None,
            "",
            "http://supabase.example.test",
            'https://supa"base.example.test',
            "https://supabase.example.test; script-src *",
            "https://u:p@supabase.example.test",
            "https://supabase.example.test\nadd_header X 1;",
            "https://supabase.example.test\radd_header X 1;",
        ):
            with self.subTest(valeur=valeur):
                resultat = generer(VITE_SUPABASE_URL=valeur, VITE_SENTRY_DSN=DSN_TEST)
                self.assertEqual(resultat.returncode, 1)
                self.assertEqual(resultat.stdout, "")
                self.assertTrue(resultat.stderr.startswith("Erreur : VITE_SUPABASE_URL"), resultat.stderr)
                if valeur:
                    self.assertNotIn(valeur, resultat.stderr)
                self.assertNotIn("example.test", resultat.stderr)

    def test_dsn_sentry_invalide_refuse(self):
        for valeur in (
            "http://cle@o1.ingest.example.test/42",
            "https://o1.ingest.example.test/42",
            'https://cle@o1.ingest.example.test/42"; add_header X 1',
            "https://cle@o1.ingest.example.test/42\nadd_header X 1;",
        ):
            with self.subTest(valeur=valeur):
                resultat = generer(VITE_SUPABASE_URL=SUPABASE_TEST, VITE_SENTRY_DSN=valeur)
                self.assertEqual(resultat.returncode, 1)
                self.assertEqual(resultat.stdout, "")
                self.assertTrue(resultat.stderr.startswith("Erreur : VITE_SENTRY_DSN"), resultat.stderr)
                self.assertNotIn("example.test", resultat.stderr)


class TestCoherenceDepot(unittest.TestCase):
    def test_empreinte_script_en_ligne(self):
        scripts = re.findall(r"<script>(.*?)</script>", INDEX_HTML.read_text(encoding="utf-8"), re.S)
        self.assertEqual(len(scripts), 1, "index.html doit contenir un seul script en ligne")
        empreinte = "sha256-" + base64.b64encode(hashlib.sha256(scripts[0].encode("utf-8")).digest()).decode()
        resultat = generer(VITE_SUPABASE_URL=SUPABASE_TEST)
        self.assertEqual(resultat.returncode, 0, resultat.stderr)
        self.assertIn(f"script-src 'self' '{empreinte}';", resultat.stdout,
                      "Recalculer l'empreinte du script en ligne d'index.html dans le générateur")

    def test_dockerfile_installe_le_snippet(self):
        dockerfile = DOCKERFILE.read_text(encoding="utf-8")
        images = re.findall(r"^FROM\s+(\S+)", dockerfile, re.M)
        self.assertEqual(images[-1], IMAGE_NGINX)
        generation = re.search(r"^RUN sh nginx/generer-en-tetes-securite\.sh > (\S+)$", dockerfile, re.M)
        self.assertIsNotNone(generation, "Le Dockerfile doit générer le fichier d'en-têtes")
        etage_execution = dockerfile.split("\nFROM ")[-1]
        copies = re.findall(r"^COPY --from=builder (\S+) (\S+)$", etage_execution, re.M)
        self.assertIn((generation.group(1), CHEMIN_SNIPPET), copies)
        inclusions = {ligne for ligne in lignes_utiles(NGINX_CONF) if ligne.startswith("include ")}
        self.assertEqual(inclusions, {f"include {CHEMIN_SNIPPET};"})

    def test_dockerfile_maj_systeme_invalidee_par_app_version(self):
        # L'étage Runtime doit remonter les paquets Alpine à chaque commit : une couche RUN contenant à la fois
        # APP_VERSION (dont la valeur change à chaque construction) et « apk upgrade » est réexécutée par BuildKit.
        # Le filtre est scopé sur l'étage Runtime pour qu'une future RUN de l'étage builder ne satisfasse pas le test.
        etage_runtime = DOCKERFILE.read_text(encoding="utf-8").split("\nFROM ")[-1]
        maj_systeme = [
            ligne
            for ligne in etage_runtime.splitlines()
            if ligne.lstrip().startswith("RUN") and "APP_VERSION" in ligne and "apk upgrade --no-cache" in ligne
        ]
        self.assertTrue(maj_systeme, "L'étage Runtime doit appliquer « apk upgrade --no-cache » dans une couche "
                                     "référençant APP_VERSION")

    def test_dockerfile_revient_en_utilisateur_non_root(self):
        # apk exige root : on bascule root pour la mise à jour puis on DOIT repasser en utilisateur non privilégié
        # (101) avant les COPY, sinon l'image publiée tournerait en root.
        etage_runtime = DOCKERFILE.read_text(encoding="utf-8").split("\nFROM ")[-1]
        lignes = [ligne.strip() for ligne in etage_runtime.splitlines() if ligne.strip()]
        utilisateurs = [ligne for ligne in lignes if ligne.upper().startswith("USER ")]
        self.assertEqual(utilisateurs[0].upper(), "USER ROOT",
                         "Une bascule temporaire « USER root » est attendue pour apk")
        self.assertGreaterEqual(len(utilisateurs), 2, "Un « USER » non-root doit suivre le « USER root »")
        final = utilisateurs[-1].split(None, 1)[1].strip()
        self.assertNotIn(final.lower(), ("root", "0"), "L'image ne doit jamais s'exécuter en root")
        # Le retour non-root doit précéder les COPY de l'étage Runtime.
        premier_copy = next(i for i, ligne in enumerate(lignes) if ligne.upper().startswith("COPY "))
        dernier_user = max(i for i, ligne in enumerate(lignes) if ligne.upper().startswith("USER "))
        self.assertLess(dernier_user, premier_copy, "« USER » non-root doit précéder les COPY")

    def test_chaque_location_inclut_les_en_tetes(self):
        lignes = lignes_utiles(NGINX_CONF)
        locations = [i for i, ligne in enumerate(lignes) if re.match(r"location\b", ligne)]
        inclusions = [ligne for ligne in lignes if ligne == f"include {CHEMIN_SNIPPET};"]
        self.assertTrue(locations)
        self.assertEqual(len(inclusions), len(locations), "Chaque location doit inclure les en-têtes")
        for debut, fin in zip(locations, locations[1:] + [len(lignes)]):
            with self.subTest(location=lignes[debut]):
                self.assertIn(f"include {CHEMIN_SNIPPET};", lignes[debut:fin])
        self.assertFalse([ligne for ligne in lignes if re.match(r"expires\b", ligne)], "Aucun expires attendu")
        self.assertFalse([ligne for ligne in lignes[: locations[0]] if ligne.startswith("add_header")],
                         "Aucun add_header au niveau server : il serait ignoré")
        service_worker = lignes.index("location = /sw-push.js {")
        statiques = next(i for i in locations if r"\.(js|css|" in lignes[i])
        self.assertLess(service_worker, statiques)


def docker_disponible():
    if shutil.which("docker") is None:
        return False
    try:
        return subprocess.run(["docker", "info"], capture_output=True, timeout=60, check=False).returncode == 0
    except (OSError, subprocess.TimeoutExpired):
        return False


def docker(*arguments, timeout=60):
    resultat = subprocess.run(["docker", *arguments], capture_output=True, text=True, timeout=timeout, check=False)
    if resultat.returncode != 0:
        raise AssertionError(f"docker {arguments[0]} en échec : {resultat.stderr.strip()}")
    return resultat


class TestNginxConteneur(unittest.TestCase):
    """nginx.conf et le fichier généré montés dans l'image de base de production (ADR-6 de la spec)."""

    @classmethod
    def setUpClass(cls):
        if not docker_disponible():
            if os.environ.get("CI") == "true":
                raise AssertionError("Docker requis en CI pour le test nginx")
            raise unittest.SkipTest("Docker absent : test d'intégration nginx ignoré hors CI")

        dossier = Path(tempfile.mkdtemp(prefix="nginx-en-tetes-"))
        cls.addClassCleanup(shutil.rmtree, dossier, True)
        html = dossier / "html"
        (html / "assets").mkdir(parents=True)
        shutil.copy(INDEX_HTML, html / "index.html")
        (html / "assets" / "app-test.js").write_text("console.log('app');\n", encoding="utf-8")
        (html / "sw-push.js").write_text("self.addEventListener('push', () => {});\n", encoding="utf-8")
        (html / "version.json").write_text('{"version":"test"}\n', encoding="utf-8")
        (html / "robots.txt").write_text("User-agent: *\n", encoding="utf-8")
        shutil.copy(NGINX_CONF, dossier / "default.conf")
        snippets = dossier / "snippets"
        snippets.mkdir()
        resultat = generer(VITE_SUPABASE_URL=SUPABASE_TEST, VITE_SENTRY_DSN=DSN_TEST)
        if resultat.returncode != 0:
            raise AssertionError(f"Générateur en échec : {resultat.stderr}")
        (snippets / Path(CHEMIN_SNIPPET).name).write_text(resultat.stdout, encoding="utf-8")
        # Le conteneur tourne sous l'utilisateur 101 : tout doit être lisible par les autres.
        for chemin in [dossier, *dossier.rglob("*")]:
            chemin.chmod(0o755 if chemin.is_dir() else 0o644)

        # docker cp plutôt que des montages : le démon (rootless, distant) ne voit pas forcément le dossier temporaire.
        # Sans --rm : si nginx refuse de démarrer, ses journaux restent lisibles ; le nettoyage supprime le conteneur.
        cls.conteneur = docker("create", "-p", "127.0.0.1::8080", IMAGE_NGINX, timeout=600).stdout.strip()
        cls.addClassCleanup(subprocess.run, ["docker", "rm", "-f", cls.conteneur], capture_output=True, check=False)
        docker("cp", str(dossier / "default.conf"), f"{cls.conteneur}:/etc/nginx/conf.d/default.conf")
        docker("cp", str(snippets), f"{cls.conteneur}:{Path(CHEMIN_SNIPPET).parent}")
        docker("cp", f"{html}/.", f"{cls.conteneur}:/usr/share/nginx/html")
        docker("start", cls.conteneur)
        port = docker("port", cls.conteneur, "8080/tcp").stdout.splitlines()[0].rsplit(":", 1)[1]
        cls.base = f"http://127.0.0.1:{port}"

        echeance = time.monotonic() + 30
        while True:
            try:
                urllib.request.urlopen(cls.base + "/", timeout=2).close()
                return
            except (OSError, urllib.error.URLError):
                if time.monotonic() > echeance:
                    journaux = subprocess.run(["docker", "logs", cls.conteneur], capture_output=True, text=True)
                    raise AssertionError(f"nginx ne répond pas : {journaux.stdout}{journaux.stderr}")
                time.sleep(0.5)

    def requete(self, chemin):
        try:
            with urllib.request.urlopen(self.base + chemin, timeout=5) as reponse:
                return reponse.status, reponse.headers, reponse.read().decode("utf-8")
        except urllib.error.HTTPError as erreur:
            with erreur:
                return erreur.code, erreur.headers, erreur.read().decode("utf-8", "replace")

    def verifier_en_tetes_securite(self, en_tetes):
        for nom, valeur in EN_TETES_SECURITE.items():
            with self.subTest(en_tete=nom):
                self.assertEqual(en_tetes.get_all(nom), [valeur])

    def test_accueil_en_tetes_securite(self):
        statut, en_tetes, _ = self.requete("/")
        self.assertEqual(statut, 200)
        self.verifier_en_tetes_securite(en_tetes)
        self.assertEqual(en_tetes.get_all("Cache-Control"), [SANS_CACHE])

    def test_route_spa_en_tetes_securite(self):
        for chemin in ("/dashboard", "/dashboard/child"):
            with self.subTest(chemin=chemin):
                statut, en_tetes, corps = self.requete(chemin)
                self.assertEqual(statut, 200)
                self.assertEqual(corps, INDEX_HTML.read_text(encoding="utf-8"))
                self.verifier_en_tetes_securite(en_tetes)
                self.assertEqual(en_tetes.get_all("Cache-Control"), [SANS_CACHE])

    def test_fichier_js_cache_unique(self):
        statut, en_tetes, _ = self.requete("/assets/app-test.js")
        self.assertEqual(statut, 200)
        self.verifier_en_tetes_securite(en_tetes)
        self.assertEqual(en_tetes.get_all("Cache-Control"), [CACHE_IMMUABLE])
        self.assertIsNone(en_tetes.get("Expires"))

    def test_service_worker_sans_cache(self):
        statut, en_tetes, _ = self.requete("/sw-push.js")
        self.assertEqual(statut, 200)
        self.verifier_en_tetes_securite(en_tetes)
        self.assertEqual(en_tetes.get_all("Cache-Control"), [SANS_CACHE])

    def test_version_json(self):
        statut, en_tetes, corps = self.requete("/version.json")
        self.assertEqual(statut, 200)
        self.assertEqual(corps, '{"version":"test"}\n')
        self.verifier_en_tetes_securite(en_tetes)
        self.assertEqual(en_tetes.get_all("Cache-Control"), [SANS_CACHE])

    def test_robots_txt_sans_cache(self):
        statut, en_tetes, _ = self.requete("/robots.txt")
        self.assertEqual(statut, 200)
        self.verifier_en_tetes_securite(en_tetes)
        self.assertEqual(en_tetes.get_all("Cache-Control"), [SANS_CACHE])

    def test_404_statique_sans_cache_immuable(self):
        statut, en_tetes, _ = self.requete("/assets/absent.js")
        self.assertEqual(statut, 404)
        self.verifier_en_tetes_securite(en_tetes)
        self.assertFalse([v for v in en_tetes.get_all("Cache-Control") or [] if "immutable" in v])

    def test_fichier_cache_404(self):
        statut, en_tetes, _ = self.requete("/.env")
        self.assertEqual(statut, 404)
        self.verifier_en_tetes_securite(en_tetes)


if __name__ == "__main__":
    unittest.main()
