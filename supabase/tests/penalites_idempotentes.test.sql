-- Pénalités de retard automatiques : idempotence par instance de tâche, déduction atomique en base,
-- accès réservé à service_role et cohérence du foyer.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
begin;
select plan(25);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', 10, '00000000-0000-4000-8000-0000000000a1');
-- WORK-458 : une seule instance par modèle et par jour. Chaque instance qui partage son jour avec une autre sur …71
-- reçoit son propre modèle, clone de …71 (id 71…<suffixe de l'instance>).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo, created_by_user_id)
select ('71000000-0000-4000-8000-0000000000' || k)::uuid, family_id, assigned_to_user_id, title, due_time, points_reward,
  requires_photo, created_by_user_id
from public.task_templates, unnest(array['a6', 'a7', 'a8', 'a9']) k where id = '70000000-0000-4000-8000-000000000071';
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', 10, '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a5', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date - 1, now() - interval '1 day'),
  ('a5000000-0000-4000-8000-0000000000a6', '71000000-0000-4000-8000-0000000000a6', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date - 1, now() - interval '1 day'),
  ('a5000000-0000-4000-8000-0000000000a7', '71000000-0000-4000-8000-0000000000a7', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date - 1, now() - interval '1 day'),
  -- Instance du foyer B (enfant d1) et instance supplémentaire du foyer A (enfant c1).
  ('b5000000-0000-4000-8000-0000000000b5', '70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', current_date - 1, now() - interval '1 day'),
  ('a5000000-0000-4000-8000-0000000000a9', '71000000-0000-4000-8000-0000000000a9', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date - 1, now() - interval '1 day'),
  -- Instance du foyer A assignée à l'enfant du foyer B : permet d'atteindre la garde du déclencheur (CA-08).
  ('a5000000-0000-4000-8000-0000000000a8', '71000000-0000-4000-8000-0000000000a8', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000d1', current_date - 1, now() - interval '1 day');
update public.child_stats set current_points = 100, wallet_balance = 10
  where child_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1');

-- Structure : colonne nullable et index unique partiel.
select col_is_null('public', 'penalties_log', 'task_instance_id', 'CA-02 : task_instance_id est nullable');
select ok((select indexdef like '%UNIQUE%task_instance_id%WHERE%task_instance_id IS NOT NULL%' from pg_indexes
  where schemaname = 'public' and indexname = 'idx_penalties_log_task_instance_id_unique'),
  'CA-02 : index unique partiel sur task_instance_id');

-- CA-04 : seul service_role peut exécuter la fonction.
select ok(not has_function_privilege('anon', 'public.enregistrer_penalite_retard(uuid, uuid, uuid, uuid, integer, numeric, text)', 'EXECUTE'),
  'CA-04 : anon ne peut pas exécuter enregistrer_penalite_retard');
select ok(not has_function_privilege('authenticated', 'public.enregistrer_penalite_retard(uuid, uuid, uuid, uuid, integer, numeric, text)', 'EXECUTE'),
  'CA-04 : authenticated ne peut pas exécuter enregistrer_penalite_retard');
select ok(has_function_privilege('service_role', 'public.enregistrer_penalite_retard(uuid, uuid, uuid, uuid, integer, numeric, text)', 'EXECUTE'),
  'CA-04 : service_role peut exécuter enregistrer_penalite_retard');

set local role anon;
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', null, 'CA-04 : appel refusé au rôle anon');
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', null, 'CA-04 : appel refusé au parent authentifié');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', null, 'CA-04 : appel refusé à l''enfant authentifié');
reset role;

-- CA-02 / CA-03 : deux appels pour la même instance, une seule pénalité et une seule déduction.
set local role service_role;
select is(public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A'),
  true, 'CA-02 : le premier appel crée la pénalité');
select is(public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A'),
  false, 'CA-02 : le second appel ne crée rien');
reset role;
select is((select count(*)::int from public.penalties_log where task_instance_id = 'a5000000-0000-4000-8000-0000000000a5'),
  1, 'CA-02 : une seule ligne pour l''instance');
select is((select row(current_points, wallet_balance)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000c1'),
  '(90,9.00)', 'CA-03 : points et tirelire déduits une seule fois');

-- Une autre instance du même enfant est pénalisée séparément.
set local role service_role;
select is(public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a6', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A'),
  true, 'CA-02 : une autre instance est pénalisée');
reset role;

-- CA-02 : les pénalités manuelles (task_instance_id NULL) ne sont jamais en conflit entre elles.
select lives_ok($$
  insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title) values
    ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 5, 0.5, 'Manuelle'),
    ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 5, 0.5, 'Manuelle')$$,
  'CA-02 : deux pénalités manuelles s''insèrent sans conflit');
