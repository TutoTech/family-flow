-- WORK-544 : colonne rewards.cost_money (coût en argent optionnel d'une récompense), créée jusque-là hors migration.
-- Sur une base reconstruite depuis supabase/migrations/, la colonne existe avec la définition du script historique,
-- la migration se rejoue sans erreur, et les politiques par foyer de rewards s'appliquent aussi à cette colonne.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; a1 parent de A, c1 enfant de A ; b1 parent de B.
begin;
select plan(11);

-- CA-02 : la colonne existe sur une base vierge.
select has_column('public', 'rewards', 'cost_money', 'CA-02 : rewards.cost_money existe');

-- CA-03 : même définition que scripts/add_reward_money_cost.sql (DECIMAL(10, 2) DEFAULT NULL).
select col_type_is('public', 'rewards', 'cost_money', 'numeric(10,2)', 'CA-03 : cost_money est numeric(10,2)');
select col_is_null('public', 'rewards', 'cost_money', 'CA-03 : cost_money est nullable');
-- Un DEFAULT NULL explicite (script historique comme migration) est enregistré par PostgreSQL sous la forme NULL::numeric :
-- on vérifie donc que le défaut est NULL, pas qu'il est absent du catalogue.
select is((select column_default from information_schema.columns
  where table_schema = 'public' and table_name = 'rewards' and column_name = 'cost_money'), 'NULL::numeric',
  'CA-03 : cost_money a NULL pour défaut');

-- CA-04 : rejouer l'instruction de la migration sur une base qui a déjà la colonne (cas production) ne lève rien.
select lives_ok($$ALTER TABLE public.rewards ADD COLUMN IF NOT EXISTS cost_money numeric(10, 2) DEFAULT NULL$$,
  'CA-04 : ADD COLUMN IF NOT EXISTS rejoué sans erreur');

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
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
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b'
  where user_id = '00000000-0000-4000-8000-0000000000b1';

-- Récompense du foyer B, créée en postgres avec un coût en argent connu.
insert into public.rewards (id, family_id, title, cost_points, cost_money) values
  ('80000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10, 2.00);

-- Valeur relue en postgres (après reset role), hors RLS.
create function pg_temp.cout(_id uuid) returns numeric language sql as $f$
  select cost_money from public.rewards where id = _id
$f$;

-- CA-05 : le parent a1 enregistre un coût en argent sur une récompense de son foyer.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$insert into public.rewards (id, family_id, title, cost_points, cost_money) values
  ('80000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 20, 4.50)$$,
  'CA-05 : le parent du foyer crée une récompense avec un coût en argent');
reset role;
select is(pg_temp.cout('80000000-0000-4000-8000-0000000000a1'), 4.50::numeric, 'CA-05 : cost_money relu à 4.50');

-- CA-06 : le parent a1 tente de modifier le coût d'une récompense du foyer B : aucune ligne visible, donc aucune modifiée.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}';
select lives_ok($$update public.rewards set cost_money = 99 where id = '80000000-0000-4000-8000-0000000000b1'$$,
  'CA-06 : la mise à jour inter-foyer ne lève pas d''erreur (filtrée par la RLS)');
reset role;
select is(pg_temp.cout('80000000-0000-4000-8000-0000000000b1'), 2.00::numeric,
  'CA-06 : cost_money de la récompense du foyer B inchangé');

-- CA-07 : l'enfant c1 voit le coût en argent de son foyer et aucune récompense du foyer B.
set local role authenticated;
set local request.jwt.claims = '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}';
select is((select cost_money from public.rewards where id = '80000000-0000-4000-8000-0000000000a1'), 4.50::numeric,
  'CA-07 : l''enfant relit le coût en argent de la récompense de son foyer');
select is((select count(*) from public.rewards where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'CA-07 : l''enfant ne voit aucune récompense du foyer B');
reset role;

select * from finish();
rollback;
