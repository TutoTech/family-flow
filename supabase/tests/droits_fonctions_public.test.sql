-- Droits d'exécution explicites sur les fonctions SECURITY DEFINER de public : maintenance réservée à service_role,
-- mode vacances réservé aux parents du foyer, génération quotidienne réservée aux membres du foyer et à service_role.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B.
begin;
select plan(41);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
-- handle_new_user crée le profil et le rôle ; handle_new_family crée family_settings.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent')) u(k, r);
-- Preuve PIN récente (< 5 min) des parents de fixture pour la session « s-test », celle que portent les claims JWT
-- de ce fichier : leurs écritures parentales restent autorisées (la preuve est testée dans pin_parental.test.sql).
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
-- Un modèle actif du foyer A, désactivé pendant les vacances (la création d'un enfant sème aussi des modèles d'exemple).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id, disabled_during_vacation) values
  ('70000000-0000-4000-8000-000000000081', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', '00000000-0000-4000-8000-0000000000a1', true);

-- Mode vacances d'un foyer et nombre de modèles actifs désactivables en vacances : empreinte de l'état observé hors RLS.
create function pg_temp.etat(_family uuid) returns text language sql as $f$
  select (select vacation_mode from public.family_settings where family_id = _family)::text
    || '/' || (select count(*) from public.task_templates where family_id = _family and is_active and disabled_during_vacation)
$f$;

-- CA-01 : privilèges EXECUTE des fonctions de maintenance, réservés à service_role.
select ok(not has_function_privilege('anon', 'public.update_all_streaks()', 'execute'), 'CA-01 : update_all_streaks non exécutable par anon');
select ok(not has_function_privilege('authenticated', 'public.update_all_streaks()', 'execute'), 'CA-01 : update_all_streaks non exécutable par authenticated');
select ok(has_function_privilege('service_role', 'public.update_all_streaks()', 'execute'), 'CA-01 : update_all_streaks exécutable par service_role');
select ok(not has_function_privilege('anon', 'public.auto_validate_pending_tasks()', 'execute'), 'CA-01 : auto_validate_pending_tasks non exécutable par anon');
select ok(not has_function_privilege('authenticated', 'public.auto_validate_pending_tasks()', 'execute'), 'CA-01 : auto_validate_pending_tasks non exécutable par authenticated');
select ok(has_function_privilege('service_role', 'public.auto_validate_pending_tasks()', 'execute'), 'CA-01 : auto_validate_pending_tasks exécutable par service_role');
select ok(not has_function_privilege('anon', 'public.calculate_child_streak(uuid)', 'execute'), 'CA-01 : calculate_child_streak non exécutable par anon');
select ok(not has_function_privilege('authenticated', 'public.calculate_child_streak(uuid)', 'execute'), 'CA-01 : calculate_child_streak non exécutable par authenticated');
select ok(has_function_privilege('service_role', 'public.calculate_child_streak(uuid)', 'execute'), 'CA-01 : calculate_child_streak exécutable par service_role');

-- CA-11 : EXECUTE retiré à anon sur les fonctions de vacances et de génération quotidienne.
select ok(not has_function_privilege('anon', 'public.activate_vacation_mode(uuid)', 'execute'), 'CA-11 : activate_vacation_mode non exécutable par anon');
select ok(not has_function_privilege('anon', 'public.deactivate_vacation_mode(uuid)', 'execute'), 'CA-11 : deactivate_vacation_mode non exécutable par anon');
select ok(not has_function_privilege('anon', 'public.generate_daily_task_instances(uuid)', 'execute'), 'CA-11 : generate_daily_task_instances non exécutable par anon');

create temp table etat_initial as
  select pg_temp.etat('a0000000-0000-4000-8000-00000000000a') as a, pg_temp.etat('b0000000-0000-4000-8000-00000000000b') as b;
grant select on etat_initial to anon, authenticated, service_role;
select is((select a from etat_initial), 'false/1', 'préparation : foyer A hors vacances, un modèle actif désactivable');

-- CA-12 : un enfant du foyer A ne bascule pas le mode vacances de son foyer.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'forbidden',
  'CA-12 : activate_vacation_mode refusé à un enfant du foyer');
