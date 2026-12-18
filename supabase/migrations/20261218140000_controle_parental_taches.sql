-- Tâches et récompenses : contrôles de validation côté serveur.
-- Un non-parent ne fait passer une tâche que par les transitions prévues pour l'enfant, sans toucher aux colonnes
-- de validation ; la preuve photo est exigée par la base ; une demande de récompense naît toujours « requested ».
-- Migration additive et idempotente (durcissement, aucune donnée modifiée) : compatible avec la version
-- précédente de l'application, dont les écritures enfant restent dans les transitions autorisées.
-- Retour arrière : DROP TRIGGER aa_guard_task_instances_update, on_child_task_not_done ; DROP FUNCTION
-- guard_task_instances_update(), handle_child_task_not_done() ; restaurer la clause WITH CHECK de
-- 20261217150000 sur « Children or parents can request redemptions ».

-- 1. Garde des écritures sur task_instances. SECURITY INVOKER volontaire, comme guard_families_plan :
-- current_user vaut 'anon' / 'authenticated' pour une requête PostgREST directe, et le propriétaire dans une
-- fonction SECURITY DEFINER ; ces fonctions, les autres déclencheurs et service_role restent donc autorisés.
CREATE OR REPLACE FUNCTION public.guard_task_instances_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF current_user NOT IN ('anon', 'authenticated') OR public.has_role(auth.uid(), 'parent') THEN
    RETURN NEW;
  END IF;

  IF NEW.assigned_to_user_id IS DISTINCT FROM OLD.assigned_to_user_id
     OR NEW.family_id IS DISTINCT FROM OLD.family_id
     OR NEW.task_template_id IS DISTINCT FROM OLD.task_template_id
     OR NEW.validated_by_user_id IS DISTINCT FROM OLD.validated_by_user_id
     OR NEW.validated_at IS DISTINCT FROM OLD.validated_at
     OR NEW.scheduled_for_date IS DISTINCT FROM OLD.scheduled_for_date
     OR NEW.due_at IS DISTINCT FROM OLD.due_at
     OR NEW.display_order IS DISTINCT FROM OLD.display_order THEN
    RAISE EXCEPTION 'task_instance_forbidden' USING ERRCODE = '42501';
  END IF;

  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NOT (
      (OLD.status IN ('pending', 'rejected', 'late') AND NEW.status = 'awaiting_validation')
      OR (OLD.status = 'awaiting_validation' AND NEW.status = 'pending')
      OR (OLD.status = 'pending' AND NEW.status IN ('skipped', 'not_done'))
    ) THEN
      RAISE EXCEPTION 'task_status_transition_forbidden' USING ERRCODE = '42501';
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

-- Préfixe « aa_ » : la garde s'exécute avant les autres déclencheurs BEFORE UPDATE.
DROP TRIGGER IF EXISTS aa_guard_task_instances_update ON public.task_instances;
CREATE TRIGGER aa_guard_task_instances_update
  BEFORE UPDATE ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.guard_task_instances_update();

-- 2. « Pas fait » côté enfant : la pénalité est créée par le serveur, une seule fois par tâche. L'enfant n'écrit
-- ni dans penalties_log ni dans child_stats (réservés aux parents). Le débit est fait par handle_penalty_logged.
-- Aucun effet pour un parent (l'application gère sa pénalité) ni pour service_role (auth.uid() NULL).
CREATE OR REPLACE FUNCTION public.handle_child_task_not_done()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  _title text;
  _points_reward integer;
  _overdue_enabled boolean;
  _overdue_points integer;
  _penalty_points integer;
  _rate numeric;
  _logged_by uuid;
BEGIN
  IF auth.uid() IS NULL OR public.has_role(auth.uid(), 'parent') THEN
    RETURN NEW;
  END IF;

  IF NEW.assigned_to_user_id IS DISTINCT FROM auth.uid()
     OR public.get_user_family_id(NEW.assigned_to_user_id) IS DISTINCT FROM NEW.family_id THEN
    RAISE EXCEPTION 'task_instance_forbidden' USING ERRCODE = '42501';
  END IF;

  SELECT title, points_reward, overdue_penalty_enabled, overdue_penalty_points
  INTO _title, _points_reward, _overdue_enabled, _overdue_points
  FROM public.task_templates
  WHERE id = NEW.task_template_id AND family_id = NEW.family_id;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  _penalty_points := CASE
    WHEN _overdue_enabled AND COALESCE(_overdue_points, 0) > 0 THEN _overdue_points
    ELSE GREATEST(1, COALESCE(_points_reward, 1))
  END;
  _rate := COALESCE((SELECT points_to_money_rate FROM public.family_settings WHERE family_id = NEW.family_id), 0.10);

  -- logged_by_parent_id est obligatoire : un parent du foyer, à défaut l'enfant lui-même.
  SELECT p.user_id INTO _logged_by
  FROM public.profiles p
  JOIN public.user_roles ur ON ur.user_id = p.user_id AND ur.role = 'parent'
  WHERE p.family_id = NEW.family_id
  ORDER BY p.user_id
  LIMIT 1;

  INSERT INTO public.penalties_log (
    task_instance_id, child_id, family_id, logged_by_parent_id, points_amount, wallet_amount, custom_title
  )
  VALUES (
    NEW.id, NEW.assigned_to_user_id, NEW.family_id, COALESCE(_logged_by, NEW.assigned_to_user_id),
    _penalty_points, ROUND((_penalty_points * _rate)::numeric, 2), _title
  )
  ON CONFLICT (task_instance_id) WHERE task_instance_id IS NOT NULL DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_child_task_not_done ON public.task_instances;
CREATE TRIGGER on_child_task_not_done
  AFTER UPDATE OF status ON public.task_instances
  FOR EACH ROW
  WHEN (OLD.status = 'pending' AND NEW.status = 'not_done')
  EXECUTE FUNCTION public.handle_child_task_not_done();

-- Les fonctions de déclencheur ne sont jamais appelables directement.
REVOKE ALL ON FUNCTION public.guard_task_instances_update() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_child_task_not_done() FROM PUBLIC, anon, authenticated;

-- 3. Demandes de récompense : un enfant ne crée qu'une demande « requested », sans approbation renseignée ;
-- l'approbation passe par la mise à jour réservée aux parents (handle_redemption_approved, en UPDATE).
ALTER POLICY "Children or parents can request redemptions" ON public.reward_redemptions
WITH CHECK (
  (
    child_id = auth.uid()
    OR (
      public.has_role(auth.uid(), 'parent')
      AND public.get_user_family_id(child_id) = public.get_user_family_id(auth.uid())
    )
  )
  AND EXISTS (
    SELECT 1 FROM public.rewards r
    WHERE r.id = reward_redemptions.reward_id
      AND r.family_id = public.get_user_family_id(auth.uid())
  )
  AND (
    public.has_role(auth.uid(), 'parent')
    OR (status = 'requested' AND approved_by_parent_id IS NULL)
  )
);
