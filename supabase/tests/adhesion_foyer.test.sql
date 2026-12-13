-- Adhésion à un foyer : profiles.family_id ne change que par des fonctions serveur contrôlées,
-- et l'adhésion d'un utilisateur passe par la RPC join_family_by_invite_code (code d'invitation).
-- Données fictives, insérées dans la transaction puis annulées.
begin;
select plan(35);

-- Foyers A et B (plan free), codes connus.
insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');

-- Utilisateurs : handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data) values
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pa@example.test', '{"name":"PA","role":"parent"}'),
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'pb@example.test', '{"name":"PB","role":"parent"}'),
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c1@example.test', '{"name":"C1","role":"child"}'),
  ('00000000-0000-4000-8000-0000000000c2', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'c2@example.test', '{"name":"C2","role":"child"}'),
  ('00000000-0000-4000-8000-0000000000d3', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p3@example.test', '{"name":"P3","role":"parent"}'),
  ('00000000-0000-4000-8000-0000000000d4', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'p4@example.test', '{"name":"P4","role":"parent"}');

-- Rattachements initiaux faits par postgres (chemin de confiance).
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a'
  where user_id = '00000000-0000-4000-8000-0000000000a1';
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b'
  where user_id = '00000000-0000-4000-8000-0000000000b1';

-- Une tâche dans B, pour que CA-05 ne soit pas vide par construction.
insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
values ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000b1',
        'Tâche de B', '18:00', '00000000-0000-4000-8000-0000000000b1');

-- Garde-fous structurels attendus en revue.
select ok(
  not (select p.prosecdef from pg_proc p where p.oid = 'public.guard_profiles_family_id()'::regprocedure),
  'la fonction de garde est SECURITY INVOKER (sinon current_user vaudrait toujours le propriétaire)');
select ok(
  (select p.prosecdef and exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%')
     from pg_proc p where p.oid = 'public.join_family_by_invite_code(text)'::regprocedure),
  'la RPC d''adhésion est SECURITY DEFINER avec un search_path figé');
select isnt(
  (select pg_get_expr(pol.polwithcheck, pol.polrelid) from pg_policy pol
     where pol.polrelid = 'public.profiles'::regclass and pol.polname = 'Users can update their own profile'),
  null,
  'la politique UPDATE de profiles a un WITH CHECK');

-- CA-05 : avant adhésion, C1 (sans foyer) ne voit rien de B.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select is((select count(*) from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'CA-05 : un utilisateur sans foyer ne voit pas le foyer B');
select is((select count(*) from public.profiles where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'CA-05 : un utilisateur sans foyer ne voit aucun profil de B');
select is((select count(*) from public.task_templates where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'CA-05 : un utilisateur sans foyer ne voit aucune tâche de B');

-- CA-01 : PA (foyer A) ne peut pas passer dans B par mise à jour directe.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok(
  $$update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b'
    where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', 'family_change_forbidden',
  'CA-01 : mise à jour directe de family_id vers un autre foyer refusée');

-- CA-03 : PA ne peut pas vider son family_id lui-même.
select throws_ok(
  $$update public.profiles set family_id = null where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', 'family_change_forbidden',
  'CA-03 : passage de family_id à NULL refusé');

-- CA-11 : mises à jour légitimes (nom, avatar, PIN parental) toujours possibles.
select lives_ok(
  $$update public.profiles set name = 'Nouveau', avatar_url = '🦊', pin_code_hash = 'abc'
    where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  'CA-11 : mise à jour du nom, de l''avatar et du PIN autorisée');

-- CA-08 : PA, déjà dans A, ne peut pas rejoindre B même avec le bon code.
select throws_ok(
  $$select * from public.join_family_by_invite_code('bbbb2222')$$,
  'P0001', 'already_in_family',
  'CA-08 : un membre d''un foyer ne peut pas en rejoindre un autre');

-- CA-02 : P3 (sans foyer) ne peut pas se rattacher à B par mise à jour directe.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3","role":"authenticated"}', true);
select throws_ok(
  $$update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b'
    where user_id = '00000000-0000-4000-8000-0000000000d3'$$,
  '42501', 'family_change_forbidden',
  'CA-02 : un utilisateur sans foyer ne peut pas se rattacher par mise à jour directe');

-- CA-07 : code inconnu ou vide refusé.
select throws_ok(
  $$select * from public.join_family_by_invite_code('zzzz9999')$$,
  'P0001', 'invalid_invite_code',
  'CA-07 : code d''invitation inconnu refusé');
select throws_ok(
  $$select * from public.join_family_by_invite_code('')$$,
  'P0001', 'invalid_invite_code',
  'CA-07 : code d''invitation vide refusé');

reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'),
  'a0000000-0000-4000-8000-00000000000a'::uuid,
  'CA-01/CA-03/CA-08 : PA est toujours dans A');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3'),
  null::uuid,
  'CA-02/CA-07 : P3 est toujours sans foyer');
select is(
  (select row(name, avatar_url, pin_code_hash)::text from public.profiles
     where user_id = '00000000-0000-4000-8000-0000000000a1'),
  row('Nouveau', '🦊', 'abc')::text,
  'CA-11 : les valeurs sont enregistrées');

-- CA-10 : un appelant anonyme ne peut pas exécuter la RPC.
select ok(not has_function_privilege('anon', 'public.join_family_by_invite_code(text)', 'execute'),
  'CA-10 : anon n''a pas le droit EXECUTE sur la RPC');
set local role anon;
select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok(
  $$select * from public.join_family_by_invite_code('bbbb2222')$$,
  '42501', null,
  'CA-10 : appel anonyme de la RPC refusé');
reset role;

-- CA-06 : C1 rejoint B avec le bon code, saisi avec casse et espaces.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select results_eq(
  $$select joined_family_id, joined_family_name from public.join_family_by_invite_code('  BBBB2222 ')$$,
  $$values ('b0000000-0000-4000-8000-00000000000b'::uuid, 'Foyer B'::text)$$,
  'CA-06 : la RPC renvoie l''id et le nom du foyer B');
select is((select count(*) from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), 1::bigint,
  'CA-06 : après adhésion, C1 voit le foyer B');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c1'),
  'b0000000-0000-4000-8000-00000000000b'::uuid,
  'CA-06 : C1 est rattaché à B');

