-- Approbation d'une demande de récompense : le solde de points est vérifié et débité dans la même
-- instruction (WORK-460). Un solde insuffisant lève insufficient_points et laisse la demande en attente.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B.
-- Récompenses du foyer A : f1 (500 points), f2 (30 points), f3 (0 point), f4 (-10 points).
-- Chaque cas a sa propre demande (c1…<numéro du critère>) pour que les cas restent indépendants.
begin;
select plan(32);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
-- handle_new_user crée le profil et le rôle ; le rôle enfant crée la ligne child_stats.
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
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id =
  '00000000-0000-4000-8000-0000000000b1';

insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense 500', 500),
  ('f0000000-0000-4000-8000-0000000000f2', 'a0000000-0000-4000-8000-00000000000a', 'Récompense 30', 30),
  ('f0000000-0000-4000-8000-0000000000f3', 'a0000000-0000-4000-8000-00000000000a', 'Récompense gratuite', 0),
  ('f0000000-0000-4000-8000-0000000000f4', 'a0000000-0000-4000-8000-00000000000a', 'Récompense à coût négatif', -10);

insert into public.reward_redemptions (id, reward_id, child_id) values
  ('c1000000-0000-4000-8000-000000000001', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000004', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000005', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000061', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000062', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000007', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000008', 'f0000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000081', 'f0000000-0000-4000-8000-0000000000f4', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000009', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000010', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1'),
  ('c1000000-0000-4000-8000-000000000011', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1');

-- Lectures faites en propriétaire (après reset role), pour ne pas dépendre de la RLS.
create function pg_temp.solde() returns integer language sql as $f$
  select current_points from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'
$f$;
create function pg_temp.statut(_id uuid) returns text language sql as $f$
  select status::text from public.reward_redemptions where id = _id
$f$;

-- CA-19 : garde-fous structurels de la fonction et du déclencheur.
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp')
  from pg_proc where oid = 'public.handle_redemption_approved()'::regprocedure),
  'CA-19 : handle_redemption_approved reste SECURITY DEFINER avec search_path = public, pg_temp');
select has_trigger('public', 'reward_redemptions', 'on_redemption_approved',
  'CA-19 : le déclencheur on_redemption_approved existe toujours');

-- CA-01 à CA-03 : solde de 10 points, récompense à 500 points.
update public.child_stats set current_points = 10 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000001'$$,
  'P0001', 'insufficient_points', 'CA-01 : approbation refusée quand le solde (10) ne couvre pas le coût (500)');
reset role;
select is(pg_temp.solde(), 10, 'CA-02 : le refus laisse le solde à 10 (et non -490)');
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000001'), 'requested', 'CA-03 : la demande refusée reste requested');
select ok((select approved_by_parent_id is null from public.reward_redemptions where id = 'c1000000-0000-4000-8000-000000000001'),
  'CA-03 : approved_by_parent_id reste NULL après le refus');

-- CA-04 : solde de 40 points, récompense à 30 points.
update public.child_stats set current_points = 40 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000004'$$, 'CA-04 : approbation acceptée quand le solde suffit');
reset role;
select is(pg_temp.solde(), 10, 'CA-04 : le coût est débité (40 - 30 = 10)');
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000004'), 'approved', 'CA-04 : la demande est approved');

-- CA-05 : solde exactement égal au coût.
update public.child_stats set current_points = 30 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000005'$$, 'CA-05 : approbation acceptée quand le solde égale le coût');
reset role;
select is(pg_temp.solde(), 0, 'CA-05 : le solde tombe à 0');
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000005'), 'approved', 'CA-05 : la demande est approved');

-- CA-06 : 50 points, deux demandes à 30 points ; la seconde dépasserait le solde.
update public.child_stats set current_points = 50 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000061'$$, 'CA-06 : précondition, la première demande est approuvée (solde 20)');
select throws_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000062'$$,
  'P0001', 'insufficient_points', 'CA-06 : la seconde demande est refusée');
reset role;
select is(pg_temp.solde(), 20, 'CA-06 : le solde reste à 20 (et non -10)');
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000062'), 'requested', 'CA-06 : la seconde demande reste requested');

-- CA-07 : enfant sans ligne child_stats.
delete from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000007'$$,
  'P0001', 'insufficient_points', 'CA-07 : approbation payante refusée sans ligne child_stats');
reset role;
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000007'), 'requested', 'CA-07 : la demande reste requested');

-- CA-08 : solde négatif hérité, récompense gratuite ; puis récompense à coût négatif (aucun crédit).
insert into public.child_stats (child_id, current_points) values ('00000000-0000-4000-8000-0000000000c1', -5);
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000008'$$, 'CA-08 : récompense à 0 point approuvée malgré un solde de -5');
reset role;
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000008'), 'approved', 'CA-08 : la demande gratuite est approved');
select is(pg_temp.solde(), -5, 'CA-08 : le solde hérité de -5 est inchangé');
update public.child_stats set current_points = 10 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000081'$$, 'CA-08 (coût négatif) : approbation acceptée');
reset role;
select is(pg_temp.solde(), 10, 'CA-08 (coût négatif) : aucun crédit, le solde reste à 10');

-- CA-09 : le refus d'une demande reste possible quel que soit le solde.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'rejected', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c1000000-0000-4000-8000-000000000009'$$, 'CA-09 : refus accepté avec un solde de 10 pour 500 points');
reset role;
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000009'), 'rejected', 'CA-09 : la demande est rejected');
select is(pg_temp.solde(), 10, 'CA-09 : le solde reste à 10');

-- CA-10 : l'enfant ne peut pas approuver sa propre demande, même avec un solde suffisant.
update public.child_stats set current_points = 600 where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
with u as (
  update public.reward_redemptions set status = 'approved' where id = 'c1000000-0000-4000-8000-000000000010' returning 1
)
select is(count(*), 0::bigint, 'CA-10 : l''enfant ne modifie aucune demande') from u;
reset role;
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000010'), 'requested', 'CA-10 : la demande reste requested');
select is(pg_temp.solde(), 600, 'CA-10 : le solde reste à 600');

-- CA-11 : un parent d'un autre foyer ne peut pas approuver.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
with u as (
  update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000b1'
  where id = 'c1000000-0000-4000-8000-000000000011' returning 1
)
select is(count(*), 0::bigint, 'CA-11 : le parent du foyer B ne modifie aucune demande du foyer A') from u;
reset role;
select is(pg_temp.statut('c1000000-0000-4000-8000-000000000011'), 'requested', 'CA-11 : la demande reste requested');
select is(pg_temp.solde(), 600, 'CA-11 : le solde reste à 600');

select * from finish();
rollback;
