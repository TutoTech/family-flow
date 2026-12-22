-- WORK-459 : couleur de tâche choisie par l'enfant (public.update_child_task_color).
-- Un membre du foyer du modèle peut changer child_bg_color ; un autre foyer, un utilisateur sans foyer ou un visiteur
-- anonyme ne le peuvent pas ; seules les couleurs proposées par l'interface (src/utils/taskColors.ts) sont acceptées.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; a1 parent de A, c1 enfant de A ; b1 parent de B, d1 enfant de B ; e1 enfant sans foyer.
begin;
select plan(44);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child'), ('e1', 'child')) u(k, r);
-- Preuve PIN récente (< 5 min) des parents de fixture pour la session « s-test », celle que portent les claims JWT
-- de ce fichier : leurs écritures parentales restent autorisées (la preuve est testée dans pin_parental.test.sql).
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();

-- Modèles créés avant le rattachement des membres : les modèles d'exemple ne sont alors pas ajoutés au foyer.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo,
  created_by_user_id, bg_color) values
  ('70000000-0000-4000-8000-000000000081', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    'Modèle A', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1', 'bg-blue-100 dark:bg-blue-900/40'),
  ('70000000-0000-4000-8000-000000000082', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
    'Modèle B', '18:00', 10, false, '00000000-0000-4000-8000-0000000000b1', null);

update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Empreintes relues en postgres (après reset role).
create function pg_temp.couleur(_id uuid) returns text language sql as $f$
  select child_bg_color from public.task_templates where id = _id
$f$;
create function pg_temp.empreinte(_id uuid) returns text language sql as $f$
  select row(id, family_id, assigned_to_user_id, title, bg_color, child_bg_color, points_reward, due_time, requires_photo,
    updated_at)::text from public.task_templates where id = _id
$f$;
create function pg_temp.reste_modele(_id uuid) returns text language sql as $f$
  select row(family_id, assigned_to_user_id, title, bg_color, points_reward)::text from public.task_templates where id = _id
$f$;
create temp table etat_initial as select
  pg_temp.empreinte('70000000-0000-4000-8000-000000000082') as modele_b,
  pg_temp.reste_modele('70000000-0000-4000-8000-000000000081') as reste_a;

-- CA-01 : l'enfant c1 change la couleur d'une tâche de son foyer.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-red-100 dark:bg-red-900/40')$$,
  'CA-01 : l''enfant du foyer change la couleur de sa tâche sans erreur');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-red-100 dark:bg-red-900/40',
  'CA-01 : child_bg_color enregistrée');

-- CA-02 : le parent a1 (session gardée pendant l'incarnation de l'enfant) change la couleur.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-green-100 dark:bg-green-900/40')$$,
  'CA-02 : le parent du foyer change la couleur sans erreur');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-green-100 dark:bg-green-900/40',
  'CA-02 : child_bg_color enregistrée par le parent');

-- CA-03 : chaîne vide puis NULL rétablissent la couleur par défaut (NULL stocké).
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', '')$$,
  'CA-03 : chaîne vide acceptée');
reset role;
select ok(pg_temp.couleur('70000000-0000-4000-8000-000000000081') is null, 'CA-03 : chaîne vide → child_bg_color NULL');
update public.task_templates set child_bg_color = 'bg-pink-100 dark:bg-pink-900/40'
  where id = '70000000-0000-4000-8000-000000000081';
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', null)$$,
  'CA-03 : NULL accepté');
reset role;
select ok(pg_temp.couleur('70000000-0000-4000-8000-000000000081') is null, 'CA-03 : NULL → child_bg_color NULL');

-- CA-04 : chacune des 10 couleurs non vides de src/utils/taskColors.ts est acceptée et stockée telle quelle.
create temp table couleurs_interface (n int, valeur text);
insert into couleurs_interface values
  (1, 'bg-red-100 dark:bg-red-900/40'), (2, 'bg-orange-100 dark:bg-orange-900/40'),
  (3, 'bg-amber-100 dark:bg-amber-900/40'), (4, 'bg-green-100 dark:bg-green-900/40'),
  (5, 'bg-emerald-100 dark:bg-emerald-900/40'), (6, 'bg-blue-100 dark:bg-blue-900/40'),
  (7, 'bg-indigo-100 dark:bg-indigo-900/40'), (8, 'bg-purple-100 dark:bg-purple-900/40'),
  (9, 'bg-pink-100 dark:bg-pink-900/40'), (10, 'bg-slate-100 dark:bg-slate-800');