-- CA-09 : B (free) a déjà un enfant ; C2 est refusé par le quota.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c2","role":"authenticated"}', true);
select throws_like(
  $$select * from public.join_family_by_invite_code('bbbb2222')$$,
  '%Family member limit reached%',
  'CA-09 : le quota du plan reste appliqué lors d''une adhésion par la RPC');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c2'),
  null::uuid,
  'CA-09 : C2 est toujours sans foyer');

-- CA-13 : les chemins serveur de confiance ne sont pas bloqués.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d4","role":"authenticated"}', true);
select lives_ok($$select public.create_family_and_join('Foyer P4')$$,
  'CA-13 (a) : create_family_and_join fonctionne');
reset role;
select is(
  (select f.name from public.profiles p join public.families f on f.id = p.family_id
     where p.user_id = '00000000-0000-4000-8000-0000000000d4'),
  'Foyer P4',
  'CA-13 (a) : P4 est rattaché à son nouveau foyer');

set local role service_role;
select lives_ok(
  $$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a')$$,
  'CA-13 (b) : attach_child_to_family fonctionne pour service_role');
select lives_ok(
  $$update public.profiles set family_id = null where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  'CA-13 (c) : service_role peut détacher un profil (suppression de compte)');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c2'),
  'a0000000-0000-4000-8000-00000000000a'::uuid,
  'CA-13 (b) : C2 est rattaché à A');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'),
  null::uuid,
  'CA-13 (c) : PA est détaché');

-- CA-04 : un utilisateur ne peut pas insérer un profil déjà rattaché à un foyer.
delete from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3","role":"authenticated"}', true);
select throws_ok(
  $$insert into public.profiles (user_id, name, family_id)
    values ('00000000-0000-4000-8000-0000000000d3', 'x', 'b0000000-0000-4000-8000-00000000000b')$$,
  '42501', 'family_change_forbidden',
  'CA-04 : insertion d''un profil rattaché à un foyer refusée');
select lives_ok(
  $$insert into public.profiles (user_id, name) values ('00000000-0000-4000-8000-0000000000d3', 'x')$$,
  'CA-04 : insertion de son propre profil sans foyer toujours possible');
reset role;
select is((select count(*) from public.profiles
             where user_id = '00000000-0000-4000-8000-0000000000d3' and family_id is not null), 0::bigint,
  'CA-04 : aucun profil de P3 rattaché à B');
delete from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3';

-- CA-12 : PA ne peut pas réaffecter son profil à un autre user_id (ligne de P3 absente).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select throws_ok(
  $$update public.profiles set user_id = '00000000-0000-4000-8000-0000000000d3'
    where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', null,
  'CA-12 : réaffectation du profil à un autre user_id refusée par le WITH CHECK');
reset role;
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), 1::bigint,
  'CA-12 : le profil de PA est inchangé');
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3'), 0::bigint,
  'CA-12 : aucun profil créé pour P3');

select * from finish();
rollback;
