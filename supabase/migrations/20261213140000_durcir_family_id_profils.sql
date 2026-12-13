-- L'appartenance à un foyer (profiles.family_id) ne change plus que via des fonctions serveur contrôlées.
-- Adhésion d'un utilisateur : RPC join_family_by_invite_code, qui exige le code d'invitation du foyer.
-- Migration additive et idempotente (rejouable) : aucune donnée modifiée, aucun objet existant supprimé.

-- 1. Garde sur family_id.
-- SECURITY INVOKER volontaire : current_user vaut 'authenticated' ou 'anon' pour une requête PostgREST
-- directe, et le propriétaire de la fonction à l'intérieur d'une fonction SECURITY DEFINER. Les fonctions
-- serveur (create_family_and_join, attach_child_to_family, join_family_by_invite_code) et service_role
-- (Edge Functions) restent donc autorisées. auth.role() ne convient pas : le claim JWT reste
-- 'authenticated' même à l'intérieur d'une fonction SECURITY DEFINER.
CREATE OR REPLACE FUNCTION public.guard_profiles_family_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user IN ('anon', 'authenticated') THEN
    IF TG_OP = 'INSERT' AND NEW.family_id IS NOT NULL THEN
      RAISE EXCEPTION 'family_change_forbidden' USING ERRCODE = '42501';
    END IF;
    IF TG_OP = 'UPDATE' AND NEW.family_id IS DISTINCT FROM OLD.family_id THEN
      RAISE EXCEPTION 'family_change_forbidden' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.guard_profiles_family_id() IS
  'Garde : profiles.family_id ne change que via des fonctions serveur contrôlées.';

-- Les triggers BEFORE d'une même table s'exécutent par ordre alphabétique de nom : le préfixe « aa_ »
-- fait passer la garde avant les contrôles de quota (enforce_family_limits_on_profile_update,
-- on_profile_family_limit), pour que le refus soit toujours le même, quel que soit le foyer visé.
DROP TRIGGER IF EXISTS aa_guard_profiles_family_id ON public.profiles;
CREATE TRIGGER aa_guard_profiles_family_id
  BEFORE INSERT OR UPDATE OF family_id ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_profiles_family_id();

-- 2. WITH CHECK explicite sur la mise à jour de son propre profil (ALTER POLICY : idempotent, sans DROP).
ALTER POLICY "Users can update their own profile" ON public.profiles
  USING (user_id = auth.uid())
  WITH CHECK (user_id = auth.uid());

-- 3. Adhésion à un foyer par code d'invitation.
CREATE OR REPLACE FUNCTION public.join_family_by_invite_code(_code text)
RETURNS TABLE (joined_family_id uuid, joined_family_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
-- Le trigger de semis des tâches d'exemple peut dépasser le statement_timeout par défaut
-- (même raison que attach_child_to_family).
SET statement_timeout TO '60s'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _norm text := lower(trim(coalesce(_code, '')));
  _family uuid;
  _family_name text;
  _current uuid;
  _profile_found boolean;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;

  IF _norm = '' OR length(_norm) > 64 THEN
    RAISE EXCEPTION 'invalid_invite_code';
  END IF;

  -- Le verrou sur le foyer sérialise les adhésions concurrentes : le comptage des quotas reste juste.
  SELECT f.id, f.name INTO _family, _family_name
  FROM public.families f
  WHERE f.invite_code = _norm
  FOR UPDATE;

  IF _family IS NULL THEN
    RAISE EXCEPTION 'invalid_invite_code';
  END IF;

  SELECT true, p.family_id INTO _profile_found, _current
  FROM public.profiles p
  WHERE p.user_id = _uid
  FOR UPDATE;

  IF _profile_found IS NULL THEN
    RAISE EXCEPTION 'profile_not_found';
  END IF;

  IF _current IS NOT NULL THEN
    RAISE EXCEPTION 'already_in_family';
  END IF;

  -- Les quotas du plan restent appliqués par les triggers existants sur profiles.
  UPDATE public.profiles p SET family_id = _family WHERE p.user_id = _uid;

  RETURN QUERY SELECT _family, _family_name;
END;
$$;

REVOKE ALL ON FUNCTION public.join_family_by_invite_code(text) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.join_family_by_invite_code(text) TO authenticated;
