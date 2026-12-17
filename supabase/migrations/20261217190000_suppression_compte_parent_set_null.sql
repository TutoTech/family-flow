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
-- Les colonnes assigned_to_user_id (task_templates, task_instances) restent en ON DELETE CASCADE : une tâche
-- assignée à un compte supprimé est personnelle à ce compte, comme pour un enfant supprimé. L'application
-- n'assigne qu'à des enfants du foyer.

set local lock_timeout = '5s';

alter table public.task_templates alter column created_by_user_id drop not null;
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
