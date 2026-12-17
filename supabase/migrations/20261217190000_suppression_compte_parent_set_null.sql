-- Suppression d'un compte parent (WORK-455).
-- Type : expand, rétrocompatible avec le code N-1 (il insère toujours des UUID non nuls et ne suppose
-- pas NOT NULL en lecture). Retour arrière : remettre ON DELETE NO ACTION et supprimer
-- notifications_user_id_fkey (les colonnes peuvent rester nullables).
--
-- Cinq clés étrangères vers auth.users(id) étaient en NO ACTION : supprimer un parent référencé par un
-- modèle de tâche, une validation, une photo, une pénalité ou une approbation échouait. Elles passent en
-- SET NULL : le contenu familial reste, seule la référence à l'auteur disparaît.
-- Verrouillage : DROP NOT NULL est une opération de métadonnées. Les clés étrangères sont recréées en
-- NOT VALID : aucun balayage des tables d'historique (task_instances, penalties_log…) pendant que le verrou
-- exclusif est tenu ; l'intégrité était déjà garantie par les anciennes clés. La validation se fait dans la
-- migration suivante (20261217190100), dans une transaction distincte, sans bloquer les écritures.
-- lock_timeout : si un verrou n'est pas obtenu en 5 s, la migration échoue proprement (rien n'est appliqué)
-- au lieu de bloquer les requêtes de l'application en file derrière elle.
--
-- Assignations : assigned_to_user_id (task_templates, task_instances) passe aussi en SET NULL, pour qu'aucun
-- modèle ni aucune tâche du foyer ne disparaisse avec le compte (un parent peut être assigné via l'API).
-- Un modèle sans assigné est désactivé automatiquement (trigger ci-dessous) : plus aucune tâche n'est générée
-- pour lui, car generate_daily_task_instances ne retient que les modèles actifs dont l'assigné est du foyer.

set local lock_timeout = '5s';

alter table public.task_templates alter column created_by_user_id drop not null;
alter table public.task_templates alter column assigned_to_user_id drop not null;
alter table public.task_instances alter column assigned_to_user_id drop not null;
alter table public.task_evidence_photos alter column uploaded_by_user_id drop not null;
alter table public.penalties_log alter column logged_by_parent_id drop not null;

alter table public.task_templates drop constraint if exists task_templates_created_by_user_id_fkey;
alter table public.task_templates add constraint task_templates_created_by_user_id_fkey
  foreign key (created_by_user_id) references auth.users(id) on delete set null not valid;

alter table public.task_instances drop constraint if exists task_instances_validated_by_user_id_fkey;
alter table public.task_instances add constraint task_instances_validated_by_user_id_fkey
  foreign key (validated_by_user_id) references auth.users(id) on delete set null not valid;

alter table public.task_evidence_photos drop constraint if exists task_evidence_photos_uploaded_by_user_id_fkey;
alter table public.task_evidence_photos add constraint task_evidence_photos_uploaded_by_user_id_fkey
  foreign key (uploaded_by_user_id) references auth.users(id) on delete set null not valid;

alter table public.penalties_log drop constraint if exists penalties_log_logged_by_parent_id_fkey;
alter table public.penalties_log add constraint penalties_log_logged_by_parent_id_fkey
  foreign key (logged_by_parent_id) references auth.users(id) on delete set null not valid;

alter table public.reward_redemptions drop constraint if exists reward_redemptions_approved_by_parent_id_fkey;
alter table public.reward_redemptions add constraint reward_redemptions_approved_by_parent_id_fkey
  foreign key (approved_by_parent_id) references auth.users(id) on delete set null not valid;

-- notifications.user_id n'a plus de clé étrangère depuis la migration 20260308105413 : sans elle, la
-- suppression de l'utilisateur laisserait ses notifications. NOT VALID : les notifications orphelines
-- déjà en production restent tolérées, mais toute suppression future cascade bien.
alter table public.notifications drop constraint if exists notifications_user_id_fkey;
alter table public.notifications add constraint notifications_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade not valid;

alter table public.task_templates drop constraint if exists task_templates_assigned_to_user_id_fkey;
alter table public.task_templates add constraint task_templates_assigned_to_user_id_fkey
  foreign key (assigned_to_user_id) references auth.users(id) on delete set null not valid;

alter table public.task_instances drop constraint if exists task_instances_assigned_to_user_id_fkey;
alter table public.task_instances add constraint task_instances_assigned_to_user_id_fkey
  foreign key (assigned_to_user_id) references auth.users(id) on delete set null not valid;

-- Un modèle dont l'assigné disparaît est conservé mais désactivé (SECURITY INVOKER : il ne touche que la ligne).
create or replace function public.desactiver_modele_sans_assigne()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.assigned_to_user_id is null and old.assigned_to_user_id is not null then
    new.is_active := false;
  end if;
  return new;
end;
$$;

drop trigger if exists tr_desactiver_modele_sans_assigne on public.task_templates;
create trigger tr_desactiver_modele_sans_assigne
  before update of assigned_to_user_id on public.task_templates
  for each row execute function public.desactiver_modele_sans_assigne();
