-- WORK-562 : les quatre montants numeric restent finis et les déclencheurs ne propagent jamais NaN.
-- Données fictives, annulées en fin de transaction. Foyers A/B, parents PA/PB et enfants CA/CB.
begin;
select plan(25);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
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
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward,
  overdue_penalty_enabled, overdue_penalty_points, created_by_user_id) values
  ('77000000-0000-4000-8000-000000000001', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 'Récompense', '18:00', 10, false, 0,
   '00000000-0000-4000-8000-0000000000a1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a7000000-0000-4000-8000-000000000001', '77000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', current_date,
   now() + interval '1 hour', 'pending');

create function pg_temp.reinit() returns void language sql as $f$
  update public.child_stats set current_points = 100, wallet_balance = 10, daily_penalties = 0
    where child_id = '00000000-0000-4000-8000-0000000000c1'
$f$;
create function pg_temp.stats() returns text language sql as $f$
  select row(current_points, wallet_balance, daily_penalties)::text from public.child_stats
    where child_id = '00000000-0000-4000-8000-0000000000c1'
$f$;

-- CA-01 : NaN est refusé avant toute déduction de pénalité.
select pg_temp.reinit();
select throws_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', 5, 'NaN'::numeric, 'T')$$, '23514', null, 'CA-01 : NaN refusé sur penalties_log');
select is(pg_temp.stats(), '(100,10.00,0)', 'CA-01 : tirelire inchangée');

-- CA-02 / CA-03 : règles et taux refusent NaN.
select throws_ok($$insert into public.house_rules (family_id, label, wallet_penalty)
  values ('a0000000-0000-4000-8000-00000000000a', 'R', 'NaN'::numeric)$$, '23514', null,
  'CA-02 : NaN refusé sur house_rules');
select throws_ok($$update public.family_settings set points_to_money_rate = 'NaN'::numeric
  where family_id = 'a0000000-0000-4000-8000-00000000000a'$$, '23514', null, 'CA-03 : NaN refusé sur family_settings');
select is((select points_to_money_rate from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  0.2::numeric, 'CA-03 : taux initial conservé');

-- CA-04 / CA-05 : NaN refusé, ajustement négatif conservé.
select throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, wallet_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', 'add_money', 'NaN'::numeric, 'X')$$, '23514', null,
  'CA-04 : NaN refusé sur manual_adjustments');
select pg_temp.reinit();
select lives_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, wallet_amount, reason)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', 'add_money', -5, 'Négatif')$$, 'CA-05 : ajustement négatif accepté');
select is(pg_temp.stats(), '(100,5.00,0)', 'CA-05 : ajustement négatif débité');

-- CA-06 : Infinity est refusé comme NaN.
select throws_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', 5, 'Infinity'::numeric, 'Infini')$$, '23514', null, 'CA-06 : Infinity refusé');

-- CA-07 : NULL reste accepté et le montant de la règle reste fini.
select pg_temp.reinit();
select lives_ok($$insert into public.penalties_log (id, family_id, child_id, logged_by_parent_id, rule_id, points_amount)
  values ('c7000000-0000-4000-8000-0000000000c7', 'a0000000-0000-4000-8000-00000000000a',
    '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
    'e0000000-0000-4000-8000-0000000000e1', 8)$$, 'CA-07 : wallet_amount NULL accepté');
