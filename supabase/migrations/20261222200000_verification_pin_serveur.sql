-- Changement de profil : vérification du code PIN côté serveur.
--
-- 1. Le hash du PIN parental quitte public.profiles (colonne conservée, mais plus lisible ni modifiable par les
--    clients) pour private.parent_pins, hors PostgREST. Format : bcrypt de l'empreinte SHA-256 hexadécimale du PIN,
--    ce qui garde compatible verify_parent_pin_attempt (qui reçoit cette empreinte depuis les Edge Functions de
--    suppression). Les anciens hashes SHA-256 sont repris tels quels puis convertis en bcrypt à la première
--    vérification réussie.
-- 2. Vérification par RPC avec compteur d'échecs : 5 échecs bloquent 15 minutes.
-- 3. Preuve PIN récente (5 minutes) exigée côté serveur pour chaque écriture réservée au parent. La preuve est liée
--    à la session JWT qui a saisi le PIN : elle ne vaut pas pour les autres sessions du même parent.
-- 4. Mode enfant sur l'appareil du parent : contexte serveur lié à la session JWT, qui limite les écritures enfant à
--    l'enfant actif et exclut toute preuve parentale dans cette session.
-- 5. Compatibilité avec la version précédente de l'application, désactivée par défaut : voir
--    supabase/retour-arriere/README.md. profiles.pin_code_hash reste alimentée (empreinte SHA-256, illisible par
--    l'API) pour que cette version retrouve les PIN à jour ; elle sera vidée par la phase contract.
--
-- Migration additive (expand) : aucune colonne supprimée, aucune donnée effacée ; rejouable (IF NOT EXISTS,
-- CREATE OR REPLACE, ON CONFLICT DO NOTHING, DROP POLICY IF EXISTS avant recréation).
-- Retour arrière : la base reste en place ; private.enable_pin_legacy_compat() la rend utilisable par la version
-- précédente de l'application, private.disable_pin_legacy_compat() rétablit la vérification (scripts de
-- supabase/retour-arriere/).

CREATE SCHEMA IF NOT EXISTS private;

-- ---------------------------------------------------------------------------------------------------------------
-- 1. Stockage privé du PIN parental et du mode enfant
-- ---------------------------------------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS private.parent_pins (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  pin_hash text NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.parent_pins FROM PUBLIC, anon, authenticated;

-- Preuve PIN par session JWT : saisir le PIN sur un appareil ne donne aucun droit parental aux autres sessions.
CREATE TABLE IF NOT EXISTS private.parent_pin_proofs (
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  verified_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, session_id)
);
REVOKE ALL ON TABLE private.parent_pin_proofs FROM PUBLIC, anon, authenticated;

