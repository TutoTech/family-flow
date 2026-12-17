-- Cohérence du foyer pour les modèles de tâche et les badges : même règle que pour les migrations
-- 20261217150000 et 20261217160000 (l'enfant ciblé doit appartenir au foyer de l'appelant).
-- Durcissement seul : aucune table, colonne ni donnée n'est modifiée ; les parcours d'un même foyer restent
-- autorisés. Retour arrière : nouvelle migration rétablissant les définitions de 20260308043251 (politiques
-- de task_templates), 20260308143849 (badges), 20260308094208 (génération quotidienne) et 20260308204258
-- (notification de création).

-- 1. Modèles de tâche : enfant assigné du foyer et auteur égal à l'appelant (le nom affiché en vient).
ALTER POLICY "Parents can insert task templates" ON public.task_templates
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
  AND created_by_user_id = auth.uid()
);

ALTER POLICY "Parents can update task templates" ON public.task_templates
WITH CHECK (
  public.has_role(auth.uid(), 'parent')
  AND family_id = public.get_user_family_id(auth.uid())
  AND public.get_user_family_id(assigned_to_user_id) = public.get_user_family_id(auth.uid())
);

-- Défense en profondeur : pas de notification vers un enfant d'un autre foyer, sans lever d'erreur.
CREATE OR REPLACE FUNCTION public.handle_task_created_notification()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _parent_name text;
BEGIN
  IF public.get_user_family_id(NEW.assigned_to_user_id) IS DISTINCT FROM NEW.family_id THEN
    RETURN NEW;
  END IF;

  -- Only notify if the assigned user is a child
  IF public.has_role(NEW.assigned_to_user_id, 'child') THEN
    SELECT name INTO _parent_name FROM public.profiles WHERE user_id = NEW.created_by_user_id;

    INSERT INTO public.notifications (user_id, title, body, type, metadata)
    VALUES (
      NEW.assigned_to_user_id,
      'Nouvelle tâche assignée',
      COALESCE(_parent_name, 'Un parent') || ' t''a assigné la tâche "' || COALESCE(NEW.title, '?') || '"',
      'task_assigned',
      jsonb_build_object('task_template_id', NEW.id, 'parent_id', NEW.created_by_user_id)
    );
  END IF;
  RETURN NEW;
END;
$$;

-- La génération quotidienne ignore (sans erreur, pour ne pas interrompre la boucle sur les autres foyers)
-- les modèles dont l'enfant assigné n'est pas du foyer.
CREATE OR REPLACE FUNCTION public.generate_daily_task_instances(_family_id uuid)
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

-- 2. Badges : la branche parent est bornée au foyer (l'attribution automatique passe par un déclencheur
-- SECURITY DEFINER qui ne dépend pas de cette politique).
ALTER POLICY "System can insert badges" ON public.child_badges
WITH CHECK (
  child_id = auth.uid()
  OR (
    public.has_role(auth.uid(), 'parent')
    AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
  )
);
