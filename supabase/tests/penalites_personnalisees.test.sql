-- WORK-461 : toute pénalité (par règle ou personnalisée) est déduite par la base dans la transaction de son
-- insertion, et « Pas fait » passe par la RPC atomique et idempotente marquer_tache_non_faite.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
begin;
select plan(52);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
-- handle_new_user crée le profil, le rôle et child_stats ; handle_new_family crée family_settings.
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
update public.family_settings set points_to_money_rate = 0.2 where family_id = 'a0000000-0000-4000-8000-00000000000a';

insert into public.house_rules (id, family_id, label, points_penalty, wallet_penalty) values
  ('e0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a', 'Règle A', 8, 0.80);

-- Un modèle par instance (une seule instance par modèle et par jour depuis WORK-458).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward,
  overdue_penalty_enabled, overdue_penalty_points, created_by_user_id)
select ('76000000-0000-4000-8000-0000000000' || k)::uuid, 'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1', t, '18:00', p, e, o, '00000000-0000-4000-8000-0000000000a1'
from (values
  ('01', 'Ranger', 10, true, 7),
  ('02', 'Arroser', 10, false, 0),
  ('03', 'Sans points', 0, false, 0),
  ('04', 'Lire', 10, false, 0),
  ('05', 'Validée', 10, false, 0),
  ('06', 'Sans enfant', 10, false, 0),
  ('07', 'Hors foyer', 10, false, 0)
) m(k, t, p, e, o);
-- I1 à I4 : tâches à faire de CA ; I5 : validée ; I6 : sans enfant ; I7 : instance de A assignée à CB.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status)
select ('a6000000-0000-4000-8000-0000000000' || k)::uuid, ('76000000-0000-4000-8000-0000000000' || k)::uuid,
  'a0000000-0000-4000-8000-00000000000a', a::uuid, current_date, now() + interval '1 hour', s::public.task_status
from (values
  ('01', '00000000-0000-4000-8000-0000000000c1', 'pending'),
  ('02', '00000000-0000-4000-8000-0000000000c1', 'pending'),
  ('03', '00000000-0000-4000-8000-0000000000c1', 'pending'),
  ('04', '00000000-0000-4000-8000-0000000000c1', 'pending'),
  ('05', '00000000-0000-4000-8000-0000000000c1', 'validated'),
  ('06', null, 'pending'),
  ('07', '00000000-0000-4000-8000-0000000000d1', 'pending')
) i(k, a, s);

-- Remet CA et CB à l'état de départ de chaque bloc.
create function pg_temp.reinit() returns void language sql as $f$
  update public.child_stats set current_points = 100, wallet_balance = 10, daily_penalties = 0
    where child_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1')
$f$;
-- Empreinte (points, tirelire, pénalités du jour) d'un enfant, lue hors RLS.
create function pg_temp.stats(_child uuid) returns text language sql as $f$
  select row(current_points, wallet_balance, daily_penalties)::text from public.child_stats where child_id = _child
$f$;
create function pg_temp.statut(_k text) returns text language sql as $f$
  select status::text from public.task_instances where id = ('a6000000-0000-4000-8000-0000000000' || _k)::uuid
$f$;
create function pg_temp.nb_penalites(_k text) returns integer language sql as $f$
  select count(*)::int from public.penalties_log where task_instance_id = ('a6000000-0000-4000-8000-0000000000' || _k)::uuid
$f$;
-- Nombre de lignes touchées, ou -1 si l'accès est refusé (42501) : un UPDATE filtré par la RLS touche 0 ligne.
create function pg_temp.try_exec(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
exception when insufficient_privilege then
  return -1;
end $f$;
-- Mesure « juste avant » un appel, comparée « juste après ».
create temp table mesure (cle text primary key, valeur text);
grant select on mesure to anon, authenticated;

-- CA-01 : pénalité personnalisée (sans règle ni instance) déduite par le déclencheur.
select pg_temp.reinit();
insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 5, 0.50, 'Perso');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(95,9.50,1)',
  'CA-01 : pénalité personnalisée de 5 points déduite');

-- CA-02 : plancher à 0.
select pg_temp.reinit();
update public.child_stats set current_points = 3, wallet_balance = 0.20 where child_id = '00000000-0000-4000-8000-0000000000c1';
insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 5, 0.50, 'Perso');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(0,0.00,1)', 'CA-02 : plancher à 0');

-- CA-03 : un montant négatif ne crédite pas l'enfant.
select pg_temp.reinit();
insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', -5, -1, 'Perso');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(100,10.00,1)', 'CA-03 : montant négatif ignoré');

-- CA-04 : pénalité par règle sans montant → montant de la règle.
select pg_temp.reinit();
insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1',
   '00000000-0000-4000-8000-0000000000a1');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(92,9.20,1)', 'CA-04 : règle sans montant');

-- CA-05 : le montant explicite prime sur celui de la règle.
select pg_temp.reinit();
insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id, points_amount, wallet_amount) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1',
   '00000000-0000-4000-8000-0000000000a1', 3, 0.30);
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(97,9.70,1)', 'CA-05 : COALESCE(montant, règle)');