select throws_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'forbidden',
  'CA-12 : deactivate_vacation_mode refusé à un enfant du foyer');
reset role;
select is(pg_temp.etat('a0000000-0000-4000-8000-00000000000a'), (select a from etat_initial), 'CA-12 : foyer A inchangé');

-- CA-13 : un parent du foyer B ne touche pas au foyer A.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'forbidden',
  'CA-13 : activate_vacation_mode refusé à un parent d''un autre foyer');
select throws_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'forbidden',
  'CA-13 : deactivate_vacation_mode refusé à un parent d''un autre foyer');
reset role;
select is(pg_temp.etat('a0000000-0000-4000-8000-00000000000a'), (select a from etat_initial), 'CA-13 : foyer A inchangé');

-- CA-14 : anon ne bascule pas le mode vacances.
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', null,
  'CA-14 : activate_vacation_mode refusé à anon');
select throws_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', null,
  'CA-14 : deactivate_vacation_mode refusé à anon');
reset role;
select is(pg_temp.etat('a0000000-0000-4000-8000-00000000000a'), (select a from etat_initial), 'CA-14 : foyer A inchangé');

-- CA-02 : cas nominal, le parent du foyer A active puis désactive le mode vacances de son foyer.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, 'CA-02 : le parent active le mode vacances');
reset role;
select is(pg_temp.etat('a0000000-0000-4000-8000-00000000000a'), 'true/0', 'CA-02 : vacances activées, modèle désactivé');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, 'CA-02 : le parent désactive le mode vacances');
reset role;
select is(pg_temp.etat('a0000000-0000-4000-8000-00000000000a'), (select a from etat_initial), 'CA-02 : vacances désactivées, modèle réactivé');
select is(pg_temp.etat('b0000000-0000-4000-8000-00000000000b'), (select b from etat_initial), 'CA-02 : foyer B intact');

-- CA-08 / CA-09 / CA-10 : refus des fonctions de maintenance pour un utilisateur connecté.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.update_all_streaks()$$, '42501', null, 'CA-08 : update_all_streaks refusé pour authenticated');
select throws_ok($$select public.auto_validate_pending_tasks()$$, '42501', null, 'CA-09 : auto_validate_pending_tasks refusé pour authenticated');
select throws_ok($$select public.calculate_child_streak('00000000-0000-4000-8000-0000000000c1')$$, '42501', null,
  'CA-10 : calculate_child_streak refusé pour authenticated');
reset role;

-- CA-17 / CA-18 / CA-19 : refus des fonctions de maintenance pour anon.
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.update_all_streaks()$$, '42501', null, 'CA-17 : update_all_streaks refusé pour anon');
select throws_ok($$select public.auto_validate_pending_tasks()$$, '42501', null, 'CA-18 : auto_validate_pending_tasks refusé pour anon');
select throws_ok($$select public.calculate_child_streak('00000000-0000-4000-8000-0000000000c1')$$, '42501', null,
  'CA-19 : calculate_child_streak refusé pour anon');
reset role;

-- CA-15 : un parent du foyer B ne génère pas les tâches du foyer A.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'forbidden',
  'CA-15 : génération refusée à un utilisateur d''un autre foyer');
reset role;
select is((select count(*) from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000081'), 0::bigint,
  'CA-15 : aucune instance créée pour le modèle du foyer A');

-- CA-16 : anon ne génère rien.
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, '42501', null,
  'CA-16 : génération refusée à anon');
reset role;
select is((select count(*) from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000081'), 0::bigint,
  'CA-16 : aucune instance créée pour le modèle du foyer A');

-- CA-03 : cas nominaux, parent de A, enfant de A et service_role. Le modèle est quotidien ; le premier appel crée
-- l'instance du jour, les suivants sont idempotents.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, 'CA-03 : le parent du foyer génère les instances');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, 'CA-03 : l''enfant du foyer génère les instances');
reset role;
set local role service_role;
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, 'CA-03 : service_role génère les instances');
reset role;
select is((select count(*) from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000081'), 1::bigint,
  'CA-03 : une seule instance du jour pour le modèle du foyer A');

select * from finish();
rollback;
