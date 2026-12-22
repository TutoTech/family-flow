-- Plan des foyers : la colonne plan (et stripe_payment_id) ne se fixe que par un chemin serveur de confiance ;
-- l'insertion directe d'un foyer est fermée. Données fictives, annulées en fin de transaction.
-- Foyers A (…0a), B (…0b) et C (…0c, déjà au plan payant) ; PA (…a1) parent de A, PB (…b1) parent de B, CA (…c1) enfant de A, PC (…f1) parent de C ; sans foyer : P3, P4.
begin;
select plan(33);

-- Foyer C (…0c) déjà au plan payant, inséré par le propriétaire : simule une donnée de production existante.
insert into public.families (id, name, invite_code, plan, stripe_payment_id) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free', null),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free', null),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333', 'family', 'pi_test_existant');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('b1', 'parent'), ('c1', 'child'), ('d3', 'parent'), ('d4', 'parent'), ('f1', 'parent')) u(k, r);
-- Preuve PIN récente (< 5 min) des parents de fixture pour la session « s-test », celle que portent les claims JWT
-- de ce fichier : leurs écritures parentales restent autorisées (la preuve est testée dans pin_parental.test.sql).
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000c1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
update public.profiles set family_id = 'c0000000-0000-4000-8000-00000000000c' where user_id = '00000000-0000-4000-8000-0000000000f1';

-- Exécute une écriture en tant qu'appelant courant (SECURITY INVOKER) et renvoie le nombre de lignes affectées :
-- les UPDATE filtrés par RLS réussissent silencieusement en touchant 0 ligne, ce que l'on veut mesurer.
create function pg_temp.try_update(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
end $f$;

-- CA-10 : garde-fous structurels attendus en revue.
select ok(not (select prosecdef from pg_proc where oid = 'public.guard_families_plan()'::regprocedure),
  'CA-10 : la garde est SECURITY INVOKER');
select ok((select exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
  from pg_proc where oid = 'public.guard_families_plan()'::regprocedure), 'CA-10 : search_path figé sur la garde');
select ok((select relrowsecurity from pg_class where oid = 'public.families'::regclass), 'CA-10 : RLS active sur families');
select isnt((select pg_get_expr(polwithcheck, polrelid) from pg_policy
  where polrelid = 'public.families'::regclass and polname = 'Parents can update their family'),
  null, 'CA-10 : la politique UPDATE de families a un WITH CHECK');
select is((select count(*) from pg_policy
  where polrelid = 'public.families'::regclass and polname = 'Authenticated can create a family'),
  0::bigint, 'CA-10 : la politique INSERT permissive a disparu');

-- CA-01 / CA-02 / CA-03 : parent A.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$update public.families set plan = 'family' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'family_plan_forbidden', 'CA-01 : modification directe du plan refusée');
select throws_ok($$update public.families set stripe_payment_id = 'pi_test_client' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'family_plan_forbidden', 'CA-02 : modification directe de stripe_payment_id refusée');
select lives_ok($$update public.families set name = 'Foyer A modifié' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'CA-03 : mise à jour du nom autorisée');

-- CA-04 : isolation inter-foyers (parent A ne touche pas B).
select is(pg_temp.try_update('update public.families set name = ''Foyer B2'' where id = ''b0000000-0000-4000-8000-00000000000b'''),
  0, 'CA-04 : aucun accès en écriture au foyer B');
select is(pg_temp.try_update('update public.families set plan = ''family'' where id = ''b0000000-0000-4000-8000-00000000000b'''),
  0, 'CA-04 : plan du foyer B hors de portée');

-- CA-05 : un enfant ne modifie pas son foyer.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select is(pg_temp.try_update('update public.families set name = ''Enfant'' where id = ''a0000000-0000-4000-8000-00000000000a'''),
  0, 'CA-05 : un enfant ne peut pas renommer son foyer');
select is(pg_temp.try_update('update public.families set plan = ''family'' where id = ''a0000000-0000-4000-8000-00000000000a'''),
  0, 'CA-05 : un enfant ne peut pas modifier le plan de son foyer');
reset role;
select is((select row(name, plan)::text from public.families where id = 'a0000000-0000-4000-8000-00000000000a'),
  row('Foyer A modifié', 'free')::text, 'CA-03/CA-05 : nom mis à jour par le parent, plan inchangé, foyer d''un enfant intact');