-- CA-06 : un parent n'écrit plus child_stats directement.
select pg_temp.reinit();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.child_stats set current_points = 999
    where child_id = '00000000-0000-4000-8000-0000000000c1'$$), 0, 'CA-06 : 0 ligne');
reset role;
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(100,10.00,0)', 'CA-06 : points inchangés');
select is((select count(*)::int from pg_policies where schemaname = 'public' and tablename = 'child_stats'
    and policyname = 'Parents can update child stats'), 0, 'CA-06 : politique absente');

-- CA-07 : l'ancien client (N-1) insère la pénalité, lit child_stats puis réécrit les soldes : une seule déduction.
select pg_temp.reinit();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
    10, 1.00, 'Ancien client')$$, 'CA-07 : insertion de la pénalité par l''ancien client');
select is((select pg_temp.try_exec(format(
    'update public.child_stats set current_points = %s, wallet_balance = %s where child_id = %L',
    greatest(0, s.current_points - 10), greatest(0, s.wallet_balance - 1), s.child_id))
  from public.child_stats s where s.child_id = '00000000-0000-4000-8000-0000000000c1'),
  0, 'CA-07 : la réécriture de child_stats par l''ancien client ne touche aucune ligne');
reset role;
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(90,9.00,1)', 'CA-07 : séquence N-1, déduction unique');

-- CA-08 : « Pas fait » par PA, statut et pénalité en un seul appel.
select pg_temp.reinit();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000001'), true, 'CA-08 : la RPC renvoie true');
reset role;
select is(pg_temp.statut('01'), 'not_done', 'CA-08 : instance passée à not_done');
select isnt((select completed_at from public.task_instances where id = 'a6000000-0000-4000-8000-000000000001'), null,
  'CA-08 : completed_at renseigné');
select is((select row(points_amount, wallet_amount = 1.40, custom_title, logged_by_parent_id, child_id, family_id)::text
    from public.penalties_log where task_instance_id = 'a6000000-0000-4000-8000-000000000001'),
  '(7,t,Ranger,00000000-0000-4000-8000-0000000000a1,00000000-0000-4000-8000-0000000000c1,a0000000-0000-4000-8000-00000000000a)',
  'CA-08 : une pénalité de 7 points / 1.40 rattachée à l''instance');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), '(93,8.60,1)', 'CA-08 : points et tirelire déduits');

-- CA-20 : l'enfant voit sa pénalité et son solde déduit ; l'enfant de l'autre foyer ne voit rien de A.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select is((select count(*)::int from public.penalties_log where task_instance_id = 'a6000000-0000-4000-8000-000000000001'),
  1, 'CA-20 : CA voit la pénalité de I1');
select is((select row(current_points, wallet_balance)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000c1'), '(93,8.60)', 'CA-20 : CA voit son solde déduit');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated","session_id":"s-test"}', true);
select is((select count(*)::int from public.penalties_log where family_id = 'a0000000-0000-4000-8000-00000000000a')
    + (select count(*)::int from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'),
  0, 'CA-20 : CB ne voit aucune ligne du foyer A');
reset role;

-- CA-09 : sans pénalité de retard, repli sur points_reward.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000002'), true, 'CA-09 : la RPC renvoie true');
-- CA-10 : le repli vaut au moins 1 point.
select is(public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000003'), true, 'CA-10 : la RPC renvoie true');
reset role;
select is((select row(points_amount, wallet_amount = 2.00)::text from public.penalties_log
    where task_instance_id = 'a6000000-0000-4000-8000-000000000002'), '(10,t)', 'CA-09 : repli sur points_reward');
select is((select row(points_amount, wallet_amount = 0.20)::text from public.penalties_log
    where task_instance_id = 'a6000000-0000-4000-8000-000000000003'), '(1,t)', 'CA-10 : minimum 1 point');

-- CA-11 : rejeu sur I1, aucune seconde pénalité ni déduction.
insert into mesure values ('ca11', pg_temp.stats('00000000-0000-4000-8000-0000000000c1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000001'), false, 'CA-11 : le second appel renvoie false');
reset role;
select is(pg_temp.nb_penalites('01'), 1, 'CA-11 : toujours une seule pénalité pour I1');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), (select valeur from mesure where cle = 'ca11'),
  'CA-11 : rejeu idempotent');

-- CA-12 : remise « à faire » (comme resetTask) puis nouveau « Pas fait » : pas de seconde pénalité.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.task_instances set status = 'pending', completed_at = null, validated_at = null,
    validated_by_user_id = null where id = 'a6000000-0000-4000-8000-000000000001'$$), 1, 'CA-12 : I1 remise à faire par PA');
reset role;
insert into mesure values ('ca12', pg_temp.stats('00000000-0000-4000-8000-0000000000c1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select is(public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000001'), false, 'CA-12 : la RPC renvoie false');
reset role;
select is(pg_temp.statut('01'), 'not_done', 'CA-12 : I1 de nouveau not_done');
select is(pg_temp.nb_penalites('01'), 1, 'CA-12 : une seule pénalité pour I1');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000c1'), (select valeur from mesure where cle = 'ca12'),
  'CA-12 : une pénalité par instance');

