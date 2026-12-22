-- Adhésion à un foyer : profiles.family_id ne change que par des fonctions serveur contrôlées ; un utilisateur
-- rejoint un foyer par la RPC join_family_by_invite_code. Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) dans A, PB (…b1) dans B ; sans foyer : enfants C1, C2, parents P3 (…d3), P4, P5 (…e5).
begin;
select plan(40);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('b1', 'parent'), ('c1', 'child'), ('c2', 'child'), ('d3', 'parent'), ('d4', 'parent'), ('e5', 'parent')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
-- Une tâche dans B, pour que CA-05 ne soit pas vide par construction.
insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1', 'Tâche de B', '18:00', '00000000-0000-4000-8000-0000000000b1');

-- Garde-fous structurels attendus en revue.
select ok(not (select prosecdef from pg_proc where oid = 'public.guard_profiles_family_id()'::regprocedure),
  'la garde est SECURITY INVOKER (sinon current_user vaudrait toujours le propriétaire)');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
  from pg_proc where oid = 'public.join_family_by_invite_code(text)'::regprocedure), 'RPC SECURITY DEFINER, search_path figé');
select isnt((select pg_get_expr(polwithcheck, polrelid) from pg_policy where polrelid = 'public.profiles'::regclass
  and polname = 'Users can update their own profile'), null, 'la politique UPDATE de profiles a un WITH CHECK');

-- CA-05 : avant adhésion, C1 (sans foyer) ne voit rien de B.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1"}', true);
select is((select count(*) from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint, 'CA-05 : foyer B invisible');
select is((select count(*) from public.profiles where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint, 'CA-05 : profils de B invisibles');
select is((select count(*) from public.task_templates where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint, 'CA-05 : tâches de B invisibles');

-- PA (foyer A).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select throws_ok($$update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = auth.uid()$$,
  '42501', 'family_change_forbidden', 'CA-01 : mise à jour directe de family_id vers un autre foyer refusée');
select throws_ok($$update public.profiles set family_id = null where user_id = auth.uid()$$,
  '42501', 'family_change_forbidden', 'CA-03 : passage de family_id à NULL refusé');
-- Le hash du PIN n'est plus modifiable directement (voir pin_parental.test.sql) : seuls le nom et l'avatar sont testés.
select lives_ok($$update public.profiles set name = 'Nouveau', avatar_url = '🦊' where user_id = auth.uid()$$,
  'CA-11 : mise à jour du nom et de l''avatar autorisée');
select throws_ok($$select * from public.join_family_by_invite_code('bbbb2222')$$,
  'P0001', 'already_in_family', 'CA-08 : un membre d''un foyer ne peut pas en rejoindre un autre');

-- P3 (sans foyer).
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3"}', true);
select throws_ok($$update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = auth.uid()$$,
  '42501', 'family_change_forbidden', 'CA-02 : rattachement direct d''un compte sans foyer refusé');
select throws_ok($$select * from public.join_family_by_invite_code('zzzz9999')$$, 'P0001', 'invalid_invite_code', 'CA-07 : code inconnu refusé');
select throws_ok($$select * from public.join_family_by_invite_code('')$$, 'P0001', 'invalid_invite_code', 'CA-07 : code vide refusé');

reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-01/CA-03/CA-08 : PA toujours dans A');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3'), null::uuid,
  'CA-02/CA-07 : P3 toujours sans foyer');
select is((select row(name, avatar_url)::text from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'),
  row('Nouveau', '🦊')::text, 'CA-11 : valeurs enregistrées');

-- CA-10 : un appelant anonyme ne peut pas exécuter la RPC.
select ok(not has_function_privilege('anon', 'public.join_family_by_invite_code(text)', 'execute'), 'CA-10 : pas d''EXECUTE pour anon');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from public.join_family_by_invite_code('bbbb2222')$$, '42501', null, 'CA-10 : appel anonyme refusé');

-- CA-06 : C1 rejoint B avec le bon code, saisi avec casse et espaces.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1"}', true);
select results_eq($$select joined_family_id, joined_family_name from public.join_family_by_invite_code('  BBBB2222 ')$$,
  $$values ('b0000000-0000-4000-8000-00000000000b'::uuid, 'Foyer B'::text)$$, 'CA-06 : la RPC renvoie l''id et le nom de B');
select is((select count(*) from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 1::bigint, 'CA-06 : C1 voit B');

-- CA-09 : B (free) a déjà un enfant ; C2 est refusé par le quota.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2"}', true);
select throws_like($$select * from public.join_family_by_invite_code('bbbb2222')$$, '%Family member limit reached%',
  'CA-09 : le quota du plan reste appliqué par la RPC');

-- CA-13 (a) : create_family_and_join fonctionne pour P4.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d4"}', true);
select lives_ok($$select public.create_family_and_join('Foyer P4')$$, 'CA-13 (a) : create_family_and_join fonctionne');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c1'),
  'b0000000-0000-4000-8000-00000000000b'::uuid, 'CA-06 : C1 rattaché à B');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c2'), null::uuid, 'CA-09 : C2 sans foyer');
select is((select f.name from public.profiles p join public.families f on f.id = p.family_id
  where p.user_id = '00000000-0000-4000-8000-0000000000d4'), 'Foyer P4', 'CA-13 (a) : P4 rattaché à son foyer');

-- CA-13 (b, c) : chemins service_role (create-child-account, delete-account).
set local role service_role;
select lives_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a')$$,
  'CA-13 (b) : attach_child_to_family fonctionne');
