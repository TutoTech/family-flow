-- Suppression d'un compte parent (WORK-455) : les références personnelles passent à NULL, les données
-- familiales restent, les données personnelles cascadent, et rien d'un autre foyer n'est touché.
-- Données fictives, annulées en fin de transaction.
-- Foyer A (…0a, plan payant : deux parents) : parents PA (…a1, supprimé) et PA2 (…a2), enfant CA (…c1). Foyer B (…0b) : parent PB (…b1), enfant CB (…d1).
begin;
select plan(38);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('a2', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- CA-01 : structure attendue (SET NULL = 'n', CASCADE = 'c', colonnes nullables).
select is((select confdeltype::text from pg_constraint where conrelid = 'public.task_templates'::regclass and conname = 'task_templates_created_by_user_id_fkey'), 'n', 'CA-01 : task_templates.created_by_user_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.task_instances'::regclass and conname = 'task_instances_validated_by_user_id_fkey'), 'n', 'CA-01 : task_instances.validated_by_user_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.task_evidence_photos'::regclass and conname = 'task_evidence_photos_uploaded_by_user_id_fkey'), 'n', 'CA-01 : task_evidence_photos.uploaded_by_user_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.penalties_log'::regclass and conname = 'penalties_log_logged_by_parent_id_fkey'), 'n', 'CA-01 : penalties_log.logged_by_parent_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.reward_redemptions'::regclass and conname = 'reward_redemptions_approved_by_parent_id_fkey'), 'n', 'CA-01 : reward_redemptions.approved_by_parent_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.notifications'::regclass and conname = 'notifications_user_id_fkey'), 'c', 'CA-01 : notifications.user_id en CASCADE');
select is((select count(*) from information_schema.columns where table_schema = 'public' and is_nullable = 'YES'
  and (table_name, column_name) in (('task_templates', 'created_by_user_id'), ('task_instances', 'validated_by_user_id'),
    ('task_evidence_photos', 'uploaded_by_user_id'), ('penalties_log', 'logged_by_parent_id'), ('reward_redemptions', 'approved_by_parent_id'))),
  5::bigint, 'CA-01 : les cinq colonnes sont nullables');

-- CA-01 : les cinq clés ont été validées par la migration 20261217190400 (aucune n'est restée NOT VALID).
select is((select count(*) from pg_constraint where convalidated and conname in (
  'task_templates_created_by_user_id_fkey', 'task_instances_validated_by_user_id_fkey',
  'task_evidence_photos_uploaded_by_user_id_fkey', 'penalties_log_logged_by_parent_id_fkey',
  'reward_redemptions_approved_by_parent_id_fkey', 'task_templates_assigned_to_user_id_fkey',
  'task_instances_assigned_to_user_id_fkey')), 7::bigint, 'CA-01 : les sept clés étrangères sont validées');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.task_templates'::regclass and conname = 'task_templates_assigned_to_user_id_fkey'), 'n', 'CA-01 : task_templates.assigned_to_user_id en SET NULL');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.task_instances'::regclass and conname = 'task_instances_assigned_to_user_id_fkey'), 'n', 'CA-01 : task_instances.assigned_to_user_id en SET NULL');

-- Données de A référençant PA (…a1) dans les cinq tables, plus ses données personnelles.
insert into public.house_rules (id, family_id, label, points_penalty) values
  ('e0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a', 'Règle A', 5);
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 10),
  ('f0000000-0000-4000-8000-0000000000f2', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10);
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a5', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date, now() + interval '1 day'),
  ('b5000000-0000-4000-8000-0000000000b5', '70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', current_date, now() + interval '1 day');
update public.task_instances set validated_by_user_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'a5000000-0000-4000-8000-0000000000a5';
update public.task_instances set validated_by_user_id = '00000000-0000-4000-8000-0000000000b1'
  where id = 'b5000000-0000-4000-8000-0000000000b5';
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key) values
  ('a6000000-0000-4000-8000-0000000000a6', 'a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000a1', 'a/photo.jpg');
