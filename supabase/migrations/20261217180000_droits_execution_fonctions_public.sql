-- Fonctions SQL du schéma public : droits d'exécution explicites.
-- Le droit EXECUTE accordé par défaut à PUBLIC (donc à anon et authenticated) n'avait jamais été révoqué sur des
-- fonctions SECURITY DEFINER qui ne contrôlaient ni l'appelant ni son foyer. Cette migration :
--   * réserve les fonctions de maintenance à service_role ;
--   * borne le mode vacances aux parents du foyer ciblé ;
--   * borne la génération quotidienne aux membres du foyer ciblé et à service_role ;
--   * retire anon des fonctions d'aide aux politiques et des RPC réservées aux comptes connectés.
-- Seules lookup_family_by_invite_code et get_child_login_email restent appelables sans session (parcours de
-- connexion et d'adhésion), liste blanche vérifiée par supabase/tests/rls_activee.test.sql.
--
-- Migration publiée intacte : 20260417062808_532f63ba-28fc-4cf2-ab91-4448b6e23934.sql contient un identifiant
-- de foyer codé en dur et n'est volontairement pas modifiée. Aucun identifiant de foyer ne doit plus être codé en
-- dur dans une migration : les données propres à un environnement relèvent de supabase/seed.sql ou d'un script
-- d'administration, jamais d'une migration rejouée partout.
--
-- Durcissement seul (expand) : aucune table, colonne ni donnée n'est modifiée ; durée et verrouillage négligeables.
-- Compatibilité N-1 : le code précédent n'appelle ces fonctions que sous les rôles autorisés ci-dessous.
-- Retour arrière : nouvelle migration rétablissant les définitions de 20260401210000 (mode vacances) et
-- 20261217170000 (génération quotidienne) ainsi que les droits par défaut.

-- 1. Maintenance : service_role uniquement (fonction daily-task-reset). trigger_update_streak et
-- update_all_streaks restent SECURITY DEFINER, propriété de postgres, et gardent donc le droit d'appeler
-- calculate_child_streak.
REVOKE ALL ON FUNCTION public.update_all_streaks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auto_validate_pending_tasks() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.calculate_child_streak(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.update_all_streaks() TO service_role;
GRANT EXECUTE ON FUNCTION public.auto_validate_pending_tasks() TO service_role;
GRANT EXECUTE ON FUNCTION public.calculate_child_streak(uuid) TO service_role;

-- 2. Mode vacances : parent du foyer ciblé uniquement. Le contrôle est dans la fonction (SECURITY DEFINER :
-- l'appel se fait avec les droits du propriétaire, la politique RLS ne s'applique pas).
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

-- Le contrôle exige une session utilisateur (auth.uid()) : service_role n'a pas d'usage légitime ici.
REVOKE ALL ON FUNCTION public.activate_vacation_mode(uuid) FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.deactivate_vacation_mode(uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.activate_vacation_mode(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.deactivate_vacation_mode(uuid) TO authenticated;

-- 3. Génération quotidienne. Appelants légitimes : un membre du foyer (client), service_role (daily-task-reset)
-- et des déclencheurs SECURITY DEFINER (handle_new_family, handle_seed_example_tasks), pour lesquels
-- current_user vaut le propriétaire. Dans une fonction SECURITY DEFINER, current_user ne désigne plus l'appelant
-- réel : le contrôle est donc porté par une enveloppe SECURITY INVOKER, qui délègue le travail à une
-- implémentation SECURITY DEFINER placée dans le schéma private, que PostgREST n'expose pas.
CREATE OR REPLACE FUNCTION private.generate_daily_task_instances_impl(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _template RECORD;
  _today date := CURRENT_DATE;
  _day_of_week int := EXTRACT(DOW FROM _today)::int; -- 0=Sun, 6=Sat
  _is_weekday boolean := _day_of_week BETWEEN 1 AND 5;
  _is_weekend boolean := _day_of_week IN (0, 6);
  _should_create boolean;
BEGIN
  FOR _template IN
    SELECT * FROM public.task_templates
    WHERE family_id = _family_id AND is_active = true
      AND public.get_user_family_id(assigned_to_user_id) = _family_id
  LOOP
    -- Check if instance already exists for today
    IF EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE task_template_id = _template.id
        AND scheduled_for_date = _today
    ) THEN
      CONTINUE;
    END IF;

    -- Determine if we should create based on recurrence
    _should_create := false;
    CASE _template.recurrence_type
      WHEN 'daily' THEN _should_create := true;
      WHEN 'weekdays' THEN _should_create := _is_weekday;
      WHEN 'weekends' THEN _should_create := _is_weekend;
      WHEN 'weekly' THEN
        -- Check if today matches the configured day
        IF _template.recurrence_config IS NOT NULL AND _template.recurrence_config ? 'day_of_week' THEN
          _should_create := (_template.recurrence_config->>'day_of_week')::int = _day_of_week;
        ELSE
          _should_create := _day_of_week = 1; -- default Monday
        END IF;
      WHEN 'custom' THEN
        IF _template.recurrence_config IS NOT NULL AND _template.recurrence_config ? 'days' THEN
          _should_create := _day_of_week::text = ANY(
            SELECT jsonb_array_elements_text(_template.recurrence_config->'days')
          );
        END IF;
    END CASE;

    IF _should_create THEN
      INSERT INTO public.task_instances (
        task_template_id, family_id, assigned_to_user_id,
        scheduled_for_date, due_at, status
      ) VALUES (
        _template.id, _family_id, _template.assigned_to_user_id,
        _today, (_today || ' ' || _template.due_time)::timestamptz, 'pending'
      );
    END IF;
  END LOOP;
END;
$$;

REVOKE ALL ON FUNCTION private.generate_daily_task_instances_impl(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION private.generate_daily_task_instances_impl(uuid) TO authenticated, service_role;
-- L'enveloppe, SECURITY INVOKER, a besoin de traverser le schéma private pour atteindre l'implémentation.
GRANT USAGE ON SCHEMA private TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.generate_daily_task_instances(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user = 'authenticated' THEN
    IF auth.uid() IS NULL
       OR public.get_user_family_id(auth.uid()) IS DISTINCT FROM _family_id THEN
      RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
    END IF;
  ELSIF current_user NOT IN ('postgres', 'supabase_admin', 'service_role') THEN
    RAISE EXCEPTION 'forbidden' USING ERRCODE = '42501';
  END IF;

  PERFORM private.generate_daily_task_instances_impl(_family_id);
END;
$$;

REVOKE ALL ON FUNCTION public.generate_daily_task_instances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.generate_daily_task_instances(uuid) TO authenticated, service_role;

-- 4. Fonctions d'aide aux politiques et RPC réservées aux comptes connectés : anon n'en a aucun usage.
-- Les politiques qui les appellent doivent donc cibler authenticated (voir plus bas).
REVOKE ALL ON FUNCTION public.has_role(uuid, public.app_role) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.get_user_family_id(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.create_family_and_join(text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.update_child_task_color(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.has_role(uuid, public.app_role) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.get_user_family_id(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.create_family_and_join(text) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.update_child_task_color(uuid, text) TO authenticated, service_role;

-- Les politiques de public sans clause TO s'appliquent aussi à anon : PostgreSQL y évaluerait has_role ou
-- get_user_family_id avec les droits d'anon et lèverait « permission denied » au lieu de renvoyer 0 ligne.
-- On les cible sur authenticated, sans toucher à leurs expressions USING / WITH CHECK (ALTER POLICY ... TO).
-- anon garde zéro accès : il n'avait de toute façon aucune ligne visible (auth.uid() est nul).
DO $$
DECLARE
  _p record;
BEGIN
  FOR _p IN
    SELECT schemaname, tablename, policyname
    FROM pg_policies
    WHERE schemaname = 'public'
      AND roles = '{public}'
      AND coalesce(qual, '') || ' ' || coalesce(with_check, '') ~ '(get_user_family_id|has_role)\('
  LOOP
    EXECUTE format('ALTER POLICY %I ON %I.%I TO authenticated', _p.policyname, _p.schemaname, _p.tablename);
  END LOOP;
END
$$;