-- WORK-461 : le déclencheur déduit aussi les pénalités manuelles (l'application ne réécrit plus child_stats) et les compte.
select is((select row(current_points, wallet_balance, daily_penalties)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000c1'),
  '(70,7.00,4)', 'WORK-461 : pénalités manuelles déduites par le déclencheur, daily_penalties incrémenté');

-- CA-09 : l'instance doit appartenir à l'enfant et au foyer passés (jamais de pénalité sur l'instance d'autrui).
set local role service_role;
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-0000000000d1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', 'task_instance_mismatch', 'CA-09 : instance d''un autre enfant refusée');
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a7', '00000000-0000-4000-8000-0000000000c1',
    'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1', 10, 1.00, 'Modèle A')$$,
  '42501', 'task_instance_mismatch', 'CA-09 : instance d''un autre foyer refusée');
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000ff', '00000000-0000-4000-8000-0000000000c1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', 'task_instance_mismatch', 'CA-09 : instance inexistante refusée');

-- CA-08 : un enfant d'un autre foyer est refusé par le déclencheur même avec service_role, sans écriture
-- ni déduction (instance cohérente avec l'enfant : seule la garde du foyer s'applique).
select throws_ok(
  $$select public.enregistrer_penalite_retard('a5000000-0000-4000-8000-0000000000a8', '00000000-0000-4000-8000-0000000000d1',
    'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000a1', 10, 1.00, 'Modèle A')$$,
  '42501', 'cross_family_penalty_forbidden', 'CA-08 : enfant d''un autre foyer refusé');
reset role;
select is((select row(current_points, wallet_balance)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000d1'),
  '(100,10.00)', 'CA-08 : aucune déduction chez l''enfant de l''autre foyer');

-- CA-11 : la colonne task_instance_id n'est renseignée que par la RPC. Une insertion directe par un parent
-- (PostgREST) est refusée par la politique, avant tout contrôle de clé étrangère, donc sans oracle sur les
-- instances des autres foyers.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok(
  $$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title, task_instance_id)
    values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
      0, 0, 'Directe', 'b5000000-0000-4000-8000-0000000000b5')$$,
  '42501', null, 'CA-11 : un parent ne peut pas viser l''instance d''un autre foyer');
select throws_ok(
  $$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title, task_instance_id)
    values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
      0, 0, 'Directe', 'a5000000-0000-4000-8000-0000000000a9')$$,
  '42501', null, 'CA-11 : un parent ne renseigne pas task_instance_id, même pour son propre foyer');
reset role;

-- Défense en profondeur : même avec service_role (qui contourne la politique), le déclencheur refuse une
-- instance qui n'est pas celle de l'enfant et du foyer de la ligne.
set local role service_role;
select throws_ok(
  $$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title, task_instance_id)
    values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
      10, 1, 'Directe', 'b5000000-0000-4000-8000-0000000000b5')$$,
  '42501', 'task_instance_mismatch', 'CA-11 : le déclencheur refuse une instance incohérente');

-- La pénalité de l'instance du foyer B reste applicable par la RPC, une seule fois.
select is(public.enregistrer_penalite_retard('b5000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000d1',
    'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1', 10, 1.00, 'Modèle B'),
  true, 'CA-11 : l''instance du foyer B n''a pas été verrouillée par une insertion du foyer A');
reset role;
select is((select row(current_points, wallet_balance)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000d1'),
  '(90,9.00)', 'CA-11 : l''enfant du foyer B est pénalisé une seule fois');

select * from finish();
rollback;