create function pg_temp.essai_couleur(_n int) returns setof text language plpgsql as $f$
declare _v text := (select valeur from couleurs_interface where n = _n);
begin
  set local role authenticated;
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
  return next lives_ok(format('select public.update_child_task_color(%L, %L)', '70000000-0000-4000-8000-000000000081', _v),
    format('CA-04 : couleur %s acceptée', _v));
  reset role;
  return next is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), _v, format('CA-04 : couleur %s stockée', _v));
end $f$;
select pg_temp.essai_couleur(n) from generate_series(1, 10) n;

-- Point de départ des refus : couleur enfant connue.
update public.task_templates set child_bg_color = 'bg-red-100 dark:bg-red-900/40'
  where id = '70000000-0000-4000-8000-000000000081';

-- CA-05 : l'enfant d1 du foyer B est refusé.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated","session_id":"s-test"}';
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-blue-100 dark:bg-blue-900/40')$$,
  '42501', 'forbidden', 'CA-05 : enfant d''un autre foyer refusé');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-red-100 dark:bg-red-900/40',
  'CA-05 : couleur inchangée après refus');

-- CA-06 : le parent b1 du foyer B est refusé.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}';
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-blue-100 dark:bg-blue-900/40')$$,
  '42501', 'forbidden', 'CA-06 : parent d''un autre foyer refusé');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-red-100 dark:bg-red-900/40',
  'CA-06 : couleur inchangée après refus');

-- CA-07 : couleurs hors liste refusées.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', '#ffffff')$$,
  '22023', 'invalid_color', 'CA-07 : valeur hexadécimale refusée');
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-red-100 dark:bg-red-900/40 hidden')$$,
  '22023', 'invalid_color', 'CA-07 : classe supplémentaire refusée');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-red-100 dark:bg-red-900/40',
  'CA-07 : couleur inchangée après refus');

-- CA-08 : modèle inexistant → même refus qu'un autre foyer.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000099', 'bg-red-100 dark:bg-red-900/40')$$,
  '42501', 'forbidden', 'CA-08 : modèle inexistant refusé comme un autre foyer');
reset role;

-- CA-09 : utilisateur sans foyer refusé.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000e1","role":"authenticated","session_id":"s-test"}';
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-blue-100 dark:bg-blue-900/40')$$,
  '42501', 'forbidden', 'CA-09 : utilisateur sans foyer refusé');
reset role;
select is(pg_temp.couleur('70000000-0000-4000-8000-000000000081'), 'bg-red-100 dark:bg-red-900/40',
  'CA-09 : couleur inchangée après refus');

-- CA-10 : pas d'exécution anonyme.
select ok(not has_function_privilege('anon', 'public.update_child_task_color(uuid, text)', 'execute'),
  'CA-10 : pas d''EXECUTE pour anon');
select ok(has_function_privilege('authenticated', 'public.update_child_task_color(uuid, text)', 'execute'),
  'CA-10 : EXECUTE pour authenticated');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000081', 'bg-blue-100 dark:bg-blue-900/40')$$,
  '42501', null, 'CA-10 : appel anonyme refusé');
reset role;

-- CA-11 : fonction durcie, seule child_bg_color est écrite, aucun modèle du foyer B touché.
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp')
  from pg_proc where oid = 'public.update_child_task_color(uuid, text)'::regprocedure),
  'CA-11 : SECURITY DEFINER avec search_path figé');
select is(pg_temp.reste_modele('70000000-0000-4000-8000-000000000081'), (select reste_a from etat_initial),
  'CA-11 : bg_color, titre, foyer, assignation et points du modèle A inchangés');
select is(pg_temp.empreinte('70000000-0000-4000-8000-000000000082'), (select modele_b from etat_initial),
  'CA-11 : modèle du foyer B jamais modifié');

select * from finish();
rollback;
