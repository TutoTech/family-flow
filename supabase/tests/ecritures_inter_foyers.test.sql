-- Cohérence du foyer sur les écritures visant un enfant : l'enfant ciblé et les objets référencés
-- (règle, modèle de tâche, récompense) doivent appartenir au foyer de l'appelant.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
begin;
select plan(89);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
-- handle_new_user crée le profil et le rôle ; le rôle enfant crée la ligne child_stats.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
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
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Règles (…e1 / …e2), récompenses (…f1 / …f2), modèles de tâche (…71 / …72) de A et de B.
insert into public.house_rules (id, family_id, label, points_penalty) values
  ('e0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a', 'Règle A', 30),
  ('e0000000-0000-4000-8000-0000000000e2', 'b0000000-0000-4000-8000-00000000000b', 'Règle B', 30);
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 80),
  ('f0000000-0000-4000-8000-0000000000f2', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 80);
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', 10, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', 10, '00000000-0000-4000-8000-0000000000b1');
-- WORK-458 : une seule instance par modèle et par jour. Chaque instance qui partage son jour avec une autre sur …71
-- reçoit son propre modèle, clone de …71 (id 71…<suffixe de l'instance>).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo, created_by_user_id)
select ('71000000-0000-4000-8000-0000000000' || k)::uuid, family_id, assigned_to_user_id, title, due_time, points_reward,
  requires_photo, created_by_user_id
from public.task_templates, unnest(array['a6', 'a7']) k where id = '70000000-0000-4000-8000-000000000071';
-- Instance existante du foyer A (…a5), cible des mises à jour inter-foyers.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a5', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day');
update public.child_stats set current_points = 100, wallet_balance = 0, total_points_earned = 0
  where child_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1');

