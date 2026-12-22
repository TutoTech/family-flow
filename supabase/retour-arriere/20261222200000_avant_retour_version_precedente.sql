-- À exécuter AVANT de remettre en ligne une image antérieure à la migration 20261222200000
-- (verification_pin_serveur). Sans ce script, l'image précédente ne peut faire aucune action parentale.
--
-- Effet : la base redevient utilisable par la version précédente de l'application (lecture et écriture de
-- profiles.pin_code_hash, actions parentales sans preuve PIN serveur). Les PIN restent ceux du moment : ils sont tenus
-- à jour des deux côtés. Les modes enfant et preuves PIN en cours sont effacés.
-- Rejouable sans effet supplémentaire. Inverse : 20261222200000_apres_retour_version_actuelle.sql.
--
-- Exécution : psql "<URL de la base, rôle postgres>" -v ON_ERROR_STOP=1 -f <ce fichier>
\set ON_ERROR_STOP 1
BEGIN;
DO $$
BEGIN
  IF to_regprocedure('private.enable_pin_legacy_compat()') IS NULL THEN
    RAISE EXCEPTION 'La migration 20261222200000 n''est pas appliquée sur cette base : rien à faire.';
  END IF;
END;
$$;
SELECT private.enable_pin_legacy_compat();
SELECT enabled AS compatibilite_version_precedente FROM private.pin_legacy_compat;
COMMIT;
