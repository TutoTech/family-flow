-- Renouvellement du code du foyer par un parent avec preuve PIN (WORK-583). Données fictives, annulées en fin de
-- transaction. Chaque description commence par le critère de la spec.
-- Foyers A (…0a, « aaaa1111 ») et B (…0b, « bbbb2222 »), plan family (2 parents au plus : A est plein côté parents).
-- PA (…a1) et PA2 (…a2) parents de A, EA (…ea, « Léa ») enfant de A ; PB (…b1) parent de B ; P3 (…d3) parent sans
-- foyer ; E3 (…e3, « Noé ») et E4 (…e4, « Tom ») enfants sans foyer.
-- Les critères s'exécutent dans l'ordre des numéros : CA-03 à CA-07 utilisent le code obtenu en CA-01.
begin;
select plan(50);

-- Une seule adresse simulée : 3 essais ratés dans ce fichier (CA-03, CA-05, CA-22), sous la limite de 10.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.83"}', true);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'family');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', n, 'role', r)
from (values ('a1', 'PA', 'parent'), ('a2', 'PA2', 'parent'), ('ea', 'Léa', 'child'), ('b1', 'PB', 'parent'),
  ('d3', 'P3', 'parent'), ('e3', 'Noé', 'child'), ('e4', 'Tom', 'child')) u(k, n, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2',
   '00000000-0000-4000-8000-0000000000ea');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b'
  where user_id = '00000000-0000-4000-8000-0000000000b1';

-- Claims JWT d'un utilisateur fictif, avec un identifiant de session facultatif.
create function pg_temp.jwt(_u text, _s text default null) returns text language sql as $f$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-0000000000' || _u, 'role', 'authenticated', 'session_id', _s)::text, true)
$f$;
-- Preuve PIN d'une session, posée en postgres (âge facultatif).
create function pg_temp.preuve(_u text, _s text, _age interval default interval '0') returns void language sql security definer as $f$
  insert into private.parent_pin_proofs (user_id, session_id, verified_at)
  values (('00000000-0000-4000-8000-0000000000' || _u)::uuid, _s, now() - _age)
  on conflict (user_id, session_id) do update set verified_at = excluded.verified_at
$f$;
create function pg_temp.sans_preuve(_u text) returns void language sql security definer as $f$
  delete from private.parent_pin_proofs where user_id = ('00000000-0000-4000-8000-0000000000' || _u)::uuid
$f$;
-- Code actuel d'un foyer, lu en postgres.
create function pg_temp.code(_f uuid) returns text language sql security definer as $f$
  select invite_code from public.families where id = _f
$f$;
-- Mémorise le code actuel d'un foyer avant un appel, pour vérifier ensuite qu'il n'a pas changé.
create function pg_temp.memo(_f uuid) returns text language sql security definer as $f$
  select set_config('test.avant_' || left(_f::text, 1), pg_temp.code(_f), true)
$f$;
create function pg_temp.avant(_f uuid) returns text language sql as $f$
  select current_setting('test.avant_' || left(_f::text, 1))
$f$;

-- Codes renvoyés par la RPC, par étiquette.
create temp table nouveau (k text primary key, code text);
grant select, insert on nouveau to authenticated, anon;

-- ── Renouvellement réussi et effets (CA-01 à CA-07) ─────────────────────────────────────────────────────────
select pg_temp.preuve('a1', 's1');
set local role authenticated; select pg_temp.jwt('a1', 's1');
insert into nouveau select 'ca01', public.regenerate_family_invite_code();
reset role;

select matches((select code from nouveau where k = 'ca01'), '^[0-9a-f]{12}$', 'CA-01 : nouveau code de 12 caractères hexadécimaux');
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), (select code from nouveau where k = 'ca01'),
  'CA-01 : nouveau code enregistré pour le foyer A');
select isnt((select code from nouveau where k = 'ca01'), 'aaaa1111', 'CA-02 : le nouveau code diffère de l''ancien');

set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(public.get_child_login_email('Léa', 'aaaa1111'), null, 'CA-03 : l''ancien code ne connecte plus l''enfant');
select is(public.get_child_login_email('Léa', (select code from nouveau where k = 'ca01')), 'ea@example.test',
  'CA-04 : le nouveau code connecte l''enfant');
reset role;

set local role authenticated; select pg_temp.jwt('e3', 's1');
select is(public.join_family_with_code('aaaa1111'), null::jsonb, 'CA-05 : ancien code refusé (NULL)');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000e3'), null::uuid,
  'CA-05 : E3 toujours sans foyer');