-- Compatibilité avec la version précédente de l'application (une seule ligne, désactivée par défaut).
CREATE TABLE IF NOT EXISTS private.pin_legacy_compat (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  enabled boolean NOT NULL DEFAULT false,
  updated_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON TABLE private.pin_legacy_compat FROM PUBLIC, anon, authenticated;
INSERT INTO private.pin_legacy_compat (singleton, enabled) VALUES (true, false) ON CONFLICT (singleton) DO NOTHING;

CREATE TABLE IF NOT EXISTS private.child_mode_sessions (
  parent_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  session_id text NOT NULL,
  child_user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  activated_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now() + interval '12 hours',
  PRIMARY KEY (parent_user_id, session_id)
);
REVOKE ALL ON TABLE private.child_mode_sessions FROM PUBLIC, anon, authenticated;

-- Reprise sans perte des hashes existants (SHA-256 hexadécimal), seulement pour les parents.
INSERT INTO private.parent_pins (user_id, pin_hash)
SELECT p.user_id, p.pin_code_hash
FROM public.profiles p
WHERE p.pin_code_hash IS NOT NULL
  AND p.pin_code_hash <> ''
  AND public.has_role(p.user_id, 'parent')
ON CONFLICT (user_id) DO NOTHING;

-- Empreinte écrite dans profiles.pin_code_hash (version précédente de l'application, ou set_parent_pin) : reprise
-- dans private.parent_pins, pour que les deux versions vérifient toujours le même PIN. Une empreinte bcrypt déjà
-- équivalente est conservée telle quelle.
CREATE OR REPLACE FUNCTION private.sync_parent_pin_from_profile()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
BEGIN
  IF NOT public.has_role(NEW.user_id, 'parent') THEN
    RETURN NEW;
  END IF;
  IF NEW.pin_code_hash IS NULL OR NEW.pin_code_hash = '' THEN
    DELETE FROM private.parent_pins WHERE user_id = NEW.user_id;
    DELETE FROM private.parent_pin_proofs WHERE user_id = NEW.user_id;
    RETURN NEW;
  END IF;
  INSERT INTO private.parent_pins AS pp (user_id, pin_hash)
  VALUES (NEW.user_id, NEW.pin_code_hash)
  ON CONFLICT (user_id) DO UPDATE
  SET pin_hash = EXCLUDED.pin_hash, failed_attempts = 0, locked_until = NULL, updated_at = now()
  -- CASE : crypt() n'est évalué que sur une empreinte bcrypt (un sel invalide lèverait une erreur).
  WHERE CASE WHEN pp.pin_hash LIKE '$2%' THEN extensions.crypt(EXCLUDED.pin_hash, pp.pin_hash) <> pp.pin_hash
             ELSE pp.pin_hash IS DISTINCT FROM EXCLUDED.pin_hash END;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION private.sync_parent_pin_from_profile() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS sync_parent_pin_from_profile ON public.profiles;
CREATE TRIGGER sync_parent_pin_from_profile
AFTER UPDATE OF pin_code_hash ON public.profiles
FOR EACH ROW
WHEN (NEW.pin_code_hash IS DISTINCT FROM OLD.pin_code_hash)
EXECUTE FUNCTION private.sync_parent_pin_from_profile();

-- ---------------------------------------------------------------------------------------------------------------
-- 2. Le hash n'est plus lisible ni modifiable via PostgREST
-- ---------------------------------------------------------------------------------------------------------------
-- Les deux bascules du mode de compatibilité. Réservées au propriétaire de la base (scripts de
-- supabase/retour-arriere/), jamais exposées.
CREATE OR REPLACE FUNCTION private.disable_pin_legacy_compat()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
BEGIN
  REVOKE SELECT, UPDATE ON public.profiles FROM PUBLIC, anon, authenticated;
  GRANT SELECT (id, user_id, family_id, name, avatar_url, is_active, created_at, updated_at) ON public.profiles TO authenticated;
  -- family_id reste modifiable au sens des droits : le déclencheur existant refuse tout changement de foyer
  -- (family_change_forbidden), comme avant cette migration.
  GRANT UPDATE (family_id, name, avatar_url, is_active, updated_at) ON public.profiles TO authenticated;
  UPDATE private.pin_legacy_compat SET enabled = false, updated_at = now();
  -- Aucune preuve ni aucun mode enfant ne survit à une bascule : chacun repart d'une saisie du PIN.
  DELETE FROM private.parent_pin_proofs;
  DELETE FROM private.child_mode_sessions;
END;
$$;

CREATE OR REPLACE FUNCTION private.enable_pin_legacy_compat()
RETURNS void
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
BEGIN
  -- Droits d'avant cette migration : la version précédente lit et écrit profiles.pin_code_hash.
  GRANT SELECT, UPDATE ON public.profiles TO anon, authenticated;
  UPDATE private.pin_legacy_compat SET enabled = true, updated_at = now();
  DELETE FROM private.parent_pin_proofs;
  DELETE FROM private.child_mode_sessions;
END;
$$;
REVOKE ALL ON FUNCTION private.disable_pin_legacy_compat() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.enable_pin_legacy_compat() FROM PUBLIC, anon, authenticated;

-- Application de la migration : vérification active. Une nouvelle application de la migration ne réactive pas la
-- vérification si la compatibilité a été activée entre-temps (seule la bascule explicite le fait).
DO $$
BEGIN
  IF NOT (SELECT enabled FROM private.pin_legacy_compat) THEN
    PERFORM private.disable_pin_legacy_compat();
  END IF;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 3. Fonctions privées (jamais exposées)
-- ---------------------------------------------------------------------------------------------------------------
-- Session JWT courante : un contexte enfant n'est valable que pour la session qui l'a créé.
CREATE OR REPLACE FUNCTION private.current_session_id()
RETURNS text
LANGUAGE sql
STABLE
SET search_path = public, pg_temp
AS $$
  SELECT NULLIF(auth.jwt() ->> 'session_id', '')
$$;

CREATE OR REPLACE FUNCTION private.pin_digest(_pin text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = extensions, pg_temp
AS $$
  SELECT CASE WHEN _pin IS NULL THEN NULL ELSE encode(extensions.digest(_pin, 'sha256'), 'hex') END
$$;

-- Contrôle d'une empreinte de PIN avec compteur d'échecs. Statuts : no_pin, locked, invalid, ok.
-- Le résultat est renvoyé (jamais levé) : une exception annulerait l'incrément du compteur.
CREATE OR REPLACE FUNCTION private.check_parent_pin(_user_id uuid, _pin_digest text)
RETURNS TABLE (status text, locked_until timestamptz, remaining_attempts integer)
LANGUAGE plpgsql
SET search_path = private, extensions, pg_temp
AS $$
DECLARE
  _row private.parent_pins%ROWTYPE;
  _ok boolean := false;
BEGIN
  SELECT * INTO _row FROM private.parent_pins pp WHERE pp.user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RETURN QUERY SELECT 'no_pin'::text, NULL::timestamptz, 0;
    RETURN;
  END IF;

  IF _row.locked_until IS NOT NULL AND _row.locked_until > now() THEN
    RETURN QUERY SELECT 'locked'::text, _row.locked_until, 0;
    RETURN;
  END IF;

  -- Blocage expiré : nouveau cycle de 5 essais.
  IF _row.locked_until IS NOT NULL THEN
    _row.failed_attempts := 0;
    _row.locked_until := NULL;
  END IF;

  IF _pin_digest IS NOT NULL AND _pin_digest <> '' THEN
    IF _row.pin_hash LIKE '$2%' THEN
      _ok := extensions.crypt(_pin_digest, _row.pin_hash) = _row.pin_hash;
    ELSE
      _ok := _row.pin_hash = _pin_digest;
    END IF;
  END IF;

  IF _ok THEN
    UPDATE private.parent_pins pp
    SET failed_attempts = 0,
        locked_until = NULL,
        -- Ancien format SHA-256 : conversion transparente en bcrypt.
        pin_hash = CASE WHEN _row.pin_hash LIKE '$2%' THEN _row.pin_hash
                        ELSE extensions.crypt(_pin_digest, extensions.gen_salt('bf', 10)) END,
        updated_at = now()
    WHERE pp.user_id = _user_id;
    RETURN QUERY SELECT 'ok'::text, NULL::timestamptz, 5;
    RETURN;
  END IF;

  _row.failed_attempts := _row.failed_attempts + 1;
  IF _row.failed_attempts >= 5 THEN
    _row.locked_until := now() + interval '15 minutes';
  END IF;
  UPDATE private.parent_pins pp
  SET failed_attempts = _row.failed_attempts, locked_until = _row.locked_until, updated_at = now()
  WHERE pp.user_id = _user_id;
  RETURN QUERY SELECT 'invalid'::text, _row.locked_until, GREATEST(5 - _row.failed_attempts, 0);
END;
$$;

REVOKE ALL ON FUNCTION private.current_session_id() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.pin_digest(text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION private.check_parent_pin(uuid, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------------
-- 4. RPC publiques du PIN et du mode enfant
-- ---------------------------------------------------------------------------------------------------------------
-- Mode enfant actif pour la session courante (NULL hors mode enfant, sans session ou après expiration).
CREATE OR REPLACE FUNCTION public.get_active_child_mode()
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
  SELECT cms.child_user_id
  FROM private.child_mode_sessions cms
  WHERE auth.uid() IS NOT NULL
    AND cms.parent_user_id = auth.uid()
    AND cms.session_id = private.current_session_id()
    AND cms.expires_at > now()
$$;

-- Preuve PIN récente (5 minutes) de la session courante, jamais vraie pendant un mode enfant de cette session. Une
-- session sans session_id n'a jamais de preuve. En mode de compatibilité (version précédente de l'application), la
-- preuve n'est pas exigée, mais le mode enfant reste exclu.
CREATE OR REPLACE FUNCTION public.has_recent_parent_pin(_user_id uuid DEFAULT auth.uid())
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
  SELECT COALESCE(
    _user_id IS NOT NULL
    AND _user_id = auth.uid()
    AND public.has_role(_user_id, 'parent')
    AND (
      EXISTS (
        SELECT 1 FROM private.parent_pin_proofs ppp
        WHERE ppp.user_id = _user_id
          AND ppp.session_id = private.current_session_id()
          AND ppp.verified_at > now() - interval '5 minutes'
      )
      OR EXISTS (SELECT 1 FROM private.pin_legacy_compat c WHERE c.enabled)
    )
    AND public.get_active_child_mode() IS NULL,
    false)
$$;

-- Pose la preuve de la session courante (rien sans session_id) et purge les preuves expirées de l'utilisateur.
CREATE OR REPLACE FUNCTION private.grant_parent_pin_proof(_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SET search_path = public, private, pg_temp
AS $$
DECLARE
  _session text := private.current_session_id();
BEGIN
  DELETE FROM private.parent_pin_proofs
  WHERE user_id = _user_id AND verified_at <= now() - interval '5 minutes';
  IF _session IS NOT NULL THEN
    INSERT INTO private.parent_pin_proofs (user_id, session_id, verified_at)
    VALUES (_user_id, _session, now())
    ON CONFLICT (user_id, session_id) DO UPDATE SET verified_at = now();
  END IF;
END;
$$;
REVOKE ALL ON FUNCTION private.grant_parent_pin_proof(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.verify_parent_pin(_pin text, _target_user_id uuid DEFAULT NULL)
RETURNS TABLE (valid boolean, locked_until timestamptz, remaining_attempts integer)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  _caller uuid := auth.uid();
  _target uuid := COALESCE(_target_user_id, auth.uid());
  _res record;
BEGIN
  IF _caller IS NULL
     OR NOT public.has_role(_target, 'parent')
     OR public.get_user_family_id(_target) IS DISTINCT FROM public.get_user_family_id(_caller) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO _res FROM private.check_parent_pin(_target, private.pin_digest(_pin));

  IF _res.status = 'ok' THEN
    -- La preuve n'est accordée qu'à son propre PIN ; elle met fin au mode enfant de la session courante.
    IF _target = _caller THEN
      PERFORM private.grant_parent_pin_proof(_caller);
      DELETE FROM private.child_mode_sessions
      WHERE parent_user_id = _caller AND session_id = private.current_session_id();
    END IF;
    RETURN QUERY SELECT true, NULL::timestamptz, 5;
    RETURN;
  END IF;

  RETURN QUERY SELECT false, _res.locked_until, _res.remaining_attempts;
END;
$$;

-- Définit ou change le PIN. Statuts : ok, invalid_old_pin, locked (renvoyés, pas levés : voir check_parent_pin).
CREATE OR REPLACE FUNCTION public.set_parent_pin(_old text, _new text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  _caller uuid := auth.uid();
  _res record;
BEGIN
  IF _caller IS NULL OR NOT public.has_role(_caller, 'parent') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF _new IS NULL OR _new !~ '^[0-9]{4}$' THEN
    RAISE EXCEPTION 'invalid_pin_format' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM private.parent_pins WHERE user_id = _caller) THEN
    SELECT * INTO _res FROM private.check_parent_pin(_caller, private.pin_digest(_old));
    IF _res.status = 'locked' OR (_res.status = 'invalid' AND _res.locked_until IS NOT NULL) THEN
      RETURN 'locked';
    ELSIF _res.status <> 'ok' THEN
      RETURN 'invalid_old_pin';
    END IF;
    UPDATE private.parent_pins
    SET pin_hash = extensions.crypt(private.pin_digest(_new), extensions.gen_salt('bf', 10)),
        failed_attempts = 0, locked_until = NULL, updated_at = now()
    WHERE user_id = _caller;
  ELSE
    INSERT INTO private.parent_pins (user_id, pin_hash)
    VALUES (_caller, extensions.crypt(private.pin_digest(_new), extensions.gen_salt('bf', 10)));
  END IF;
  -- Empreinte lue par la version précédente de l'application en cas de retour arrière (illisible par l'API ici).
  -- Le bcrypt ci-dessus lui correspond : le déclencheur de synchronisation le conserve.
  UPDATE public.profiles SET pin_code_hash = private.pin_digest(_new) WHERE user_id = _caller;
  PERFORM private.grant_parent_pin_proof(_caller);

  -- Un PIN saisi vaut preuve : il met fin au mode enfant de la session courante.
  DELETE FROM private.child_mode_sessions
  WHERE parent_user_id = _caller AND session_id = private.current_session_id();
  RETURN 'ok';
END;
$$;

CREATE OR REPLACE FUNCTION public.has_parent_pin()
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN EXISTS (SELECT 1 FROM private.parent_pins WHERE user_id = auth.uid());
END;
$$;

CREATE OR REPLACE FUNCTION public.get_family_pins()
RETURNS TABLE (user_id uuid, has_pin boolean)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  _fam uuid;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  _fam := public.get_user_family_id(auth.uid());
  IF _fam IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT p.user_id, EXISTS (SELECT 1 FROM private.parent_pins pp WHERE pp.user_id = p.user_id)
  FROM public.profiles p
  WHERE p.family_id = _fam AND p.is_active;
END;
$$;

CREATE OR REPLACE FUNCTION public.revoke_parent_pin_proof()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  DELETE FROM private.parent_pin_proofs
  WHERE user_id = auth.uid() AND session_id = private.current_session_id();
END;
$$;

-- Entrée (ou changement direct) dans le mode enfant : remplace l'enfant actif de la session et révoque la preuve PIN
-- dans la même transaction.
CREATE OR REPLACE FUNCTION public.activate_child_mode(_child_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
DECLARE
  _caller uuid := auth.uid();
  _session text := private.current_session_id();
BEGIN
  IF _caller IS NULL
     OR _session IS NULL
     OR _child_user_id IS NULL
     OR NOT public.has_role(_caller, 'parent')
     OR NOT public.has_role(_child_user_id, 'child')
     OR public.get_user_family_id(_caller) IS NULL
     OR public.get_user_family_id(_child_user_id) IS DISTINCT FROM public.get_user_family_id(_caller) THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  INSERT INTO private.child_mode_sessions (parent_user_id, session_id, child_user_id, activated_at, expires_at)
  VALUES (_caller, _session, _child_user_id, now(), now() + interval '12 hours')
  ON CONFLICT (parent_user_id, session_id) DO UPDATE
  SET child_user_id = EXCLUDED.child_user_id, activated_at = now(), expires_at = now() + interval '12 hours';

  -- Seule la preuve de cette session est retirée : les autres appareils du parent ne sont pas concernés.
  DELETE FROM private.parent_pin_proofs WHERE user_id = _caller AND session_id = _session;
END;
$$;

-- Nettoyage avant déconnexion : mode enfant et preuve PIN de la session courante. Ne donne jamais de preuve
-- parentale (sortir du mode enfant par cette voie laisse la session sans preuve).
CREATE OR REPLACE FUNCTION public.revoke_child_mode()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  DELETE FROM private.child_mode_sessions
  WHERE parent_user_id = auth.uid() AND session_id = private.current_session_id();
  DELETE FROM private.parent_pin_proofs
  WHERE user_id = auth.uid() AND session_id = private.current_session_id();
END;
$$;

REVOKE ALL ON FUNCTION public.get_active_child_mode() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_recent_parent_pin(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.verify_parent_pin(text, uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.set_parent_pin(text, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.has_parent_pin() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_family_pins() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_parent_pin_proof() FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.activate_child_mode(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.revoke_child_mode() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_active_child_mode() TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_recent_parent_pin(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.verify_parent_pin(text, uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.set_parent_pin(text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.has_parent_pin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_family_pins() TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_parent_pin_proof() TO authenticated;
GRANT EXECUTE ON FUNCTION public.activate_child_mode(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.revoke_child_mode() TO authenticated;

-- Vérification utilisée par delete-child-account et delete-family (empreinte SHA-256 envoyée par le client) : même
-- source et même compteur que verify_parent_pin. Contrat inchangé (no_pin, rate_limited, invalid_pin, ok).
CREATE OR REPLACE FUNCTION public.verify_parent_pin_attempt(_user_id uuid, _pin_hash text)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, private, extensions, pg_temp
AS $$
DECLARE
  _res record;
BEGIN
  SELECT * INTO _res FROM private.check_parent_pin(_user_id, _pin_hash);
  IF _res.status = 'no_pin' THEN
    RETURN 'no_pin';
  ELSIF _res.status = 'ok' THEN
    RETURN 'ok';
  ELSIF _res.status = 'locked' OR _res.locked_until IS NOT NULL THEN
    RETURN 'rate_limited';
  END IF;
  RETURN 'invalid_pin';
END;
$$;
REVOKE ALL ON FUNCTION public.verify_parent_pin_attempt(uuid, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.verify_parent_pin_attempt(uuid, text) TO service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 5. Écritures réservées au parent : preuve PIN récente exigée par la base
-- ---------------------------------------------------------------------------------------------------------------
-- Pour les UPDATE, USING garde la visibilité parentale du foyer et WITH CHECK exige la preuve : un parent sans preuve
-- reçoit une erreur 42501 explicite (et non une mise à jour silencieuse de 0 ligne), que l'interface traduit en
-- demande de PIN.

-- families
ALTER POLICY "Parents can update their family" ON public.families
TO authenticated
USING (id = public.get_user_family_id(auth.uid()) AND public.has_role(auth.uid(), 'parent'))
WITH CHECK (id = public.get_user_family_id(auth.uid()) AND public.has_recent_parent_pin(auth.uid()));

-- family_settings, house_rules, rewards : la politique ALL est découpée par commande pour ne pas toucher à la lecture.
DROP POLICY IF EXISTS "Parents can manage settings" ON public.family_settings;
DROP POLICY IF EXISTS "Parents can insert settings" ON public.family_settings;
DROP POLICY IF EXISTS "Parents can update settings" ON public.family_settings;
DROP POLICY IF EXISTS "Parents can delete settings" ON public.family_settings;
CREATE POLICY "Parents can insert settings" ON public.family_settings FOR INSERT TO authenticated
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can update settings" ON public.family_settings FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'parent') AND family_id = public.get_user_family_id(auth.uid()))
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can delete settings" ON public.family_settings FOR DELETE TO authenticated
USING (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));

DROP POLICY IF EXISTS "Parents can manage rules" ON public.house_rules;
DROP POLICY IF EXISTS "Parents can insert rules" ON public.house_rules;
DROP POLICY IF EXISTS "Parents can update rules" ON public.house_rules;
DROP POLICY IF EXISTS "Parents can delete rules" ON public.house_rules;
CREATE POLICY "Parents can insert rules" ON public.house_rules FOR INSERT TO authenticated
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can update rules" ON public.house_rules FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'parent') AND family_id = public.get_user_family_id(auth.uid()))
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can delete rules" ON public.house_rules FOR DELETE TO authenticated
USING (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));

DROP POLICY IF EXISTS "Parents can manage rewards" ON public.rewards;
DROP POLICY IF EXISTS "Parents can insert rewards" ON public.rewards;
DROP POLICY IF EXISTS "Parents can update rewards" ON public.rewards;
DROP POLICY IF EXISTS "Parents can delete rewards" ON public.rewards;
CREATE POLICY "Parents can insert rewards" ON public.rewards FOR INSERT TO authenticated
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can update rewards" ON public.rewards FOR UPDATE TO authenticated
USING (public.has_role(auth.uid(), 'parent') AND family_id = public.get_user_family_id(auth.uid()))
WITH CHECK (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));
CREATE POLICY "Parents can delete rewards" ON public.rewards FOR DELETE TO authenticated
USING (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));

-- task_templates
ALTER POLICY "Parents can insert task templates" ON public.task_templates
TO authenticated
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND created_by_user_id = auth.uid()
);
ALTER POLICY "Parents can update task templates" ON public.task_templates
TO authenticated
USING (public.has_role(auth.uid(), 'parent') AND family_id = public.get_user_family_id(auth.uid()))
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
);
ALTER POLICY "Parents can delete task templates" ON public.task_templates
TO authenticated
USING (public.has_recent_parent_pin(auth.uid()) AND family_id = public.get_user_family_id(auth.uid()));

-- task_instances : création parentale ; lecture et écritures enfant bornées à l'enfant actif en mode enfant.
ALTER POLICY "Parents can insert task instances" ON public.task_instances
TO authenticated
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
);

ALTER POLICY "Family can view task instances" ON public.task_instances
TO authenticated
USING (
  family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
  AND (
    (SELECT public.get_active_child_mode()) IS NULL
    OR assigned_to_user_id = (SELECT public.get_active_child_mode())
  )
);

ALTER POLICY "Assigned or parent can update task instances" ON public.task_instances
TO authenticated
USING (
  family_id = public.get_user_family_id(auth.uid())
  AND (assigned_to_user_id = auth.uid() OR public.has_role(auth.uid(), 'parent'))
)
WITH CHECK (
  family_id = public.get_user_family_id(auth.uid())
  AND (
    assigned_to_user_id = auth.uid()
    OR assigned_to_user_id = (SELECT public.get_active_child_mode())
    OR (
      public.has_recent_parent_pin(auth.uid())
      AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.task_templates tt
    WHERE tt.id = task_instances.task_template_id
      AND tt.family_id = public.get_user_family_id(auth.uid())
  )
);

-- Sans preuve PIN (donc aussi en mode enfant), la session parent suit les mêmes transitions qu'un enfant.
CREATE OR REPLACE FUNCTION public.guard_task_instances_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.has_recent_parent_pin(auth.uid()) THEN
    RETURN NEW;
  END IF;

  IF NEW.id IS DISTINCT FROM OLD.id
     OR NEW.created_at IS DISTINCT FROM OLD.created_at
     OR NEW.assigned_to_user_id IS DISTINCT FROM OLD.assigned_to_user_id
     OR NEW.family_id IS DISTINCT FROM OLD.family_id
     OR NEW.task_template_id IS DISTINCT FROM OLD.task_template_id
     OR NEW.validated_by_user_id IS DISTINCT FROM OLD.validated_by_user_id
     OR NEW.validated_at IS DISTINCT FROM OLD.validated_at
     OR NEW.scheduled_for_date IS DISTINCT FROM OLD.scheduled_for_date
     OR NEW.due_at IS DISTINCT FROM OLD.due_at
     OR NEW.display_order IS DISTINCT FROM OLD.display_order THEN
    RAISE EXCEPTION 'task_instance_forbidden' USING ERRCODE = '42501';
  END IF;

  -- La date de réalisation ne change qu'avec une transition de statut autorisée.
  IF NEW.completed_at IS DISTINCT FROM OLD.completed_at AND NEW.status IS NOT DISTINCT FROM OLD.status THEN
    RAISE EXCEPTION 'task_instance_forbidden' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status IN ('pending', 'rejected') AND NEW.status = 'awaiting_validation')
      OR (OLD.status = 'awaiting_validation' AND NEW.status = 'pending')
      OR (OLD.status = 'pending' AND NEW.status = 'skipped')
    ) THEN
      RAISE EXCEPTION 'task_status_transition_forbidden' USING ERRCODE = '42501';
    END IF;

    -- Une tâche d'un jour passé ne se soumet plus (même expression que auto_validate_pending_tasks).
    IF NEW.status = 'awaiting_validation'
       AND NEW.scheduled_for_date < (now() AT TIME ZONE COALESCE(
         (SELECT fs.timezone FROM public.family_settings fs WHERE fs.family_id = NEW.family_id), 'Europe/Paris'))::date THEN
      RAISE EXCEPTION 'task_date_passed' USING ERRCODE = '42501';
    END IF;

    IF NEW.status = 'awaiting_validation'
       AND COALESCE((SELECT tt.requires_photo FROM public.task_templates tt WHERE tt.id = NEW.task_template_id), false)
       AND NOT EXISTS (
         SELECT 1 FROM public.task_evidence_photos tep
         WHERE tep.task_instance_id = NEW.id AND tep.deleted_at IS NULL
       ) THEN
      RAISE EXCEPTION 'photo_evidence_required' USING ERRCODE = '42501';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_task_instances_update() FROM PUBLIC, anon, authenticated;

-- task_evidence_photos : photo d'une tâche de l'appelant, de l'enfant actif, ou d'un parent avec preuve.
ALTER POLICY "Users can upload evidence" ON public.task_evidence_photos
TO authenticated
WITH CHECK (
  uploaded_by_user_id = auth.uid()
  AND storage_key NOT LIKE '%..%'
  AND storage_key NOT LIKE '%//%'
  AND EXISTS (
    SELECT 1 FROM public.task_instances ti
    WHERE ti.id = task_evidence_photos.task_instance_id
      AND ti.family_id = public.get_user_family_id(auth.uid())
      AND task_evidence_photos.storage_key LIKE ti.family_id::text || '/' || ti.id::text || '/%'
      AND (
        ti.assigned_to_user_id = auth.uid()
        OR ti.assigned_to_user_id = (SELECT public.get_active_child_mode())
        OR public.has_recent_parent_pin(auth.uid())
      )
  )
);

-- reward_redemptions
ALTER POLICY "Children or parents can request redemptions" ON public.reward_redemptions
TO authenticated
WITH CHECK (
  (
    child_id = auth.uid()
    OR (
      child_id = (SELECT public.get_active_child_mode())
      AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
    )
    OR (
      public.has_recent_parent_pin(auth.uid())
      AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
  AND (
    public.has_recent_parent_pin(auth.uid())
    OR (status = 'requested' AND approved_by_parent_id IS NULL)
  )
);
ALTER POLICY "Parents can update redemptions" ON public.reward_redemptions
TO authenticated
USING (
  public.has_role(auth.uid(), 'parent')
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
)
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
);

-- savings_goals : l'enfant lui-même, l'enfant actif du mode enfant ou un parent avec preuve, toujours dans le foyer.
ALTER POLICY "Children or parents can create goals" ON public.savings_goals
TO authenticated
WITH CHECK (
  (
    child_id = auth.uid()
    OR child_id = (SELECT public.get_active_child_mode())
    OR public.has_recent_parent_pin(auth.uid())
  )
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
);
ALTER POLICY "Owner or parent can update goals" ON public.savings_goals
TO authenticated
USING (
  child_id = auth.uid()
  OR (
    public.has_role(auth.uid(), 'parent')
    AND family_id = public.get_user_family_id(auth.uid())
    -- En mode enfant, seuls les objectifs de l'enfant actif sont visibles en écriture.
    AND ((SELECT public.get_active_child_mode()) IS NULL OR child_id = (SELECT public.get_active_child_mode()))
  )
)
WITH CHECK (
  (
    child_id = auth.uid()
    OR child_id = (SELECT public.get_active_child_mode())
    OR public.has_recent_parent_pin(auth.uid())
  )
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
);
ALTER POLICY "Owner or parent can delete goals" ON public.savings_goals
TO authenticated
USING (
  (
    child_id = auth.uid()
    OR child_id = (SELECT public.get_active_child_mode())
    OR public.has_recent_parent_pin(auth.uid())
  )
  AND family_id = public.get_user_family_id(auth.uid())
);

-- penalties_log
ALTER POLICY "Parents can log penalties" ON public.penalties_log
TO authenticated
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  AND task_instance_id IS NULL
  AND (
    rule_id IS NULL
    OR EXISTS (
      SELECT 1 FROM public.house_rules hr
      WHERE hr.id = penalties_log.rule_id
        AND hr.family_id = public.get_user_family_id(auth.uid())
    )
  )
);

-- manual_adjustments
ALTER POLICY "Parents can insert adjustments for their family" ON public.manual_adjustments
TO authenticated
WITH CHECK (
  public.has_recent_parent_pin(auth.uid())
  AND EXISTS (
    SELECT 1 FROM public.user_roles ur
    JOIN public.profiles p ON p.user_id = ur.user_id
    WHERE ur.user_id = auth.uid()
      AND ur.role = 'parent'
      AND p.family_id = manual_adjustments.family_id
  )
  AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
);

-- child_stats : plus aucune politique d'écriture directe pour les clients depuis 20261222170000 ; les soldes ne
-- bougent que par les déclencheurs et RPC SECURITY DEFINER. Rien à ajouter ici.

-- child_badges : enfant authentifié pour lui-même, ou parent avec preuve pour un enfant du foyer.
-- check_and_award_badges() (SECURITY DEFINER, propriétaire de la table) n'est pas concerné : ne pas forcer la RLS.
ALTER POLICY "System can insert badges" ON public.child_badges
TO authenticated
WITH CHECK (
  (
    child_id = auth.uid()
    AND public.has_role(auth.uid(), 'child')
  )
  OR (
    public.has_recent_parent_pin(auth.uid())
    AND public.has_role(child_id, 'child')
    AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  )
);

-- ---------------------------------------------------------------------------------------------------------------
-- 6. Mode vacances : preuve PIN récente exigée
-- ---------------------------------------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.activate_vacation_mode(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.has_role(auth.uid(), 'parent')
     OR public.get_user_family_id(auth.uid()) IS DISTINCT FROM _family_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_recent_parent_pin(auth.uid()) THEN
    RAISE EXCEPTION 'pin_proof_required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.family_settings
  SET vacation_mode = true
  WHERE family_id = _family_id;

  UPDATE public.task_templates
  SET is_active = false
  WHERE family_id = _family_id
    AND disabled_during_vacation = true
    AND is_active = true;
END;
$$;

CREATE OR REPLACE FUNCTION public.deactivate_vacation_mode(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF auth.uid() IS NULL
     OR NOT public.has_role(auth.uid(), 'parent')
     OR public.get_user_family_id(auth.uid()) IS DISTINCT FROM _family_id THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
  IF NOT public.has_recent_parent_pin(auth.uid()) THEN
    RAISE EXCEPTION 'pin_proof_required' USING ERRCODE = '42501';
  END IF;

  UPDATE public.family_settings
  SET vacation_mode = false
  WHERE family_id = _family_id;

  UPDATE public.task_templates
  SET is_active = true
  WHERE family_id = _family_id
    AND disabled_during_vacation = true
    AND is_active = false;
END;
$$;

-- ---------------------------------------------------------------------------------------------------------------
-- 7. RPC d'écriture ouvertes aux parents ajoutées depuis : mêmes règles que les politiques
-- ---------------------------------------------------------------------------------------------------------------
-- « Pas fait » (20261222170000) : écriture parent, donc preuve PIN récente exigée, ce qui l'exclut aussi en mode
-- enfant. Corps identique à la version précédente, seul le contrôle de preuve est ajouté.
CREATE OR REPLACE FUNCTION public.marquer_tache_non_faite(_task_instance_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _inst record;
  _tpl record;
  _points integer;
  _rate numeric;
  _wallet numeric;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_role(auth.uid(), 'parent') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  IF NOT public.has_recent_parent_pin(auth.uid()) THEN
    RAISE EXCEPTION 'pin_proof_required' USING ERRCODE = '42501';
  END IF;

  -- Instance du foyer de l'appelant uniquement, verrouillée contre un double clic ou un second parent.
  -- Même erreur qu'une instance inexistante : aucun oracle sur les identifiants des autres foyers.
  SELECT id, family_id, assigned_to_user_id, status, task_template_id
  INTO _inst
  FROM public.task_instances
  WHERE id = _task_instance_id
    AND family_id = public.get_user_family_id(auth.uid())
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  -- Rejeu (double clic, second parent) : rien à faire.
  IF _inst.status = 'not_done' THEN
    RETURN false;
  END IF;

  IF _inst.status <> 'pending' THEN
    RAISE EXCEPTION 'task_not_pending' USING ERRCODE = '55000';
  END IF;

  IF _inst.assigned_to_user_id IS NULL THEN
    RAISE EXCEPTION 'task_unassigned' USING ERRCODE = '55000';
  END IF;

  SELECT title, points_reward, overdue_penalty_enabled, overdue_penalty_points
  INTO _tpl
  FROM public.task_templates
  WHERE id = _inst.task_template_id;

  _points := CASE
    WHEN COALESCE(_tpl.overdue_penalty_enabled, false) AND COALESCE(_tpl.overdue_penalty_points, 0) > 0
      THEN _tpl.overdue_penalty_points
    ELSE GREATEST(1, COALESCE(_tpl.points_reward, 1))
  END;

  SELECT points_to_money_rate INTO _rate FROM public.family_settings WHERE family_id = _inst.family_id;
  _wallet := round(_points * COALESCE(_rate, 0.1), 2);

  -- guard_task_instances_update laisse passer le propriétaire de la fonction (current_user hors anon/authenticated).
  UPDATE public.task_instances
  SET status = 'not_done',
      completed_at = now()
  WHERE id = _inst.id;

  INSERT INTO public.penalties_log (
    task_instance_id, child_id, family_id, logged_by_parent_id, points_amount, wallet_amount, custom_title
  )
  VALUES (
    _inst.id, _inst.assigned_to_user_id, _inst.family_id, auth.uid(), _points, _wallet, _tpl.title
  )
  ON CONFLICT (task_instance_id) WHERE task_instance_id IS NOT NULL DO NOTHING;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.marquer_tache_non_faite(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.marquer_tache_non_faite(uuid) TO authenticated, service_role;

-- Couleur d'une tâche (20261222120000) : un enfant garde le même droit. Une session parent l'a en mode enfant (elle
-- agit alors comme l'enfant, ce qui est l'usage prévu de l'écran) ou avec une preuve PIN récente ; sinon refus.
CREATE OR REPLACE FUNCTION public.update_child_task_color(p_task_template_id uuid, p_color text)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_color text := NULLIF(p_color, '');
BEGIN
  -- Validation d'entrée d'abord : elle ne lit aucune donnée, donc ne révèle rien sur les modèles.
  IF v_color IS NOT NULL AND v_color NOT IN (
    'bg-red-100 dark:bg-red-900/40',
    'bg-orange-100 dark:bg-orange-900/40',
    'bg-amber-100 dark:bg-amber-900/40',
    'bg-green-100 dark:bg-green-900/40',
    'bg-emerald-100 dark:bg-emerald-900/40',
    'bg-blue-100 dark:bg-blue-900/40',
    'bg-indigo-100 dark:bg-indigo-900/40',
    'bg-purple-100 dark:bg-purple-900/40',
    'bg-pink-100 dark:bg-pink-900/40',
    'bg-slate-100 dark:bg-slate-800'
  ) THEN
    RAISE EXCEPTION 'invalid_color' USING ERRCODE = '22023';
  END IF;

  IF public.has_role(auth.uid(), 'parent')
     AND public.get_active_child_mode() IS NULL
     AND NOT public.has_recent_parent_pin(auth.uid()) THEN
    RAISE EXCEPTION 'pin_proof_required' USING ERRCODE = '42501';
  END IF;

  -- Contrôle d'appartenance et écriture en une seule instruction : pas de fenêtre entre vérification et mise à jour.
  UPDATE public.task_templates
     SET child_bg_color = v_color
   WHERE id = p_task_template_id
     AND family_id = public.get_user_family_id(auth.uid());

  IF NOT FOUND THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.update_child_task_color(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_child_task_color(uuid, text) TO authenticated, service_role;

-- ---------------------------------------------------------------------------------------------------------------
-- 8. Filet de sécurité : aucune politique qui appelle ces fonctions ne reste ouverte à PUBLIC (anon n'a pas le droit
-- EXECUTE et obtiendrait « permission denied » au lieu de 0 ligne).
-- ---------------------------------------------------------------------------------------------------------------
DO $$
DECLARE
  _p record;
BEGIN
  FOR _p IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND 'public' = ANY (roles)
      AND (coalesce(qual, '') ~ '(get_active_child_mode|has_recent_parent_pin)\('
        OR coalesce(with_check, '') ~ '(get_active_child_mode|has_recent_parent_pin)\(')
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO authenticated', _p.policyname, _p.schemaname, _p.tablename);
  END LOOP;
END;
$$;
