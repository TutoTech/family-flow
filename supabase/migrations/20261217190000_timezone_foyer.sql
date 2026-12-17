-- Fuseau horaire du foyer : les jours et les échéances des tâches ne se calculent plus en UTC.
-- Pour une famille en Europe/Paris, une tâche due à 20:00 expirait à 21:00 ou 22:00 heure locale et, entre 00:00 et
-- 02:00, l'application affichait encore les tâches de la veille.
--
-- Cette migration :
--   * ajoute family_settings.timezone (nom IANA, 'Europe/Paris' par défaut) ;
--   * valide ce nom par un déclencheur (une contrainte CHECK ne peut pas lire pg_timezone_names) ;
--   * calcule « aujourd'hui » et due_at dans le fuseau du foyer (génération quotidienne), ainsi que le seuil
--     d'auto-validation et les jours de série (streak).
-- Les task_instances déjà créées ne sont pas réécrites : leur scheduled_for_date et leur due_at restent inchangés.
--
-- Expand uniquement. Compatibilité N-1 : le code précédent ne lit ni n'écrit timezone, la valeur par défaut le
-- couvre ; les trois fonctions gardent leur signature et leurs droits (REVOKE/GRANT de
-- 20261217180000_droits_execution_fonctions_public.sql, conservés par CREATE OR REPLACE).
-- Durée et verrouillage : négligeables (ADD COLUMN avec valeur par défaut constante, sans réécriture de table).
-- Retour arrière : une migration ultérieure rétablit les définitions précédentes des trois fonctions ; la colonne
-- et le déclencheur peuvent rester sans effet sur le code N-1.

-- 1. Colonne.
ALTER TABLE public.family_settings
  ADD COLUMN IF NOT EXISTS timezone text NOT NULL DEFAULT 'Europe/Paris';

-- 2. Validation du nom de fuseau (ADR-01 : déclencheur, car CHECK n'accepte pas de sous-requête).
CREATE OR REPLACE FUNCTION public.validate_family_settings_timezone()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NEW.timezone IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_catalog.pg_timezone_names WHERE name = NEW.timezone) THEN
    RAISE EXCEPTION 'invalid timezone: %', NEW.timezone USING ERRCODE = '22023';
  END IF;
  RETURN NEW;
END;
$$;

-- Fonction de déclencheur : aucun rôle n'a à l'appeler directement.
REVOKE ALL ON FUNCTION public.validate_family_settings_timezone() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS validate_family_settings_timezone ON public.family_settings;
CREATE TRIGGER validate_family_settings_timezone
  BEFORE INSERT OR UPDATE OF timezone ON public.family_settings
  FOR EACH ROW EXECUTE FUNCTION public.validate_family_settings_timezone();

