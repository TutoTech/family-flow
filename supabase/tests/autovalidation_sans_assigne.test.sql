-- Validation automatique après minuit : une tâche sans assigné (compte supprimé) du foyer A ne doit pas
-- empêcher la validation des tâches du foyer B. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a, plan payant) : parent PA (…a1, supprimé), enfant CA (…c1). Foyer B (…0b) : parent PB (…b1), enfant CB (…d1).
begin;
select plan(7);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Jour local du foyer (fuseau fixé explicitement, comme la validation automatique).
insert into public.family_settings (family_id, auto_validate_after_midnight, timezone) values
  ('a0000000-0000-4000-8000-00000000000a', true, 'Europe/Paris'), ('b0000000-0000-4000-8000-00000000000b', true, 'Europe/Paris')
on conflict (family_id) do update set auto_validate_after_midnight = true, timezone = 'Europe/Paris';

-- A : modèle et tâche de la veille assignés au parent PA ; A : tâche normale de l'enfant CA ; B : tâche de CB.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 'Modèle du parent', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle de CA', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle de CB', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000a1', (now() at time zone 'Europe/Paris')::date - 1, now() - interval '1 day', 'awaiting_validation'),
  ('a5000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date - 1, now() - interval '1 day', 'awaiting_validation'),
  ('b5000000-0000-4000-8000-0000000000b1', '70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Europe/Paris')::date - 1, now() - interval '1 day', 'awaiting_validation');

-- Suppression du parent : sa tâche reste, sans assigné.
delete from auth.users where id = '00000000-0000-4000-8000-0000000000a1';
select is((select count(*) from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a1' and assigned_to_user_id is null),
  1::bigint, 'la tâche du parent supprimé est conservée sans assigné');

select is(public.auto_validate_pending_tasks(), 2, 'la validation automatique réussit malgré la tâche sans assigné (2 tâches valides)');
select is((select status::text from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b1'), 'validated', 'la tâche du foyer B est validée');
select is((select status::text from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a2'), 'validated', 'la tâche de l''enfant du foyer A est validée');
select is((select status::text from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a1'), 'awaiting_validation', 'la tâche sans assigné est ignorée, pas validée');
select is((select count(*) from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a1' and validated_at is null), 1::bigint, 'la tâche sans assigné n''a pas de date de validation');
select is((select has_function_privilege('authenticated', 'public.auto_validate_pending_tasks()', 'execute')), false, 'les droits d''exécution restent réservés au service_role');

select * from finish();
rollback;