set local role authenticated; select pg_temp.jwt('e4', 's1');
select is(public.join_family_with_code((select code from nouveau where k = 'ca01')),
  jsonb_build_object('joined_family_id', 'a0000000-0000-4000-8000-00000000000a'::uuid, 'joined_family_name', 'Foyer A'),
  'CA-06 : nouveau code accepté');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000e4'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-06 : E4 rattaché au foyer A');

select is((select count(*) from public.profiles where family_id = 'a0000000-0000-4000-8000-00000000000a'
  and user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2',
                  '00000000-0000-4000-8000-0000000000ea')), 3::bigint,
  'CA-07 : PA, PA2 et EA restent rattachés au foyer A');

-- ── Preuve PIN exigée (CA-08 à CA-11) ───────────────────────────────────────────────────────────────────────
select pg_temp.memo('a0000000-0000-4000-8000-00000000000a');

select pg_temp.sans_preuve('a1');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'pin_proof_required',
  'CA-08 : sans preuve PIN, refus pin_proof_required');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-08 : code inchangé');

select pg_temp.preuve('a1', 's1', interval '6 minutes');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'pin_proof_required',
  'CA-09 : preuve PIN de plus de 5 minutes refusée');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-09 : code inchangé');

select pg_temp.preuve('a1', 's1');
set local role authenticated; select pg_temp.jwt('a1', 's2');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'pin_proof_required',
  'CA-10 : preuve PIN d''une autre session refusée');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-10 : code inchangé');

select pg_temp.preuve('a1', 's1');
insert into private.child_mode_sessions (parent_user_id, session_id, child_user_id) values
  ('00000000-0000-4000-8000-0000000000a1', 's1', '00000000-0000-4000-8000-0000000000ea');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'pin_proof_required',
  'CA-11 : refus en mode enfant sur l''appareil du parent');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-11 : code inchangé');
delete from private.child_mode_sessions where parent_user_id = '00000000-0000-4000-8000-0000000000a1';

-- ── Appelants refusés et isolation par foyer (CA-12 à CA-16) ───────────────────────────────────────────────
set local role authenticated; select pg_temp.jwt('ea', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'forbidden',
  'CA-12 : un compte enfant est refusé');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-12 : code inchangé');

select ok(not has_function_privilege('anon', 'public.regenerate_family_invite_code()', 'execute'),
  'CA-13 : anon n''a pas le droit EXECUTE');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', null, 'CA-13 : appel anonyme refusé');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-13 : code inchangé');

select pg_temp.preuve('d3', 's1');
set local role authenticated; select pg_temp.jwt('d3', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, '42501', 'forbidden',
  'CA-14 : un parent sans foyer est refusé');
reset role;

select pg_temp.memo('b0000000-0000-4000-8000-00000000000b');
select pg_temp.preuve('b1', 's1');
set local role authenticated; select pg_temp.jwt('b1', 's1');
insert into nouveau select 'ca15', public.regenerate_family_invite_code();
reset role;
select matches(pg_temp.code('b0000000-0000-4000-8000-00000000000b'), '^[0-9a-f]{12}$', 'CA-15 : nouveau code de 12 caractères pour B');
select isnt(pg_temp.code('b0000000-0000-4000-8000-00000000000b'), pg_temp.avant('b0000000-0000-4000-8000-00000000000b'),
  'CA-15 : le code de B a changé');
select is(pg_temp.code('b0000000-0000-4000-8000-00000000000b'), (select code from nouveau where k = 'ca15'),
  'CA-15 : code renvoyé = code enregistré pour B');
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-15 : le code de A est identique');

select pg_temp.preuve('a2', 's1');
set local role authenticated; select pg_temp.jwt('a2', 's1');
select lives_ok($$insert into nouveau select 'ca16', public.regenerate_family_invite_code()$$,
  'CA-16 : le second parent renouvelle le code avec sa propre preuve');
reset role;
select matches((select code from nouveau where k = 'ca16'), '^[0-9a-f]{12}$', 'CA-16 : nouveau code de 12 caractères');
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), (select code from nouveau where k = 'ca16'),
  'CA-16 : code enregistré pour A');