select is((select row(name, plan)::text from public.families where id = 'b0000000-0000-4000-8000-00000000000b'),
  row('Foyer B', 'free')::text, 'CA-04 : foyer B intact');
select is((select stripe_payment_id from public.families where id = 'a0000000-0000-4000-8000-00000000000a'),
  null::text, 'CA-02 : stripe_payment_id reste NULL');

-- CA-06 : insertion directe en plan payant refusée.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3","session_id":"s-test"}', true);
select throws_ok($$insert into public.families (name, plan) values ('Foyer Direct Premium', 'family')$$,
  '42501', null, 'CA-06 : insertion directe au plan payant refusée');
-- CA-14 : insertion directe au plan par défaut refusée aussi (politique INSERT supprimée).
select throws_ok($$insert into public.families (name) values ('Foyer Direct Free')$$,
  '42501', null, 'CA-14 : insertion directe au plan par défaut refusée');
reset role;
select is((select count(*) from public.families where name = 'Foyer Direct Premium'), 0::bigint, 'CA-06 : aucun foyer direct créé au plan payant');
select is((select count(*) from public.families where name = 'Foyer Direct Free'), 0::bigint, 'CA-14 : aucun foyer direct créé');

-- CA-07 / CA-12 / CA-13 : rôle anon.
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from public.families), 0::bigint, 'CA-07 : compte de lignes nul pour anon');
select throws_ok($$insert into public.families (name) values ('Foyer Anon')$$,
  '42501', null, 'CA-12 : insertion par anon refusée');
select is(pg_temp.try_update('update public.families set name = ''Anon'', plan = ''family'' where id = ''a0000000-0000-4000-8000-00000000000a'''),
  0, 'CA-13 : update par anon sans effet');
reset role;
select is((select count(*) from public.families where name = 'Foyer Anon'), 0::bigint, 'CA-12 : aucun foyer « Anon » créé');
select is((select row(name, plan)::text from public.families where id = 'a0000000-0000-4000-8000-00000000000a'),
  row('Foyer A modifié', 'free')::text, 'CA-13 : foyer A inchangé après tentative anon');

-- CA-08 : création légitime via create_family_and_join reste au plan par défaut.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d4","session_id":"s-test"}', true);
select lives_ok($$select public.create_family_and_join('Foyer Légitime')$$, 'CA-08 : create_family_and_join fonctionne');
reset role;
select is((select row(plan, stripe_payment_id)::text from public.families where name = 'Foyer Légitime'),
  row('free', null)::text, 'CA-08 : foyer créé au plan free, sans paiement');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d4'),
  (select id from public.families where name = 'Foyer Légitime'), 'CA-08 : créateur rattaché à son foyer');

-- CA-09 : mise à niveau légitime du plan via service_role (Edge Functions de paiement).
set local role service_role;
select lives_ok($$update public.families set plan = 'family', stripe_payment_id = 'pi_test_123'
  where id = 'a0000000-0000-4000-8000-00000000000a'$$, 'CA-09 : service_role met à niveau le plan');
reset role;
select is((select row(plan, stripe_payment_id)::text from public.families where id = 'a0000000-0000-4000-8000-00000000000a'),
  row('family', 'pi_test_123')::text, 'CA-09 : plan et paiement enregistrés par le chemin serveur');

-- CA-15 : un foyer déjà au plan payant (donnée de production existante) reste fonctionnel pour le parent.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","session_id":"s-test"}', true);
select lives_ok($$update public.families set name = 'Foyer C renommé' where id = 'c0000000-0000-4000-8000-00000000000c'$$,
  'CA-15 : le parent renomme un foyer déjà au plan payant');
select throws_ok($$update public.families set plan = 'free' where id = 'c0000000-0000-4000-8000-00000000000c'$$,
  '42501', 'family_plan_forbidden', 'CA-15 : la descente de plan est refusée');
select throws_ok($$update public.families set stripe_payment_id = null where id = 'c0000000-0000-4000-8000-00000000000c'$$,
  '42501', 'family_plan_forbidden', 'CA-15 : la remise à zéro de stripe_payment_id est refusée');
reset role;
select is((select row(name, plan, stripe_payment_id)::text from public.families where id = 'c0000000-0000-4000-8000-00000000000c'),
  row('Foyer C renommé', 'family', 'pi_test_existant')::text, 'CA-15 : nom mis à jour, plan et paiement intacts');

select * from finish();
rollback;
