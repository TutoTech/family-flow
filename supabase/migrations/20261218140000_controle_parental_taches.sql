-- Tâches et récompenses : contrôles de validation côté serveur.
-- Un non-parent ne fait passer une tâche que par les transitions prévues pour l'enfant, sans toucher aux colonnes
-- de validation ; la preuve photo est exigée par la base ; une demande de récompense naît toujours « requested ».
-- Migration additive et idempotente (durcissement, aucune donnée modifiée) : compatible avec la version
-- précédente de l'application, dont les écritures enfant restent dans les transitions autorisées.
-- Retour arrière : DROP TRIGGER aa_guard_task_instances_update ; DROP FUNCTION
-- guard_task_instances_update() ; restaurer la clause WITH CHECK de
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

    -- Une tâche d'un jour passé ne se soumet plus : la validation automatique après minuit validerait sans parent
    -- toute tâche « en attente de validation » antérieure au jour local du foyer (même expression que
    -- auto_validate_pending_tasks).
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

-- Préfixe « aa_ » : la garde s'exécute avant les autres déclencheurs BEFORE UPDATE.
DROP TRIGGER IF EXISTS aa_guard_task_instances_update ON public.task_instances;
CREATE TRIGGER aa_guard_task_instances_update
  BEFORE UPDATE ON public.task_instances
  FOR EACH ROW EXECUTE FUNCTION public.guard_task_instances_update();

-- La fonction de déclencheur n'est jamais appelable directement.
REVOKE ALL ON FUNCTION public.guard_task_instances_update() FROM PUBLIC, anon, authenticated;

-- 2. Demandes de récompense : un enfant ne crée qu'une demande « requested », sans approbation renseignée ;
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