select isnt((select code from nouveau where k = 'ca16'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-16 : le code de A a changé');

-- ── Foyer en cours de suppression (CA-17) ──────────────────────────────────────────────────────────────────
select pg_temp.memo('a0000000-0000-4000-8000-00000000000a');
update public.families set deletion_started_at = now() where id = 'a0000000-0000-4000-8000-00000000000a';
select pg_temp.preuve('a1', 's1');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, 'P0001', 'deletion_in_progress',
  'CA-17 : un foyer en cours de suppression ne change plus de code');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-17 : code inchangé');
update public.families set deletion_started_at = null where id = 'a0000000-0000-4000-8000-00000000000a';

-- ── Collisions (CA-18, CA-19) ──────────────────────────────────────────────────────────────────────────────
-- Tirages simulés : la fonction de tirage est remplacée dans la transaction. Le rang du tirage vient d'une séquence,
-- qui n'est pas annulée par le point de sauvegarde de throws_ok : elle compte donc les tirages même après un échec.
create table private.zz_tirages_test (rang integer primary key, code text not null);
create sequence private.zz_tirages_seq;
create or replace function private.new_family_invite_code() returns text language plpgsql volatile
set search_path = pg_catalog, pg_temp as $f$
declare _rang bigint := nextval('private.zz_tirages_seq');
begin
  return (select t.code from private.zz_tirages_test t where t.rang = _rang);
end $f$;

select pg_temp.memo('b0000000-0000-4000-8000-00000000000b');
insert into private.zz_tirages_test values (1, pg_temp.code('b0000000-0000-4000-8000-00000000000b')), (2, 'cccc3333cccc');
select setval('private.zz_tirages_seq', 1, false);
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is(public.regenerate_family_invite_code(), 'cccc3333cccc', 'CA-18 : une collision entraîne un nouveau tirage');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), 'cccc3333cccc', 'CA-18 : second tirage enregistré pour A');
select is(pg_temp.code('b0000000-0000-4000-8000-00000000000b'), pg_temp.avant('b0000000-0000-4000-8000-00000000000b'),
  'CA-18 : le code de B est inchangé');

select pg_temp.memo('a0000000-0000-4000-8000-00000000000a');
truncate private.zz_tirages_test;
-- Cinq fois le code de B, puis un code libre : un sixième tirage réussirait.
insert into private.zz_tirages_test select g, pg_temp.code('b0000000-0000-4000-8000-00000000000b') from generate_series(1, 5) g;
insert into private.zz_tirages_test values (6, 'ffff6666ffff');
select setval('private.zz_tirages_seq', 1, false);
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$select public.regenerate_family_invite_code()$$, 'P0001', 'invite_code_generation_failed',
  'CA-19 : après 5 collisions, échec franc');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-19 : le code de A est inchangé');
select is(pg_temp.code('b0000000-0000-4000-8000-00000000000b'), pg_temp.avant('b0000000-0000-4000-8000-00000000000b'),
  'CA-19 : le code de B est inchangé');
select is((select last_value from private.zz_tirages_seq), 5::bigint, 'CA-19 : exactement 5 tirages');

-- Retour au tirage réel pour la suite.
create or replace function private.new_family_invite_code() returns text language sql volatile
set search_path = pg_catalog, pg_temp as $f$
  select encode(extensions.gen_random_bytes(6), 'hex')
$f$;

-- ── Écriture directe, droits (CA-20, CA-21) ────────────────────────────────────────────────────────────────
select pg_temp.memo('a0000000-0000-4000-8000-00000000000a');
select pg_temp.preuve('a1', 's1');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$update public.families set invite_code = 'zzzz9999zzzz' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'invite_code_forbidden', 'CA-20 : écriture directe du code refusée, même avec une preuve PIN');
reset role;
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), pg_temp.avant('a0000000-0000-4000-8000-00000000000a'),
  'CA-20 : code inchangé');

select ok(has_function_privilege('authenticated', 'public.regenerate_family_invite_code()', 'execute'),
  'CA-21 : authenticated peut appeler la RPC');
select ok(not has_function_privilege('authenticated', 'private.new_family_invite_code()', 'execute')
  and not has_function_privilege('anon', 'private.new_family_invite_code()', 'execute'),
  'CA-21 : le tirage n''est pas appelable par un client');
select ok((select prosecdef and 'search_path=public, pg_temp' = any(proconfig) from pg_proc
  where oid = 'public.regenerate_family_invite_code()'::regprocedure),
  'CA-21 : SECURITY DEFINER et search_path figé');

-- ── Deux renouvellements successifs (CA-22) ────────────────────────────────────────────────────────────────
set local role authenticated; select pg_temp.jwt('a1', 's1');
insert into nouveau select 'c1', public.regenerate_family_invite_code();
insert into nouveau select 'c2', public.regenerate_family_invite_code();
reset role;
select isnt((select code from nouveau where k = 'c1'), (select code from nouveau where k = 'c2'),
  'CA-22 : les deux codes diffèrent');
select is(pg_temp.code('a0000000-0000-4000-8000-00000000000a'), (select code from nouveau where k = 'c2'),
  'CA-22 : seul le dernier code est enregistré');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(public.get_child_login_email('Léa', (select code from nouveau where k = 'c1')), null,
  'CA-22 : le code précédent ne connecte plus l''enfant');
select is(public.get_child_login_email('Léa', (select code from nouveau where k = 'c2')), 'ea@example.test',
  'CA-22 : le dernier code connecte l''enfant');
reset role;

select * from finish();
rollback;
