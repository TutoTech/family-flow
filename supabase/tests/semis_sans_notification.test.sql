-- Semis des tâches d'exemple à l'arrivée d'un enfant : aucune notification individuelle, et les créations
-- suivantes d'un parent notifient toujours. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a) : parent PA (…a1), enfants C1 (…c1) et C2 (…c2) ; foyer B (…0b, code bbbb4700) : parent PB (…b1),
-- enfant D1 (…d1) ; foyer C (…0c) : parent PC (…e1), enfant E1 (…e2). Les enfants sont rattachés dans les critères,
-- qui se jouent dans l'ordre.
begin;
select plan(15);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa4700', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb4700', 'family'),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc4700', 'family');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('b1', 'parent'), ('e1', 'parent'), ('c1', 'child'), ('c2', 'child'), ('d1', 'child'),
  ('e2', 'child')) u(k, r);
-- Preuve PIN récente des parents de fixture pour la session « s-test », celle des claims JWT de ce fichier.
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
update public.profiles set family_id = 'c0000000-0000-4000-8000-00000000000c' where user_id = '00000000-0000-4000-8000-0000000000e1';

-- Premier enfant du foyer A, rattaché par le serveur.
set local role service_role;
select public.attach_child_to_family('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a');
reset role;
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint,
  'CA-01 : aucune notification pour l''enfant rattaché par le serveur');
select is((select count(*) from public.task_templates where family_id = 'a0000000-0000-4000-8000-00000000000a'
  and assigned_to_user_id = '00000000-0000-4000-8000-0000000000c1'), 20::bigint, 'CA-02 : les 20 modèles sont semés');
select ok((select count(*) > 0 from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c1'),
  'CA-03 : les tâches du jour sont générées');

-- Même transaction que le semis : un paramètre resté à « on » ferait disparaître cette notification.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Tâche manuelle', '18:00', '00000000-0000-4000-8000-0000000000a1');
reset role;
select results_eq(
  $$select type, body like '%Tâche manuelle%' from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1'$$,
  $$values ('task_assigned'::text, true)$$,
  'CA-04 : une tâche créée par un parent notifie toujours l''enfant, une seule fois');

-- Enfant qui rejoint avec le code d'un foyer sans modèle.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1"}', true);
select public.join_family_with_code('bbbb4700');
reset role;
select is((select count(*) from public.task_templates where family_id = 'b0000000-0000-4000-8000-00000000000b'), 20::bigint,
  'CA-05 : le foyer rejoint par code reçoit ses 20 modèles');
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000d1'), 0::bigint,
  'CA-05 : aucune notification pour l''enfant qui rejoint par code');

-- Deuxième enfant du foyer A.
set local role service_role;
select public.attach_child_to_family('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a');
reset role;
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c2'), 0::bigint,
  'CA-06 : aucune notification pour le deuxième enfant');
select is((select count(*) from public.task_templates where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c2'), 0::bigint,
  'CA-06 : pas de nouveau semis pour le deuxième enfant');

-- Isolation : D1 (foyer B) face à la notification de C1 (foyer A).
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1"}', true);
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint,
  'CA-07 : un enfant ne lit pas les notifications d''un autre foyer');
reset role;

-- Semis du foyer C interrompu sur son dernier modèle.
create function pg_temp.interrompre_semis() returns trigger language plpgsql as $f$
begin
  if new.title = 'Écrire dans son journal' then
    raise exception 'semis_interrompu';
  end if;
  return new;
end $f$;
create trigger tr_test_interrompre_semis before insert on public.task_templates
for each row execute function pg_temp.interrompre_semis();
set local role service_role;
select throws_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000e2', 'c0000000-0000-4000-8000-00000000000c')$$,
  'P0001', 'semis_interrompu', 'CA-08 : l''erreur du semis remonte');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000e2'), null::uuid,
  'CA-08 : l''enfant n''est pas rattaché');
select is((select count(*) from public.task_templates where family_id = 'c0000000-0000-4000-8000-00000000000c'), 0::bigint,
  'CA-08 : aucun modèle enregistré');
select isnt(current_setting('app.seeding', true), 'on', 'CA-08 : les notifications ne restent pas coupées');

-- Garde-fous structurels attendus en revue.
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp')
  from pg_proc where oid = 'public.handle_seed_example_tasks()'::regprocedure),
  'CA-09 : semis SECURITY DEFINER, search_path figé');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp')
  from pg_proc where oid = 'public.handle_task_created_notification()'::regprocedure),
  'CA-09 : notification SECURITY DEFINER, search_path figé');

select * from finish();
rollback;
