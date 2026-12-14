-- profiles.family_id ne change plus que via des fonctions serveur contrôlées ; un utilisateur rejoint un foyer par la
-- RPC join_family_by_invite_code. Migration additive et idempotente : aucune donnée modifiée, aucun objet supprimé.

-- 1. Garde. SECURITY INVOKER volontaire : current_user vaut 'anon' / 'authenticated' pour une requête PostgREST
-- directe, et le propriétaire à l'intérieur d'une fonction SECURITY DEFINER ; ces fonctions et service_role
-- (Edge Functions) restent donc autorisés. auth.role() ne convient pas : le claim JWT ne change pas dans une
-- fonction SECURITY DEFINER. Pour tous les rôles, un profil rattaché ne passe jamais directement d'un foyer à
-- un autre : une écriture fondée sur une lecture périmée (ex. create_family_and_join, qui contrôle sans verrou)
-- échoue au lieu d'écraser une adhésion validée entre-temps (le trigger voit la ligne verrouillée à jour).
CREATE OR REPLACE FUNCTION public.guard_profiles_family_id()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF (TG_OP = 'UPDATE' AND OLD.family_id IS NOT NULL AND NEW.family_id IS NOT NULL AND NEW.family_id <> OLD.family_id)
     OR (current_user IN ('anon', 'authenticated')
       AND ((TG_OP = 'INSERT' AND NEW.family_id IS NOT NULL)
         OR (TG_OP = 'UPDATE' AND NEW.family_id IS DISTINCT FROM OLD.family_id))) THEN
    RAISE EXCEPTION 'family_change_forbidden' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;

-- Les triggers BEFORE s'exécutent par ordre alphabétique : « aa_ » fait passer la garde avant les contrôles de
-- quota (enforce_family_limits_on_profile_update, on_profile_family_limit), pour un refus toujours identique.
DROP TRIGGER IF EXISTS aa_guard_profiles_family_id ON public.profiles;
CREATE TRIGGER aa_guard_profiles_family_id
  BEFORE INSERT OR UPDATE OF family_id ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.guard_profiles_family_id();

-- 2. WITH CHECK explicite (ALTER POLICY : idempotent, sans DROP).
ALTER POLICY "Users can update their own profile" ON public.profiles
  USING (user_id = auth.uid()) WITH CHECK (user_id = auth.uid());

-- 3. Toute fonction qui affecte profiles.family_id à un foyer existant verrouille d'abord la ligne du foyer, puis
-- le profil : les contrôles de quota (triggers existants) sont ainsi sérialisés entre tous les chemins, dans un
-- ordre unique qui évite les interblocages. statement_timeout étendu : le semis des tâches d'exemple peut être lent.

-- 3a. Adhésion par code d'invitation.
CREATE OR REPLACE FUNCTION public.join_family_by_invite_code(_code text)
RETURNS TABLE (joined_family_id uuid, joined_family_name text)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout TO '60s'
AS $$
DECLARE
  _uid uuid := auth.uid();
  _norm text := lower(trim(coalesce(_code, '')));
  _family uuid;
  _family_name text;
  _current uuid;
BEGIN
  IF _uid IS NULL THEN
    RAISE EXCEPTION 'not_authenticated' USING ERRCODE = '42501';
  END IF;
  IF _norm = '' OR length(_norm) > 64 THEN
    RAISE EXCEPTION 'invalid_invite_code';
  END IF;

  -- Le verrou sur le foyer sérialise les adhésions concurrentes : le comptage des quotas reste juste.
  SELECT f.id, f.name INTO _family, _family_name FROM public.families f WHERE f.invite_code = _norm FOR UPDATE;
  IF _family IS NULL THEN
    RAISE EXCEPTION 'invalid_invite_code';
  END IF;

  SELECT p.family_id INTO _current FROM public.profiles p WHERE p.user_id = _uid FOR UPDATE;
  IF NOT FOUND THEN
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

-- 3b. Rattachement d'un enfant par le serveur (Edge Function create-child-account) : même signature et mêmes
-- droits qu'avant, avec le même ordre de verrouillage que l'adhésion par code.
CREATE OR REPLACE FUNCTION public.attach_child_to_family(_user_id uuid, _family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
SET statement_timeout TO '60s'
AS $$
BEGIN
  PERFORM 1 FROM public.families f WHERE f.id = _family_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'family_not_found';
  END IF;
  PERFORM 1 FROM public.profiles p WHERE p.user_id = _user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'profile_not_found';
  END IF;
  UPDATE public.profiles p SET family_id = _family_id WHERE p.user_id = _user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.attach_child_to_family(uuid, uuid) FROM public, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.attach_child_to_family(uuid, uuid) TO service_role;