-- Exécute une écriture ou une lecture en tant qu'appelant courant : renvoie le nombre de lignes touchées ou
-- -1 si l'accès est refusé (42501). Un UPDATE filtré par RLS touche 0 ligne sans erreur, ce que l'on veut mesurer.
create function pg_temp.try_exec(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
exception when insufficient_privilege then
  return -1;
end $f$;
-- Empreinte de l'état de l'enfant B : points, tirelire, notifications.
create function pg_temp.etat_b() returns text language sql as $f$
  select (select row(current_points, wallet_balance, total_points_earned, daily_penalties)::text
            from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000d1')
    || '/' || (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000d1')
$f$;
create temp table etat_initial as select pg_temp.etat_b() as b,
  (select count(*) from public.task_instances) as taches,
  (select row(current_points, wallet_balance, total_points_earned)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000c1') as a;

-- Garde-fous structurels des quatre déclencheurs.
select ok((select bool_and(prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp'))
  from pg_proc where oid in ('public.handle_manual_adjustment()'::regprocedure, 'public.handle_penalty_logged()'::regprocedure,
    'public.handle_redemption_approved()'::regprocedure, 'public.handle_task_validated()'::regprocedure)),
  'CA-06 : déclencheurs SECURITY DEFINER avec search_path figé');
select isnt((select pg_get_expr(polwithcheck, polrelid) from pg_policy
  where polrelid = 'public.task_instances'::regclass and polname = 'Assigned or parent can update task instances'),
  null, 'CA-18 : la politique UPDATE de task_instances a un WITH CHECK');
select isnt((select pg_get_expr(polwithcheck, polrelid) from pg_policy
  where polrelid = 'public.reward_redemptions'::regclass and polname = 'Parents can update redemptions'),
  null, 'CA-15 : la politique UPDATE de reward_redemptions a un WITH CHECK');

-- Parent A : écritures visant un enfant ou un objet d'un autre foyer.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 500, 'test')$$,
  '42501', null, 'CA-01 : ajustement vers l''enfant d''un autre foyer refusé');
select throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
  values ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 500, 'test')$$,
  '42501', null, 'CA-01 : ajustement déclaré dans le foyer B refusé');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-02 : pénalité (règle A) vers l''enfant d''un autre foyer refusée');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-03 : pénalité référençant une règle d''un autre foyer refusée');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', null, '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-11 : pénalité personnalisée (sans règle) vers l''enfant d''un autre foyer refusée');
select throws_ok($$insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
  values ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Europe/Paris')::date, now())$$,
  '42501', null, 'CA-04 : tâche assignée à l''enfant d''un autre foyer refusée');
select throws_ok($$insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
  values ('70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date, now())$$,
  '42501', null, 'CA-12 : tâche issue d''un modèle d''un autre foyer refusée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1')$$,
  '42501', null, 'CA-05 : demande de récompense pour l''enfant d''un autre foyer refusée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id)
  values ('f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'CA-05 : demande d''une récompense d''un autre foyer refusée');
-- Mises à jour de task_instances.
select throws_ok($$update public.task_instances set assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-13 : réaffectation vers l''enfant d''un autre foyer refusée');
select throws_ok($$update public.task_instances set family_id = 'b0000000-0000-4000-8000-00000000000b'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-18 : changement de family_id refusé');
select throws_ok($$update public.task_instances set task_template_id = '70000000-0000-4000-8000-000000000072'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-19 : changement vers un modèle d''un autre foyer refusé');
-- Mises à jour de reward_redemptions : lignes créées en amont (propriétaire) pour viser un autre foyer.
reset role;
insert into public.reward_redemptions (id, reward_id, child_id) values
  ('c1000000-0000-4000-8000-0000000000c1', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1'),
  ('c2000000-0000-4000-8000-0000000000c2', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000d1'),
  ('c3000000-0000-4000-8000-0000000000c3', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.reward_redemptions set status = 'approved' where id = 'c2000000-0000-4000-8000-0000000000c2'$$),
  0, 'CA-15 : approbation d''une demande du foyer B sans effet');
select is(pg_temp.try_exec($$update public.reward_redemptions set status = 'approved' where id = 'c3000000-0000-4000-8000-0000000000c3'$$),
  0, 'CA-15 : approbation d''une demande visant l''enfant B (récompense A) sans effet');
select throws_ok($$update public.reward_redemptions set child_id = '00000000-0000-4000-8000-0000000000d1'
  where id = 'c1000000-0000-4000-8000-0000000000c1'$$, '42501', null, 'CA-15 : réaffectation d''une demande vers l''enfant B refusée');
select throws_ok($$update public.reward_redemptions set reward_id = 'f0000000-0000-4000-8000-0000000000f2'
  where id = 'c1000000-0000-4000-8000-0000000000c1'$$, '42501', null, 'CA-15 : réaffectation vers une récompense du foyer B refusée');
reset role;
select is(pg_temp.etat_b(), (select b from etat_initial), 'CA-01/02/05/11/15 : points, tirelire et notifications de l''enfant B inchangés');
select is((select count(*) from public.manual_adjustments where family_id in ('a0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000b')), 0::bigint, 'CA-01 : aucun ajustement créé');
select is((select count(*) from public.penalties_log where family_id in ('a0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000b')), 0::bigint, 'CA-02/03/11 : aucune pénalité créée');
select is((select count(*) from public.task_instances), (select taches from etat_initial), 'CA-04/12 : aucune tâche créée');
select is((select row(assigned_to_user_id, family_id, task_template_id)::text from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a5'),
  row('00000000-0000-4000-8000-0000000000c1'::uuid, 'a0000000-0000-4000-8000-00000000000a'::uuid, '70000000-0000-4000-8000-000000000071'::uuid)::text,
  'CA-13/18/19 : instance du foyer A inchangée');
select is((select count(*) from public.reward_redemptions where reward_id in ('f0000000-0000-4000-8000-0000000000f1', 'f0000000-0000-4000-8000-0000000000f2') and status = 'approved'), 0::bigint, 'CA-15 : aucune demande approuvée');
select is((select row(child_id, reward_id)::text from public.reward_redemptions where id = 'c1000000-0000-4000-8000-0000000000c1'),
  row('00000000-0000-4000-8000-0000000000c1'::uuid, 'f0000000-0000-4000-8000-0000000000f1'::uuid)::text, 'CA-15 : demande du foyer A inchangée');

-- Enfant A : demande de récompense hors foyer et réaffectations de sa tâche vers un autre foyer.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id)
  values ('f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'CA-14 : demande d''une récompense d''un autre foyer par un enfant refusée');
select throws_ok($$update public.task_instances set family_id = 'b0000000-0000-4000-8000-00000000000b'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-20 : l''enfant A ne change pas family_id');
select throws_ok($$update public.task_instances set assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-20 : l''enfant A ne réaffecte pas sa tâche à l''enfant B');
select throws_ok($$update public.task_instances set task_template_id = '70000000-0000-4000-8000-000000000072'
  where id = 'a5000000-0000-4000-8000-0000000000a5'$$, '42501', null, 'CA-20 : l''enfant A ne change pas de modèle vers le foyer B');
reset role;
select is((select row(assigned_to_user_id, family_id, task_template_id)::text from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a5'),
  row('00000000-0000-4000-8000-0000000000c1'::uuid, 'a0000000-0000-4000-8000-00000000000a'::uuid, '70000000-0000-4000-8000-000000000071'::uuid)::text,
  'CA-20 : instance de l''enfant A inchangée');
select is((select count(*) from public.reward_redemptions where reward_id in ('f0000000-0000-4000-8000-0000000000f1', 'f0000000-0000-4000-8000-0000000000f2')), 3::bigint, 'CA-14 : aucune demande créée par l''enfant A');

-- Ligne source incohérente (instance du foyer A assignée à l'enfant B) créée par le propriétaire : l'enfant B ne peut pas la déplacer.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a6000000-0000-4000-8000-0000000000a6', '71000000-0000-4000-8000-0000000000a6', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.task_instances set family_id = 'b0000000-0000-4000-8000-00000000000b',
  task_template_id = '70000000-0000-4000-8000-000000000072' where id = 'a6000000-0000-4000-8000-0000000000a6'$$),
  0, 'CA-17 : l''enfant B ne déplace pas une instance du foyer A (0 ligne)');
reset role;
select is((select family_id from public.task_instances where id = 'a6000000-0000-4000-8000-0000000000a6'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-17 : l''instance reste rattachée au foyer A');
delete from public.task_instances where id = 'a6000000-0000-4000-8000-0000000000a6';

-- Défense en profondeur : contournement de la RLS (service_role), les déclencheurs refusent eux-mêmes.
reset role;
insert into public.reward_redemptions (id, reward_id, child_id) values
  ('c5000000-0000-4000-8000-0000000000c5', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1');
set local role service_role;
select throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 500, 'test')$$,
  '42501', 'cross_family_adjustment_forbidden', 'CA-06 : ajustement inter-foyers refusé par le déclencheur');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', 'cross_family_penalty_forbidden', 'CA-06 : pénalité inter-foyers refusée par le déclencheur');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', 'cross_family_rule_forbidden', 'CA-06 : règle d''un autre foyer refusée par le déclencheur');
select throws_ok($$update public.reward_redemptions set status = 'approved' where id = 'c3000000-0000-4000-8000-0000000000c3'$$,
  '42501', 'cross_family_redemption_forbidden', 'CA-06 : approbation (récompense A, enfant B) refusée par le déclencheur');
select throws_ok($$update public.reward_redemptions set status = 'approved' where id = 'c5000000-0000-4000-8000-0000000000c5'$$,
  '42501', 'cross_family_redemption_forbidden', 'CA-06 : approbation (récompense B, enfant A) refusée par le déclencheur');
reset role;
-- Instances incohérentes créées par le propriétaire pour tester la validation sous service_role.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a7000000-0000-4000-8000-0000000000a7', '71000000-0000-4000-8000-0000000000a7', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day'),
  ('a8000000-0000-4000-8000-0000000000a8', '70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day');
set local role service_role;
select throws_ok($$update public.task_instances set status = 'validated' where id = 'a7000000-0000-4000-8000-0000000000a7'$$,
  '42501', 'cross_family_task_forbidden', 'CA-16 : validation d''une tâche assignée hors foyer refusée');
select throws_ok($$update public.task_instances set status = 'validated' where id = 'a8000000-0000-4000-8000-0000000000a8'$$,
  '42501', 'cross_family_task_template_forbidden', 'CA-16 : validation d''une tâche issue d''un modèle hors foyer refusée');
reset role;
select is(pg_temp.etat_b(), (select b from etat_initial), 'CA-06/16 : état de l''enfant B inchangé après les contournements');
select is((select row(current_points, wallet_balance, total_points_earned)::text from public.child_stats
  where child_id = '00000000-0000-4000-8000-0000000000c1'), (select a from etat_initial), 'CA-06/16 : état de l''enfant A inchangé');
delete from public.task_instances where id in ('a7000000-0000-4000-8000-0000000000a7', 'a8000000-0000-4000-8000-0000000000a8');
delete from public.reward_redemptions where id in ('c2000000-0000-4000-8000-0000000000c2', 'c3000000-0000-4000-8000-0000000000c3', 'c5000000-0000-4000-8000-0000000000c5');

-- Non-régression : parcours nominaux intra-foyer (parent A puis enfant A).
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select lives_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 50, 'test')$$,
  'CA-07 : ajustement dans le foyer A');
select lives_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1')$$,
  'CA-07 : pénalité avec règle du foyer A');
select lives_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', null, '00000000-0000-4000-8000-0000000000a1', 'Perso')$$,
  'CA-07 : pénalité personnalisée sans règle');
select lives_ok($$insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
  values ('a9000000-0000-4000-8000-0000000000a9', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date + 1, now() + interval '2 days')$$, 'CA-07 : tâche du foyer A pour l''enfant A');
select lives_ok($$insert into public.reward_redemptions (id, reward_id, child_id)
  values ('c4000000-0000-4000-8000-0000000000c4', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1')$$,
  'CA-07 : demande par le parent pour l''enfant A');
select lives_ok($$update public.reward_redemptions set status = 'approved' where id = 'c4000000-0000-4000-8000-0000000000c4'$$,
  'CA-07 : approbation d''une demande du foyer A');
select lives_ok($$update public.task_instances set status = 'validated' where id = 'a9000000-0000-4000-8000-0000000000a9'$$,
  'CA-07 : validation d''une tâche du foyer A');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select lives_ok($$insert into public.reward_redemptions (reward_id, child_id)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1')$$, 'CA-07 : demande de l''enfant A pour son foyer');
select lives_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-0000000000a5'$$,
  'CA-07 : l''enfant A met à jour sa tâche');
reset role;
-- 100 + 50 (ajustement) − 30 (règle) − 0 (personnalisée sans montant) + 10 (tâche) − 80 (récompense) = 50.
select is((select current_points from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 50,
  'CA-07 : points de l''enfant A mis à jour correctement');
select is(pg_temp.etat_b(), (select b from etat_initial), 'CA-07 : l''enfant B reste intact');

-- Lectures : des lignes incohérentes déjà présentes (créées ici par le propriétaire, déclencheurs de contrôle
-- désactivés le temps de l'insertion) ne sont lisibles par aucun parent ni enfant, tandis que les lignes cohérentes le restent.
alter table public.manual_adjustments disable trigger on_manual_adjustment;
alter table public.penalties_log disable trigger on_penalty_logged;
insert into public.manual_adjustments (id, family_id, child_id, parent_id, type, points_amount, reason) values
  ('d1000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 1, 'lisible'),
  ('d1000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 1, 'incohérente');
insert into public.penalties_log (id, family_id, child_id, rule_id, logged_by_parent_id) values
  ('d2000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1'),
  ('d2000000-0000-4000-8000-000000000002', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1'),
  ('d2000000-0000-4000-8000-000000000003', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000a1'),
  ('d2000000-0000-4000-8000-000000000004', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', null, '00000000-0000-4000-8000-0000000000a1'),
  ('d2000000-0000-4000-8000-000000000005', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', null, '00000000-0000-4000-8000-0000000000a1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a7000000-0000-4000-8000-0000000000a7', '71000000-0000-4000-8000-0000000000a7', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day'),
  ('a8000000-0000-4000-8000-0000000000a8', '70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date, now() + interval '1 day');
insert into public.reward_redemptions (id, reward_id, child_id) values
  ('c3000000-0000-4000-8000-0000000000c3', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1'),
  ('c5000000-0000-4000-8000-0000000000c5', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1');
-- Lignes cohérentes (liste) et incohérentes (liste) de chaque table.
create function pg_temp.lues(_table text, _ids text[]) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute format('select count(*) from public.%I where id = any($1::uuid[])', _table) into _n using _ids;
  return _n;
end $f$;
create temp table lignes (tbl text, ok text[], ko text[]);
insert into lignes values
  ('manual_adjustments', array['d1000000-0000-4000-8000-000000000001'], array['d1000000-0000-4000-8000-000000000002']),
  ('penalties_log', array['d2000000-0000-4000-8000-000000000001', 'd2000000-0000-4000-8000-000000000005'],
    array['d2000000-0000-4000-8000-000000000002', 'd2000000-0000-4000-8000-000000000003', 'd2000000-0000-4000-8000-000000000004']),
  ('task_instances', array['a5000000-0000-4000-8000-0000000000a5'], array['a7000000-0000-4000-8000-0000000000a7', 'a8000000-0000-4000-8000-0000000000a8']),
  ('reward_redemptions', array['c1000000-0000-4000-8000-0000000000c1'], array['c3000000-0000-4000-8000-0000000000c3', 'c5000000-0000-4000-8000-0000000000c5']);
grant select on lignes to public;
create function pg_temp.lues_ok() returns text language sql as $f$
  select string_agg(pg_temp.lues(tbl, ok)::text, ',' order by tbl) from lignes $f$;
create function pg_temp.lues_ko() returns text language sql as $f$
  select string_agg(pg_temp.lues(tbl, ko)::text, ',' order by tbl) from lignes $f$;
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select is(pg_temp.lues_ko(), '0,0,0,0', 'CA-21 : le parent A ne lit aucune ligne incohérente');
select is(pg_temp.lues_ok(), '1,2,1,1', 'CA-21 : le parent A lit encore les lignes cohérentes de son foyer');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select is(pg_temp.lues_ko(), '0,0,0,0', 'CA-21 : le enfant A ne lit aucune ligne incohérente');
select is(pg_temp.lues_ok(), '1,2,1,1', 'CA-21 : le enfant A lit encore les lignes cohérentes de son foyer');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","session_id":"s-test"}', true);
select is(pg_temp.lues_ko(), '0,0,0,0', 'CA-21 : le parent B ne lit aucune ligne incohérente');
select is(pg_temp.lues_ok(), '0,0,0,0', 'CA-21 : le parent B ne lit aucune ligne du foyer A');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","session_id":"s-test"}', true);
select is(pg_temp.lues_ko(), '0,0,0,0', 'CA-21 : le enfant B ne lit aucune ligne incohérente');
select is(pg_temp.lues_ok(), '0,0,0,0', 'CA-21 : le enfant B ne lit aucune ligne du foyer A');
reset role;
alter table public.manual_adjustments enable trigger on_manual_adjustment;
alter table public.penalties_log enable trigger on_penalty_logged;
delete from public.reward_redemptions where id in ('c3000000-0000-4000-8000-0000000000c3', 'c5000000-0000-4000-8000-0000000000c5');
delete from public.task_instances where id in ('a7000000-0000-4000-8000-0000000000a7', 'a8000000-0000-4000-8000-0000000000a8');

-- Modèles de tâche et badges : même règle de cohérence du foyer (CA-22 à CA-25).
create temp table etat_modeles as select pg_temp.etat_b() as b,
  (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1') as notifs_a;
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'Modèle hors foyer', '18:00', '00000000-0000-4000-8000-0000000000a1')$$, '42501', null, 'CA-22 : modèle assigné à l''enfant d''un autre foyer refusé');
select throws_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Auteur usurpé', '18:00', '00000000-0000-4000-8000-0000000000b1')$$, '42501', null, 'CA-22 : auteur du modèle différent de l''appelant refusé');
select throws_ok($$update public.task_templates set assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1' where id = '70000000-0000-4000-8000-000000000071'$$,
  '42501', null, 'CA-22 : réaffectation d''un modèle vers l''enfant d''un autre foyer refusée');
select throws_ok($$update public.task_templates set family_id = 'b0000000-0000-4000-8000-00000000000b' where id = '70000000-0000-4000-8000-000000000071'$$,
  '42501', null, 'CA-22 : changement de foyer d''un modèle refusé');
select lives_ok($$insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('70000000-0000-4000-8000-000000000073', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A2', '18:00', '00000000-0000-4000-8000-0000000000a1')$$, 'CA-24 : modèle du foyer A pour l''enfant A créé');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000d1', 'cle_test_hors_foyer')$$,
  '42501', null, 'CA-23 : badge pour l''enfant d''un autre foyer refusé');
select lives_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_foyer')$$,
  'CA-23 : badge pour l''enfant de son foyer toujours accepté');
reset role;
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1'), (select notifs_a + 1 from etat_modeles),
  'CA-24 : le modèle du foyer A notifie l''enfant A');
select is(pg_temp.etat_b(), (select b from etat_modeles), 'CA-22 : aucune notification ni changement pour l''enfant B');
select is((select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000d1'), 0::bigint, 'CA-23 : badges de l''enfant B inchangés');
-- Modèle incohérent préexistant (créé par le propriétaire) : pas de notification, pas d'instance pour l'enfant B.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000074', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', 'Modèle incohérent', '18:00', '00000000-0000-4000-8000-0000000000a1');
select is(pg_temp.etat_b(), (select b from etat_modeles), 'CA-25 : le déclencheur ne notifie pas l''enfant d''un autre foyer');
set local role service_role;
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$, 'CA-25 : la génération quotidienne ne lève pas d''erreur');
reset role;
select is((select count(*) from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000074'), 0::bigint,
  'CA-25 : aucune instance générée pour l''enfant d''un autre foyer');
select is((select count(*) from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000073'), 1::bigint,
  'CA-24 : le modèle du foyer A génère toujours son instance');
select is(pg_temp.etat_b(), (select b from etat_modeles), 'CA-25 : état de l''enfant B inchangé après la génération');

-- Utilisateur anonyme : aucune écriture ni lecture sur les quatre tables.
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 5, 'anon')$$,
  '42501', null, 'CA-08 : insertion anonyme refusée sur manual_adjustments');
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-08 : insertion anonyme refusée sur penalties_log');
select throws_ok($$insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
  values ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date, now())$$,
  '42501', null, 'CA-08 : insertion anonyme refusée sur task_instances');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'CA-08 : insertion anonyme refusée sur reward_redemptions');
select cmp_ok(pg_temp.try_exec($$update public.task_instances set status = 'validated'$$), '<=', 0, 'CA-08 : update anonyme sans effet sur task_instances');
select cmp_ok(pg_temp.try_exec($$update public.reward_redemptions set status = 'approved'$$), '<=', 0, 'CA-08 : update anonyme sans effet sur reward_redemptions');
select cmp_ok(pg_temp.try_exec($$select * from public.manual_adjustments$$), '<=', 0, 'CA-08 : aucune lecture anonyme de manual_adjustments');
select cmp_ok(pg_temp.try_exec($$select * from public.penalties_log$$), '<=', 0, 'CA-08 : aucune lecture anonyme de penalties_log');
select cmp_ok(pg_temp.try_exec($$select * from public.task_instances$$), '<=', 0, 'CA-08 : aucune lecture anonyme de task_instances');
select cmp_ok(pg_temp.try_exec($$select * from public.reward_redemptions$$), '<=', 0, 'CA-08 : aucune lecture anonyme de reward_redemptions');
reset role;
select is((select count(*) from public.task_instances where family_id in ('a0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000b') and status = 'validated' and id <> 'a9000000-0000-4000-8000-0000000000a9'),
  0::bigint, 'CA-08 : aucune tâche validée par l''anonyme');
select is((select count(*) from public.reward_redemptions where reward_id in ('f0000000-0000-4000-8000-0000000000f1', 'f0000000-0000-4000-8000-0000000000f2') and status = 'approved' and id <> 'c4000000-0000-4000-8000-0000000000c4'),
  0::bigint, 'CA-08 : aucune demande approuvée par l''anonyme');

select * from finish();
rollback;
