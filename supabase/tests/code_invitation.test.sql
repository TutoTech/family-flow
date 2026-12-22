-- Code d'invitation de foyer : droits de lookup_family_by_invite_code et format des nouveaux codes, sans casser
-- les codes existants. Données fictives, annulées en fin de transaction.
-- Foyers A (…0a, code « aaaa1111 », ancien format) et B (…0b) ; PA (…a1) parent et EA (…ea, « Léa ») enfant de A,
-- PB (…b1) parent de B ; sans foyer : parents P3 (…d3), P4 (…d4), P6 (…d6) et enfant E5 (…e5, « Noé »).
begin;
select plan(19);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'free'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', n, 'role', r)
from (values ('a1', 'PA', 'parent'), ('ea', 'Léa', 'child'), ('b1', 'PB', 'parent'), ('d3', 'P3', 'parent'),
  ('d4', 'P4', 'parent'), ('d6', 'P6', 'parent'), ('e5', 'Noé', 'child')) u(k, n, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a'
  where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000ea');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';

-- CA-03 : la fonction est conservée et reste utilisable par service_role.
select has_function('public', 'lookup_family_by_invite_code', array['text'], 'CA-03 : la fonction existe toujours');
select ok(has_function_privilege('service_role', 'public.lookup_family_by_invite_code(text)', 'execute'),
  'CA-03 : service_role peut l''exécuter');

-- CA-01 : aucun appel sans session.
select ok(not has_function_privilege('anon', 'public.lookup_family_by_invite_code(text)', 'execute'),
  'CA-01 : pas d''EXECUTE pour anon');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select * from public.lookup_family_by_invite_code('aaaa1111')$$, '42501', null,
  'CA-01 : appel anonyme refusé');

-- CA-05 : le code de A reste invisible sans session.
select is((select count(*) from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 0::bigint,
  'CA-05 : foyer A (et son code) invisible pour anon');

-- CA-07 : un enfant de A résout toujours son email de connexion avec l'ancien code, sans session.
select isnt(public.get_child_login_email('Léa', 'aaaa1111'), null, 'CA-07 : ancien code de 8 caractères accepté');
select is(public.get_child_login_email('Léa', 'aaaa1111'), 'ea@example.test', 'CA-07 : email de EA renvoyé');

-- CA-02 : aucun appel avec un compte connecté, membre ou non du foyer.
reset role;
select ok(not has_function_privilege('authenticated', 'public.lookup_family_by_invite_code(text)', 'execute'),
  'CA-02 : pas d''EXECUTE pour authenticated');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3"}', true);
select throws_ok($$select * from public.lookup_family_by_invite_code('aaaa1111')$$, '42501', null,
  'CA-02 : appel refusé pour un parent sans foyer');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select throws_ok($$select * from public.lookup_family_by_invite_code('aaaa1111')$$, '42501', null,
  'CA-02 : appel refusé pour un membre du foyer');

-- CA-05 : un parent d'un autre foyer ne voit pas le code de A.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1"}', true);
select is((select count(*) from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 0::bigint,
  'CA-05 : foyer A (et son code) invisible pour PB');

-- CA-06 : un nouveau foyer reçoit un code de 12 caractères hexadécimaux minuscules.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3"}', true);
select lives_ok($$select public.create_family_and_join('Foyer Neuf')$$, 'CA-06 : P3 crée un foyer');
reset role;
select matches((select invite_code from public.families where name = 'Foyer Neuf'), '^[0-9a-f]{12}$',
  'CA-06 : code de 12 caractères [0-9a-f]');
select matches((select column_default from information_schema.columns
    where table_schema = 'public' and table_name = 'families' and column_name = 'invite_code'),
  'gen_random_bytes\(6\)', 'CA-06 : défaut de colonne fondé sur gen_random_bytes(6)');

-- CA-08 : P4 rejoint le foyer neuf avec le code saisi en majuscules et entouré d'espaces. Le plan free n'admet
-- qu'un parent : on passe le foyer au plan family. guard_families_plan laisse passer cette écriture parce que
-- current_user vaut postgres sous reset role (la garde ne vise que anon et authenticated).
update public.families set plan = 'family' where name = 'Foyer Neuf';
select set_config('test.code', (select '  ' || upper(invite_code) || ' ' from public.families where name = 'Foyer Neuf'), true);
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d4"}', true);
select results_eq($$select joined_family_name from public.join_family_by_invite_code(current_setting('test.code'))$$,
  $$values ('Foyer Neuf'::text)$$, 'CA-08 : P4 rejoint le foyer neuf avec le code de 12 caractères');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d4'),
  (select id from public.families where name = 'Foyer Neuf'), 'CA-08 : P4 rattaché au foyer neuf');

-- CA-09 : un enfant du foyer neuf résout son email avec le code de 12 caractères en majuscules, sans session.
update public.profiles set family_id = (select id from public.families where name = 'Foyer Neuf')
  where user_id = '00000000-0000-4000-8000-0000000000e5';
select set_config('test.code_maj', (select upper(invite_code) from public.families where name = 'Foyer Neuf'), true);
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is(public.get_child_login_email('noé', current_setting('test.code_maj')), 'e5@example.test',
  'CA-09 : nouveau code de 12 caractères accepté à la connexion enfant');

-- CA-10 : un code inconnu de 12 caractères est refusé à l'adhésion.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d6"}', true);
select throws_ok($$select * from public.join_family_by_invite_code('000000000000')$$, 'P0001', 'invalid_invite_code',
  'CA-10 : code inconnu de 12 caractères refusé');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d6'), null::uuid,
  'CA-10 : P6 reste sans foyer');

select * from finish();
rollback;