select ok((select wallet_balance not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
  from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 'CA-07 : tirelire finie');

-- CA-12 : les quatre contraintes définitives sont présentes et validées par la migration B.
-- Ce contrôle précède les retraits temporaires de CA-08/CA-09, restaurés en NOT VALID avant le ROLLBACK.
select is((select string_agg(conname || '=' || convalidated, ',' order by conname) from pg_constraint
  where conrelid in ('public.penalties_log'::regclass, 'public.house_rules'::regclass,
    'public.family_settings'::regclass, 'public.manual_adjustments'::regclass)
    and contype = 'c' and conname like '%\_fini' escape '\'),
  'family_settings_points_to_money_rate_fini=true,house_rules_wallet_penalty_fini=true,manual_adjustments_wallet_amount_fini=true,penalties_log_wallet_amount_fini=true',
  'CA-12 : quatre contraintes nommées et validées');

-- CA-08 : sans la CHECK, la garde du déclencheur neutralise encore NaN ; daily_penalties augmente de un.
select throws_ok($$update public.penalties_log set wallet_amount = 'NaN'::numeric
  where id = 'c7000000-0000-4000-8000-0000000000c7'$$, '23514', null, 'CA-08 : mise à jour NaN refusée');
alter table public.penalties_log drop constraint if exists penalties_log_wallet_amount_fini;
select pg_temp.reinit();
insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   '00000000-0000-4000-8000-0000000000a1', 0, 'NaN'::numeric, 'Historique');
select is(pg_temp.stats(), '(100,10.00,1)', 'CA-08 : la garde conserve une tirelire finie');
alter table public.penalties_log add constraint penalties_log_wallet_amount_fini
  check (wallet_amount is null or wallet_amount not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)) not valid;

-- CA-09 : le taux historique NaN utilise le repli SQL de 0.10, soit 10 + 10 × 0.10 = 11.00.
alter table public.family_settings drop constraint if exists family_settings_points_to_money_rate_fini;
select pg_temp.reinit();
update public.family_settings set points_to_money_rate = 'NaN'::numeric where family_id = 'a0000000-0000-4000-8000-00000000000a';
update public.task_instances set status = 'validated', completed_at = now() where id = 'a7000000-0000-4000-8000-000000000001';
select is(pg_temp.stats(), '(110,11.00,0)', 'CA-09 : validation avec repli de taux fini');
update public.family_settings set points_to_money_rate = 0.2 where family_id = 'a0000000-0000-4000-8000-00000000000a';
alter table public.family_settings add constraint family_settings_points_to_money_rate_fini
  check (points_to_money_rate not in ('NaN'::numeric, 'Infinity'::numeric, '-Infinity'::numeric)
    and points_to_money_rate >= 0) not valid;

-- CA-10 : le parent B reste refusé par RLS chez A, sans effet sur la tirelire.
select pg_temp.reinit();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000b1', 5, 0.5)$$, '42501', null, 'CA-10 : écriture inter-foyers refusée par RLS');
reset role;
select is(pg_temp.stats(), '(100,10.00,0)', 'CA-10 : tirelire de A inchangée');

-- CA-11 : le parcours parental légitime reste fonctionnel avec la preuve PIN de session.
select pg_temp.reinit();
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', 5, 0.50, 'Légitime')$$, 'CA-11 : pénalité parentale légitime acceptée');
reset role;
select is(pg_temp.stats(), '(95,9.50,1)', 'CA-11 : pénalité légitime déduite');

-- CA-13 / CA-14 : les propriétés de sécurité des deux fonctions sont inchangées.
select ok((select prosecdef from pg_proc where oid = 'public.handle_penalty_logged()'::regprocedure),
  'CA-13 : handle_penalty_logged SECURITY DEFINER');
select ok((select proconfig @> array['search_path=public, pg_temp'] from pg_proc
  where oid = 'public.handle_penalty_logged()'::regprocedure), 'CA-13 : search_path figé');
select ok((select prosecdef from pg_proc where oid = 'public.handle_task_validated()'::regprocedure),
  'CA-14 : handle_task_validated SECURITY DEFINER');
select ok((select proconfig @> array['search_path=public, pg_temp'] from pg_proc
  where oid = 'public.handle_task_validated()'::regprocedure), 'CA-14 : search_path figé');

-- CA-18 : non-régression du cas négatif de penalites_personnalisees.test.sql.
select pg_temp.reinit();
select lives_ok($$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
    '00000000-0000-4000-8000-0000000000a1', -5, -1, 'Négatif')$$, 'CA-18 : pénalité négative acceptée');
select is(pg_temp.stats(), '(100,10.00,1)', 'CA-18 : pénalité négative ignorée');

select * from finish();
rollback;
