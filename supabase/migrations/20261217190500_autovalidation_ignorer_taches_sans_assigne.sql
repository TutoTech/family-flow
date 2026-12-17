-- Validation automatique : ignorer les tâches sans assigné (WORK-455, revue sécurité).
-- Depuis 20261217190300, une tâche dont l'assigné a supprimé son compte est conservée avec un assigné NULL.
-- Le trigger handle_task_validated refuse de valider une tâche dont l'assigné n'est pas du foyer
-- (cross_family_task_forbidden) : comme auto_validate_pending_tasks() valide tous les foyers en un seul UPDATE,
-- une seule tâche orpheline ferait échouer la validation de tous les foyers.
-- Type : fonction seule, aucun changement de schéma ; CREATE OR REPLACE conserve les droits d'exécution
-- (service_role uniquement, voir 20261217180000_droits_execution_fonctions_public).
-- Partie de la définition de 20261217190000_timezone_foyer (jour local du foyer), à laquelle seule la dernière
-- condition est ajoutée. Retour arrière : réappliquer cette définition (sans la dernière condition).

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
      -- Le trigger de validation refuserait ces lignes et annulerait tout l'UPDATE.
      AND public.get_user_family_id(ti.assigned_to_user_id) = ti.family_id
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