-- CA-13 : un enfant ne marque pas « Pas fait », même sa propre tâche.
insert into mesure values ('ca13', pg_temp.stats('00000000-0000-4000-8000-0000000000c1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000004')$$, '42501', 'forbidden',
  'CA-13 : RPC refusée à l''enfant');
reset role;
select is(row(pg_temp.statut('04'), pg_temp.nb_penalites('04'), pg_temp.stats('00000000-0000-4000-8000-0000000000c1'))::text,
  row('pending', 0, (select valeur from mesure where cle = 'ca13'))::text, 'CA-13 : statut, pénalités et soldes inchangés');

-- CA-14 : un parent d'un autre foyer est refusé, avec la même erreur qu'une instance inexistante.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000004')$$, '42501', 'forbidden',
  'CA-14 : RPC refusée au parent du foyer B');
reset role;
select is(row(pg_temp.statut('04'), pg_temp.nb_penalites('04'), pg_temp.stats('00000000-0000-4000-8000-0000000000c1'))::text,
  row('pending', 0, (select valeur from mesure where cle = 'ca13'))::text, 'CA-14 : rien ne change dans le foyer A');

-- CA-15 : instance inexistante, sans oracle.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-0000000000ff')$$, '42501', 'forbidden',
  'CA-15 : instance inexistante refusée');
reset role;

-- CA-16 : privilèges d'exécution et appel anonyme.
select ok(not has_function_privilege('anon', 'public.marquer_tache_non_faite(uuid)', 'execute'),
  'CA-16 : anon ne peut pas exécuter la RPC');
select ok(has_function_privilege('authenticated', 'public.marquer_tache_non_faite(uuid)', 'execute'),
  'CA-16 : authenticated peut exécuter la RPC');
set local role anon;
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000004')$$, '42501', null,
  'CA-16 : appel anonyme refusé');
reset role;

-- CA-17 : une tâche qui n'est plus « à faire » est refusée.
insert into mesure values ('ca17', pg_temp.stats('00000000-0000-4000-8000-0000000000c1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000005')$$, '55000', 'task_not_pending',
  'CA-17 : tâche validée refusée');
reset role;
select is(row(pg_temp.statut('05'), pg_temp.nb_penalites('05'), pg_temp.stats('00000000-0000-4000-8000-0000000000c1'))::text,
  row('validated', 0, (select valeur from mesure where cle = 'ca17'))::text, 'CA-17 : statut, pénalités et soldes inchangés');

-- CA-18 : une tâche sans enfant assigné est refusée.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000006')$$, '55000', 'task_unassigned',
  'CA-18 : tâche sans enfant refusée');
reset role;
select is(row(pg_temp.statut('06'), pg_temp.nb_penalites('06'))::text, '(pending,0)', 'CA-18 : statut inchangé, aucune pénalité');

-- CA-19 : si le déclencheur refuse la pénalité, le changement de statut est annulé avec elle.
insert into mesure values ('ca19', pg_temp.stats('00000000-0000-4000-8000-0000000000d1'));
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$select public.marquer_tache_non_faite('a6000000-0000-4000-8000-000000000007')$$, '42501',
  'cross_family_penalty_forbidden', 'CA-19 : pénalité hors foyer refusée');
reset role;
select is(row(pg_temp.statut('07'), pg_temp.nb_penalites('07'))::text, '(pending,0)',
  'CA-19 : l''instance reste à faire, aucune pénalité');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000d1'), (select valeur from mesure where cle = 'ca19'),
  'CA-19 : soldes de CB inchangés');

-- Structure de la RPC : SECURITY DEFINER et search_path figé.
select ok((select prosecdef from pg_proc where oid = 'public.marquer_tache_non_faite(uuid)'::regprocedure),
  'RPC SECURITY DEFINER');
select ok((select proconfig @> array['search_path=public, pg_temp'] from pg_proc
    where oid = 'public.marquer_tache_non_faite(uuid)'::regprocedure), 'RPC avec search_path figé');
select ok(not has_function_privilege('public', 'public.marquer_tache_non_faite(uuid)', 'execute'),
  'RPC non exécutable par PUBLIC');

-- Le déclencheur garde ses contrôles inter-foyers pour les pénalités personnalisées.
select throws_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000a1',
    5, 0.5, 'Hors foyer')$$, '42501', 'cross_family_penalty_forbidden',
  'déclencheur : pénalité personnalisée d''un enfant hors foyer refusée');
select is(pg_temp.stats('00000000-0000-4000-8000-0000000000d1'), (select valeur from mesure where cle = 'ca19'),
  'déclencheur : aucune déduction chez CB');

-- Une pénalité par règle d'un autre foyer reste refusée.
select throws_ok($$insert into public.penalties_log (family_id, child_id, rule_id, logged_by_parent_id)
  values ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e1',
    '00000000-0000-4000-8000-0000000000b1')$$, '42501', 'cross_family_rule_forbidden',
  'déclencheur : règle d''un autre foyer refusée');

select * from finish();
rollback;
