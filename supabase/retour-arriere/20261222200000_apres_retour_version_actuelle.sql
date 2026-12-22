-- À exécuter DÈS QUE l'image contenant la migration 20261222200000 (verification_pin_serveur) est de nouveau en
-- ligne après un retour arrière. La migration déjà enregistrée n'est pas rejouée par le déploiement : sans ce
-- script, la vérification du PIN côté serveur reste désactivée.
--
-- Effet : profiles.pin_code_hash redevient illisible par l'API, les actions parentales exigent de nouveau une preuve
-- PIN récente liée à la session. Les PIN changés pendant le retour arrière sont conservés. Chacun ressaisit son PIN.
-- Rejouable sans effet supplémentaire. Inverse : 20261222200000_avant_retour_version_precedente.sql.
--
-- Exécution : psql "<URL de la base, rôle postgres>" -v ON_ERROR_STOP=1 -f <ce fichier>
\set ON_ERROR_STOP 1
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('private.disable_pin_legacy_compat()') IS NULL THEN
    RAISE EXCEPTION 'La migration 20261222200000 n''est pas appliquée sur cette base : rien à faire.';
  END IF;
END;
$$;
SELECT private.disable_pin_legacy_compat();
SELECT enabled AS compatibilite_version_precedente FROM private.pin_legacy_compat;
COMMIT;