select lives_ok($$update public.profiles set family_id = null where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  'CA-13 (c) : service_role peut détacher un profil');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c2'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-13 (b) : C2 rattaché à A');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), null::uuid, 'CA-13 (c) : PA détaché');

-- CA-04 : P3 ne peut pas insérer un profil déjà rattaché à un foyer.
delete from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3';
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3"}', true);
select throws_ok($$insert into public.profiles (user_id, name, family_id) values (auth.uid(), 'x', 'b0000000-0000-4000-8000-00000000000b')$$,
  '42501', 'family_change_forbidden', 'CA-04 : insertion d''un profil rattaché à un foyer refusée');
select lives_ok($$insert into public.profiles (user_id, name) values (auth.uid(), 'x')$$, 'CA-04 : insertion sans foyer possible');
reset role;
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3' and family_id is not null),
  0::bigint, 'CA-04 : aucun profil de P3 rattaché');
delete from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3';

-- CA-12 : PA ne peut pas réaffecter son profil à P3 (ligne de P3 absente : pas de 23505 possible).
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select throws_ok($$update public.profiles set user_id = '00000000-0000-4000-8000-0000000000d3' where user_id = auth.uid()$$,
  '42501', null, 'CA-12 : réaffectation à un autre user_id refusée par le WITH CHECK');
reset role;
select results_eq($$select user_id from public.profiles where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000d3')$$,
  $$values ('00000000-0000-4000-8000-0000000000a1'::uuid)$$, 'CA-12 : profil de PA inchangé, aucun profil pour P3');

-- CA-22 : attach_child_to_family garde ses droits et signale un foyer ou un profil inconnu.
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
  from pg_proc where oid = 'public.attach_child_to_family(uuid, uuid)'::regprocedure), 'CA-22 : SECURITY DEFINER, search_path figé');
select ok(not has_function_privilege('anon', 'public.attach_child_to_family(uuid, uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.attach_child_to_family(uuid, uuid)', 'execute')
  and has_function_privilege('service_role', 'public.attach_child_to_family(uuid, uuid)', 'execute'), 'CA-22 : EXECUTE réservé à service_role');
set local role service_role;
select throws_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000e5', 'f0000000-0000-4000-8000-0000000000ff')$$,
  'P0001', 'family_not_found', 'CA-22 : foyer inconnu signalé');
select throws_ok($$select public.attach_child_to_family('f0000000-0000-4000-8000-0000000000ff', 'a0000000-0000-4000-8000-00000000000a')$$,
  'P0001', 'profile_not_found', 'CA-22 : profil inconnu signalé');
reset role;

-- Concurrence : une adhésion intercalée entre le contrôle sans verrou de create_family_and_join et son écriture
-- (ordre reproduit de façon déterministe par un trigger de test sur families) n'est jamais écrasée.
create function pg_temp.adhesion_intercalee() returns trigger language plpgsql as $f$
begin perform public.join_family_by_invite_code('aaaa1111'); return new; end $f$;
create trigger zz_adhesion_intercalee after insert on public.families for each row execute function pg_temp.adhesion_intercalee();
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e5"}', true);
select throws_ok($$select public.create_family_and_join('Foyer P5')$$, '42501', 'family_change_forbidden',
  'CA-13 (concurrence) : create_family_and_join ne remplace pas une adhésion validée entre-temps');
reset role;
select is((select count(*) from public.families where name = 'Foyer P5'), 0::bigint, 'CA-13 (concurrence) : création annulée en entier');

select * from finish();
rollback;