insert into public.penalties_log (id, family_id, child_id, rule_id, logged_by_parent_id) values
  ('a7000000-0000-4000-8000-0000000000a7', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1');
insert into public.reward_redemptions (id, reward_id, child_id, approved_by_parent_id, status) values
  ('a8000000-0000-4000-8000-0000000000a8', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'approved'),
  ('b8000000-0000-4000-8000-0000000000b8', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1', 'approved');
insert into public.device_tokens (user_id, platform, push_token) values
  ('00000000-0000-4000-8000-0000000000a1', 'web', 'jeton-fictif-a1'),
  ('00000000-0000-4000-8000-0000000000b1', 'web', 'jeton-fictif-b1');
-- Les triggers ont pu créer des notifications : on part d'un état connu.
delete from public.notifications where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000b1');
insert into public.notifications (user_id, title, body) values
  ('00000000-0000-4000-8000-0000000000a1', 'Pour PA', 'fictif'),
  ('00000000-0000-4000-8000-0000000000b1', 'Pour PB', 'fictif');

-- CA-02 : suppression de PA, qui échouait avant la migration (violation de clé étrangère).
select lives_ok($$delete from auth.users where id = '00000000-0000-4000-8000-0000000000a1'$$,
  'CA-02 : la suppression d''un parent référencé réussit');
select is((select count(*) from auth.users where id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint, 'CA-02 : l''utilisateur auth est supprimé');
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint, 'CA-02 : profil supprimé en cascade');
select is((select count(*) from public.user_roles where user_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint, 'CA-02 : rôle supprimé en cascade');
select is((select count(*) from public.device_tokens where user_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint, 'CA-02 : jetons push supprimés en cascade');
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000a1'), 0::bigint, 'CA-02 : notifications supprimées en cascade');
select is((select created_by_user_id from public.task_templates where id = '70000000-0000-4000-8000-000000000071'), null::uuid, 'CA-02 : modèle de tâche conservé, auteur à NULL');
select is((select validated_by_user_id from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a5'), null::uuid, 'CA-02 : tâche conservée, validateur à NULL');
select is((select uploaded_by_user_id from public.task_evidence_photos where id = 'a6000000-0000-4000-8000-0000000000a6'), null::uuid, 'CA-02 : photo conservée, auteur à NULL');
select is((select logged_by_parent_id from public.penalties_log where id = 'a7000000-0000-4000-8000-0000000000a7'), null::uuid, 'CA-02 : pénalité conservée, parent à NULL');
select is((select approved_by_parent_id from public.reward_redemptions where id = 'a8000000-0000-4000-8000-0000000000a8'), null::uuid, 'CA-02 : approbation conservée, parent à NULL');
select is((select status::text from public.reward_redemptions where id = 'a8000000-0000-4000-8000-0000000000a8'), 'approved', 'CA-02 : le statut de l''approbation est inchangé');
select is((select count(*) from public.profiles where user_id in
  ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1')), 2::bigint, 'CA-02 : les autres membres du foyer A restent');
-- Isolation : le foyer B est intact.
select is((select created_by_user_id from public.task_templates where id = '70000000-0000-4000-8000-000000000072'), '00000000-0000-4000-8000-0000000000b1'::uuid, 'CA-02 : foyer B, modèle intact');
select is((select validated_by_user_id from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b5'), '00000000-0000-4000-8000-0000000000b1'::uuid, 'CA-02 : foyer B, validation intacte');
select is((select approved_by_parent_id from public.reward_redemptions where id = 'b8000000-0000-4000-8000-0000000000b8'), '00000000-0000-4000-8000-0000000000b1'::uuid, 'CA-02 : foyer B, approbation intacte');
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000b1' and title = 'Pour PB'), 1::bigint, 'CA-02 : foyer B, notification intacte');
select is((select count(*) from public.device_tokens where user_id = '00000000-0000-4000-8000-0000000000b1'), 1::bigint, 'CA-02 : foyer B, jeton intact');

-- Tâche assignée à un parent (possible seulement par l'API : l'interface n'assigne qu'à des enfants).
-- Les assignations passent à NULL : modèle et tâche sont conservés, le modèle est désactivé.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000073', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a2', 'Modèle assigné au parent', '18:00', '00000000-0000-4000-8000-0000000000a2');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a9', '70000000-0000-4000-8000-000000000073', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000a2', current_date, now() + interval '1 day');

-- CA-07 : base existante contenant une notification orpheline. On retire la contrainte (schéma N-1), on
-- insère l'orpheline, puis on rejoue exactement l'instruction de la migration.
alter table public.notifications drop constraint notifications_user_id_fkey;
insert into public.notifications (id, user_id, title, body) values
  ('0f000000-0000-4000-8000-0000000000f0', '00000000-0000-4000-8000-0000000000ee', 'Orpheline', 'fictif'),
  ('0f000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000a2', 'Pour PA2', 'fictif');
select lives_ok($$alter table public.notifications drop constraint if exists notifications_user_id_fkey;
  alter table public.notifications add constraint notifications_user_id_fkey
    foreign key (user_id) references auth.users(id) on delete cascade not valid$$,
  'CA-07 : la migration s''applique malgré une notification orpheline');
select is((select count(*) from public.notifications where id = '0f000000-0000-4000-8000-0000000000f0'), 1::bigint, 'CA-07 : la ligne orpheline historique est tolérée');
select throws_ok($$insert into public.notifications (user_id, title, body) values ('00000000-0000-4000-8000-0000000000ee', 'Nouvelle orpheline', 'fictif')$$,
  '23503', null, 'CA-07 : une nouvelle notification orpheline est refusée');
delete from auth.users where id = '00000000-0000-4000-8000-0000000000a2';
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000a2'), 0::bigint, 'CA-07 : la suppression de l''utilisateur actif cascade ses notifications');
select is((select count(*) from public.notifications where id = '0f000000-0000-4000-8000-0000000000f0'), 1::bigint, 'CA-07 : l''orpheline historique est toujours là');
select is((select count(*) from public.task_templates where id = '70000000-0000-4000-8000-000000000073' and assigned_to_user_id is null), 1::bigint, 'CA-02 : modèle assigné au parent conservé, assigné à NULL');
select is((select is_active from public.task_templates where id = '70000000-0000-4000-8000-000000000073'), false, 'CA-02 : ce modèle est désactivé');
select is((select count(*) from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a9' and assigned_to_user_id is null), 1::bigint, 'CA-02 : tâche assignée au parent conservée, assigné à NULL');
select is((select is_active from public.task_templates where id = '70000000-0000-4000-8000-000000000071'), true, 'CA-02 : le modèle de l''enfant reste actif');
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000b1' and title = 'Pour PB'), 1::bigint, 'CA-07 : la notification du foyer B est intacte');

select * from finish();
rollback;