-- 3. Génération quotidienne : jour et échéance dans le fuseau du foyer.
CREATE OR REPLACE FUNCTION private.generate_daily_task_instances_impl(_family_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _template RECORD;
  _tz text;
  _today date;
  _day_of_week int; -- 0=Sun, 6=Sat
  _is_weekday boolean;
  _is_weekend boolean;
  _should_create boolean;
BEGIN
  -- Fuseau du foyer (repli Europe/Paris si le foyer n'a pas de réglage), puis jour local.
  SELECT COALESCE(
    (SELECT fs.timezone FROM public.family_settings fs WHERE fs.family_id = _family_id),
    'Europe/Paris'
  ) INTO _tz;
  _today := (now() AT TIME ZONE _tz)::date;
  _day_of_week := EXTRACT(DOW FROM _today)::int;
  _is_weekday := _day_of_week BETWEEN 1 AND 5;
  _is_weekend := _day_of_week IN (0, 6);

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
      -- L'heure limite est une heure murale du foyer : (date + heure) AT TIME ZONE donne l'instant UTC exact,
      -- été comme hiver (équivalent de make_timestamptz sur les mêmes composantes).
      INSERT INTO public.task_instances (
        task_template_id, family_id, assigned_to_user_id,
        scheduled_for_date, due_at, status
      ) VALUES (
        _template.id, _family_id, _template.assigned_to_user_id,
        _today, (_today + _template.due_time) AT TIME ZONE _tz, 'pending'
      );
    END IF;
  END LOOP;
END;
$$;

-- 4. Auto-validation : « jour strictement antérieur » s'entend dans le fuseau du foyer.
CREATE OR REPLACE FUNCTION public.auto_validate_pending_tasks()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  _count integer := 0;
BEGIN
  WITH to_validate AS (
    SELECT ti.id
    FROM public.task_instances ti
    JOIN public.task_templates tt ON tt.id = ti.task_template_id
    JOIN public.family_settings fs ON fs.family_id = ti.family_id
    WHERE ti.status = 'awaiting_validation'
      AND ti.scheduled_for_date < (now() AT TIME ZONE COALESCE(fs.timezone, 'Europe/Paris'))::date
      AND COALESCE(tt.auto_validate_after_midnight, fs.auto_validate_after_midnight) = true
  )
  UPDATE public.task_instances ti
  SET status = 'validated',
      validated_at = now(),
      updated_at = now()
  FROM to_validate
  WHERE ti.id = to_validate.id;

  GET DIAGNOSTICS _count = ROW_COUNT;
  RETURN _count;
END;
$function$;

-- 5. Série : jour courant et jour des pénalités dans le fuseau du foyer de l'enfant.
CREATE OR REPLACE FUNCTION public.calculate_child_streak(child_uuid uuid)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $function$
DECLARE
  _streak integer := 0;
  _tz text;
  _today date;
  _current_date date;
  _earliest_date date;
  _tasks_exist boolean;
  _uncompleted_tasks boolean;
  _failed_tasks boolean;
  _had_penalty boolean;
BEGIN
  SELECT COALESCE(fs.timezone, 'Europe/Paris') INTO _tz
  FROM public.profiles p
  LEFT JOIN public.family_settings fs ON fs.family_id = p.family_id
  WHERE p.user_id = child_uuid;
  _tz := COALESCE(_tz, 'Europe/Paris');

  _today := (now() AT TIME ZONE _tz)::date;
  _current_date := _today;

  -- Borne inférieure : la plus ancienne tâche ou pénalité de l'enfant ; sans historique, la série vaut 0.
  SELECT LEAST(
    (SELECT MIN(scheduled_for_date) FROM public.task_instances WHERE assigned_to_user_id = child_uuid),
    (SELECT MIN((created_at AT TIME ZONE _tz)::date) FROM public.penalties_log WHERE child_id = child_uuid)
  ) INTO _earliest_date;

  IF _earliest_date IS NULL THEN
    RETURN 0;
  END IF;

  LOOP
    -- Sortir si on a dépassé la plus ancienne donnée connue
    IF _current_date < _earliest_date THEN
      EXIT;
    END IF;

    -- 1. Vérifier les pénalités sur ce jour
    SELECT EXISTS (
      SELECT 1 FROM public.penalties_log
      WHERE child_id = child_uuid AND (created_at AT TIME ZONE _tz)::date = _current_date
    ) INTO _had_penalty;

    -- 2. Vérifier les tâches échouées sur ce jour
    SELECT EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE assigned_to_user_id = child_uuid AND scheduled_for_date = _current_date
        AND status IN ('late', 'not_done')
    ) INTO _failed_tasks;

    IF _had_penalty OR _failed_tasks THEN
      EXIT;
    END IF;

    -- 3. Vérifier si des tâches existent ce jour
    SELECT EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE assigned_to_user_id = child_uuid AND scheduled_for_date = _current_date
    ) INTO _tasks_exist;

    -- 4. Vérifier les tâches non terminées
    SELECT EXISTS (
      SELECT 1 FROM public.task_instances
      WHERE assigned_to_user_id = child_uuid AND scheduled_for_date = _current_date
        AND status = 'pending'
    ) INTO _uncompleted_tasks;

    IF _tasks_exist THEN
      IF _uncompleted_tasks THEN
        IF _current_date = _today THEN
          -- Aujourd'hui : on continue (pas encore terminé)
          NULL;
        ELSE
          EXIT;
        END IF;
      ELSE
        _streak := _streak + 1;
      END IF;
    END IF;

    _current_date := _current_date - 1;

    -- Garde-fou
    IF _streak > 1000 THEN
       EXIT;
    END IF;
  END LOOP;

  RETURN _streak;
END;
$function$;
