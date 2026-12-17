-- Validation des sept clés étrangères recréées en NOT VALID par 20261217190000 (WORK-455).
-- VALIDATE CONSTRAINT ne prend qu'un verrou SHARE UPDATE EXCLUSIVE : lectures et écritures continuent.
-- Migration séparée pour que le verrou exclusif de la précédente soit déjà relâché pendant le balayage.
-- Retour arrière : sans objet (une contrainte validée n'a pas à être « dévalidée »).

alter table public.task_templates validate constraint task_templates_created_by_user_id_fkey;
alter table public.task_instances validate constraint task_instances_validated_by_user_id_fkey;
alter table public.task_evidence_photos validate constraint task_evidence_photos_uploaded_by_user_id_fkey;
alter table public.penalties_log validate constraint penalties_log_logged_by_parent_id_fkey;
alter table public.reward_redemptions validate constraint reward_redemptions_approved_by_parent_id_fkey;
alter table public.task_templates validate constraint task_templates_assigned_to_user_id_fkey;
alter table public.task_instances validate constraint task_instances_assigned_to_user_id_fkey;
