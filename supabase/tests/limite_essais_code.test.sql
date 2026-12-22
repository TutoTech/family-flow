-- Limitation des essais de code du foyer (WORK-539) : clé client, compteur partagé par les trois points d'entrée,
-- blocage de 15 minutes, droits, garde sur families.invite_code. Données fictives, annulées en fin de transaction.
-- Foyers A (…0a, « aaaa1111 ») et B (…0b, « bbbb2222 »), plan family ; PA (…a1) parent et EA (…ea, « Léa ») enfant
-- de A, PB (…b1) parent de B ; foyer C (…0c, « cccc3333 », plan free, déjà plein pour les parents) et son parent
-- PC (…c1) ; parents sans foyer P3 (…d3), P4 (…d4), P5 (…d5), P6 (…d6), P7 (…d7).
-- now() est figé dans la transaction : le passage du temps est simulé en modifiant private.invite_code_attempts.
-- Chaque critère utilise sa propre adresse de documentation (203.0.113.0/24) pour ne pas dépendre des autres.
begin;
select plan(64);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'family'),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333', 'free');
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', n, 'role', r)
from (values ('a1', 'PA', 'parent'), ('ea', 'Léa', 'child'), ('b1', 'PB', 'parent'), ('d3', 'P3', 'parent'),
  ('d4', 'P4', 'parent'), ('d5', 'P5', 'parent'), ('d6', 'P6', 'parent'), ('d7', 'P7', 'parent'),
  ('c1', 'PC', 'parent')) u(k, n, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a'
  where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000ea');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = '00000000-0000-4000-8000-0000000000b1';
update public.profiles set family_id = 'c0000000-0000-4000-8000-00000000000c' where user_id = '00000000-0000-4000-8000-0000000000c1';

-- Nombre d'échecs de la fenêtre en cours pour une clé (lu sous le rôle propriétaire).
create function pg_temp.echecs(_cle text) returns integer language sql stable as $f$
  select failures from private.invite_code_attempts where client_key = _cle
$f$;

-- ── Clé client (CA-01 à CA-04) ───────────────────────────────────────────────────────────────────────────────
select is(private.invite_attempt_client_key('198.51.100.99, 203.0.113.10, 172.18.0.5'), '203.0.113.10',
  'CA-01 : adresse publique la plus à droite retenue, malgré une fausse adresse à gauche');
select is(private.invite_attempt_client_key('10.0.0.7, 172.18.0.5'), '10.0.0.7',
  'CA-02 : sans adresse publique, adresse la plus à gauche');
select is(private.invite_attempt_client_key('2001:db8:1:2:aaaa::1'), '2001:db8:1:2::/64', 'CA-03 : IPv6 regroupée par /64 (1)');
select is(private.invite_attempt_client_key('2001:db8:1:2:bbbb::9'), '2001:db8:1:2::/64', 'CA-03 : IPv6 regroupée par /64 (2)');
select is(private.invite_attempt_client_key(null), 'inconnue', 'CA-04 : en-tête absent');
select is(private.invite_attempt_client_key(''), 'inconnue', 'CA-04 : en-tête vide');
select is(private.invite_attempt_client_key('abc, , 1.2.3.4:80'), 'inconnue', 'CA-04 : en-tête illisible');

-- ── Connexion enfant (CA-05 à CA-11) ─────────────────────────────────────────────────────────────────────────
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);

-- CA-05 : 10 échecs passent (NULL), le 11e est refusé.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.5"}', true);
do $$ begin for i in 1..9 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;
select is(public.get_child_login_email('Personne', 'zzzzzzzzzzzz'), null, 'CA-05 : le 10e essai raté répond encore NULL');
select throws_ok($$select public.get_child_login_email('Personne', 'zzzzzzzzzzzz')$$, 'P0001', 'too_many_attempts',
  'CA-05 : le 11e essai raté est refusé');

-- CA-06 : adresse bloquée refusée même avec le bon prénom et le bon code.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.6"}', true);
do $$ begin for i in 1..10 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;
select throws_ok($$select public.get_child_login_email('Léa', 'aaaa1111')$$, 'P0001', 'too_many_attempts',
  'CA-06 : bon prénom et bon code refusés pendant le blocage');

-- CA-07 : une autre adresse n'est pas bloquée.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.7"}', true);
select is(public.get_child_login_email('Léa', 'aaaa1111'), 'ea@example.test', 'CA-07 : une autre adresse se connecte');

-- CA-08 : les connexions réussies ne comptent pas et ne remettent pas le compteur à zéro.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.8"}', true);
do $$ begin
  for i in 1..20 loop perform public.get_child_login_email('Léa', 'aaaa1111'); end loop;
  for i in 1..9 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop;
end $$;
select is(public.get_child_login_email('Léa', 'aaaa1111'), 'ea@example.test', 'CA-08 : 20 succès et 9 échecs : pas de blocage');

-- CA-09 : prénom inconnu avec un bon code.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.9"}', true);
select is(public.get_child_login_email('Inconnu', 'aaaa1111'), null, 'CA-09 : prénom inconnu avec un bon code : NULL');

-- CA-10 : préparation du blocage.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.10"}', true);
do $$ begin for i in 1..10 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;
select throws_ok($$select public.get_child_login_email('Léa', 'aaaa1111')$$, 'P0001', 'too_many_attempts',
  'CA-10 : adresse bloquée avant l''expiration');

-- CA-11 : préparation, 9 échecs.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.11"}', true);
do $$ begin for i in 1..9 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;

reset role;
select is(pg_temp.echecs('203.0.113.8'), 9, 'CA-08 : compteur à 9 après 20 succès et 9 échecs');
select is(pg_temp.echecs('203.0.113.9'), 1, 'CA-09 : prénom inconnu compté comme un essai raté');
-- 15 minutes plus tard pour 203.0.113.10 ; fenêtre de plus de 15 minutes pour 203.0.113.11.
update private.invite_code_attempts set blocked_until = now() - interval '1 second', expires_at = now() + interval '1 minute'
  where client_key = '203.0.113.10';
update private.invite_code_attempts set window_started_at = now() - interval '16 minutes' where client_key = '203.0.113.11';

set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.10"}', true);
select is(public.get_child_login_email('Léa', 'aaaa1111'), 'ea@example.test', 'CA-10 : le blocage se lève après 15 minutes');
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.11"}', true);
do $$ begin for i in 1..2 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;
select is(public.get_child_login_email('Personne', 'zzzzzzzzzzzz'), null,
  'CA-11 : des échecs espacés de plus de 15 minutes ne bloquent pas');
reset role;
select is(pg_temp.echecs('203.0.113.11'), 3, 'CA-11 : nouvelle fenêtre à 3 échecs');

-- ── Adhésion d'un parent (CA-12 à CA-16), par join_family_with_code (RPC appelée par le front) ─────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d3"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.12"}', true);
select is(public.join_family_with_code('zzzzzzzzzzzz'), null::jsonb, 'CA-12 : code inconnu : NULL');

select set_config('request.headers', '{"x-forwarded-for":"203.0.113.13"}', true);
do $$ begin for i in 1..10 loop perform public.join_family_with_code('zzzzzzzzzzzz'); end loop; end $$;
select throws_ok($$select public.join_family_with_code('bbbb2222')$$, 'P0001', 'too_many_attempts',
  'CA-13 : après 10 échecs, même le bon code est refusé');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.14"}', true);
select throws_ok($$select public.join_family_with_code('zzzzzzzzzzzz')$$, 'P0001', 'already_in_family',
  'CA-14 : un parent déjà rattaché reçoit already_in_family quel que soit le code');

select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d4"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.15"}', true);
select is(public.join_family_with_code('  BBBB2222 '),
  jsonb_build_object('joined_family_id', 'b0000000-0000-4000-8000-00000000000b', 'joined_family_name', 'Foyer B'),
  'CA-15 : un bon code fonctionne depuis une adresse non bloquée');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3'), null::uuid,
  'CA-12 : P3 toujours sans foyer');
select is(pg_temp.echecs('203.0.113.12'), 1, 'CA-12 : essai compté');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d3'), null::uuid,
  'CA-13 : P3 n''a pas rejoint B');
select is((select count(*) from private.invite_code_attempts where client_key = '203.0.113.14'), 0::bigint,
  'CA-14 : aucun essai compté pour un parent déjà rattaché');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d4'),
  'b0000000-0000-4000-8000-00000000000b'::uuid, 'CA-15 : P4 a rejoint B');

-- CA-16 : foyer A en cours de suppression.
update public.families set deletion_started_at = now() where id = 'a0000000-0000-4000-8000-00000000000a';
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d5"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.16"}', true);
select is(public.join_family_with_code('aaaa1111'), null::jsonb, 'CA-16 : foyer en cours de suppression : NULL');
reset role;
select is(pg_temp.echecs('203.0.113.16'), 1, 'CA-16 : essai compté');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d5'), null::uuid,
  'CA-16 : P5 toujours sans foyer');
update public.families set deletion_started_at = null where id = 'a0000000-0000-4000-8000-00000000000a';

-- ── Adhésion : la forme de la réponse ne dépend pas du code (CA-44) ─────────────────────────────────────────
-- Sinon un client pourrait faire annuler la transaction par PostgREST selon la réponse (« objet unique »,
-- filtres, max-affected) et apprendre si un code est bon sans que l'essai raté soit compté.
select ok((select prorettype = 'jsonb'::regtype and not proretset and prosecdef from pg_proc
  where oid = 'public.join_family_with_code(text)'::regprocedure),
  'CA-44 : join_family_with_code est scalaire (une seule ligne, aucun filtre possible) et SECURITY DEFINER');
select ok(not has_function_privilege('anon', 'public.join_family_with_code(text)', 'execute'), 'CA-44 : pas d''EXECUTE pour anon');
select ok(has_function_privilege('authenticated', 'public.join_family_with_code(text)', 'execute'),
  'CA-44 : EXECUTE pour authenticated');
-- L'ancienne RPC (front N-1) ne renvoie jamais de ligne, avec un mauvais comme avec un bon code.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d6"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.44"}', true);
select is_empty($$select * from public.join_family_by_invite_code('zzzzzzzzzzzz')$$,
  'CA-44 : ancienne RPC, code inconnu : aucune ligne');
select is_empty($$select * from public.join_family_by_invite_code('aaaa1111')$$,
  'CA-44 : ancienne RPC, bon code : aucune ligne non plus');
reset role;
select is(pg_temp.echecs('203.0.113.44'), 1, 'CA-44 : ancienne RPC : essai raté compté');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d6'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-44 : ancienne RPC : le bon code rattache toujours (front N-1)');
-- Aucun refus lié au code non plus : le code d'un foyer plein (C, free, un parent) répond comme un code inconnu.
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d7"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.46"}', true);
select throws_like($$select public.join_family_with_code('cccc3333')$$, '%Family member limit reached%',
  'CA-44 : préparation, la nouvelle RPC refuse bien le foyer plein (quota)');
select is_empty($$select * from public.join_family_by_invite_code('cccc3333')$$,
  'CA-44 : ancienne RPC, foyer plein : aucune ligne et aucune erreur, comme un code inconnu');
-- Les refus indépendants du code restent visibles : blocage (adresse de CA-13) et compte déjà rattaché.
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.13"}', true);
select throws_ok($$select * from public.join_family_by_invite_code('bbbb2222')$$, 'P0001', 'too_many_attempts',
  'CA-44 : ancienne RPC : too_many_attempts relancé');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select throws_ok($$select * from public.join_family_by_invite_code('zzzzzzzzzzzz')$$, 'P0001', 'already_in_family',
  'CA-44 : ancienne RPC : already_in_family relancé');
reset role;
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d7'), null::uuid,
  'CA-44 : ancienne RPC, foyer plein : P7 toujours sans foyer');

-- ── Inscription d'un enfant (CA-17 à CA-20) ──────────────────────────────────────────────────────────────────
select ok(not has_function_privilege('anon', 'public.find_family_for_child_signup(text, text)', 'execute'),
  'CA-17 : pas d''EXECUTE pour anon');
select ok(not has_function_privilege('authenticated', 'public.find_family_for_child_signup(text, text)', 'execute'),
  'CA-17 : pas d''EXECUTE pour authenticated');
select ok(has_function_privilege('service_role', 'public.find_family_for_child_signup(text, text)', 'execute'),
  'CA-17 : EXECUTE pour service_role');

set local role service_role;
select results_eq($$select * from public.find_family_for_child_signup('AAAA1111', '203.0.113.18')$$,
  $$values ('a0000000-0000-4000-8000-00000000000a'::uuid, 'Foyer A'::text, 'family'::text)$$,
  'CA-18 : un bon code renvoie l''identifiant, le nom et le plan du foyer');
select is_empty($$select * from public.find_family_for_child_signup('zzzzzzzzzzzz', '198.51.100.1, 203.0.113.19, 172.18.0.5')$$,
  'CA-19 : code inconnu : aucune ligne');
do $$ begin for i in 1..10 loop perform public.find_family_for_child_signup('zzzzzzzzzzzz', '203.0.113.20'); end loop; end $$;
select throws_ok($$select * from public.find_family_for_child_signup('aaaa1111', '203.0.113.20')$$, 'P0001', 'too_many_attempts',
  'CA-20 : après 10 échecs, même le bon code est refusé');
reset role;
select is(pg_temp.echecs('203.0.113.19'), 1, 'CA-19 : essai compté sur l''adresse publique la plus à droite');

-- ── Compteur commun aux trois points d'entrée (CA-21) ────────────────────────────────────────────────────────
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.21"}', true);
do $$ begin for i in 1..4 loop perform public.get_child_login_email('Personne', 'zzzzzzzzzzzz'); end loop; end $$;
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d5"}', true);
do $$ begin for i in 1..3 loop perform public.join_family_with_code('zzzzzzzzzzzz'); end loop; end $$;
set local role service_role;
do $$ begin for i in 1..3 loop perform public.find_family_for_child_signup('zzzzzzzzzzzz', '203.0.113.21'); end loop; end $$;
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.get_child_login_email('Léa', 'aaaa1111')$$, 'P0001', 'too_many_attempts',
  'CA-21 : blocage après 10 échecs cumulés sur les trois points d''entrée');

-- ── Aucun accès client aux compteurs (CA-22) ─────────────────────────────────────────────────────────────────
select throws_ok($$select * from private.invite_code_attempts$$, '42501', null, 'CA-22 : anon ne lit pas les compteurs');
select throws_ok($$select private.invite_attempt_fail('x')$$, '42501', null, 'CA-22 : anon n''appelle pas invite_attempt_fail');
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1"}', true);
select throws_ok($$select * from private.invite_code_attempts$$, '42501', null, 'CA-22 : authenticated ne lit pas les compteurs');
select throws_ok($$select private.invite_attempt_fail('x')$$, '42501', null,
  'CA-22 : authenticated n''appelle pas invite_attempt_fail');
reset role;
select ok((select relrowsecurity from pg_class where oid = 'private.invite_code_attempts'::regclass), 'CA-22 : RLS activée');

-- ── Garde sur families.invite_code (CA-23 à CA-25) ───────────────────────────────────────────────────────────
-- La politique « Parents can update their family » exige une preuve PIN récente dans son WITH CHECK (WORK-490).
-- Le déclencheur BEFORE s'exécute avant ce contrôle : sans preuve, un changement de nom échoue sur la RLS, mais un
-- changement de code échoue sur la garde ; avec preuve, le nom passe et le code reste refusé.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-pa"}', true);
select throws_ok($$update public.families set name = 'Foyer A2' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'new row violates row-level security policy for table "families"',
  'CA-23 : témoin, sans preuve PIN le WITH CHECK refuse un changement de nom');
select throws_ok($$update public.families set invite_code = 'zz' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'invite_code_forbidden', 'CA-23 : un parent ne modifie pas directement le code de son foyer');
select throws_ok($$update public.families set invite_code = 'bbbb2222' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'invite_code_forbidden', 'CA-24 : le code d''un autre foyer renvoie 42501, pas 23505');
reset role;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
  values ('00000000-0000-4000-8000-0000000000a1', 's-pa', now());
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-pa"}', true);
select lives_ok($$update public.families set name = 'Foyer A' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'CA-23 : témoin, avec preuve PIN le parent modifie le nom de son foyer');
select throws_ok($$update public.families set invite_code = 'zz' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'invite_code_forbidden', 'CA-23 : avec preuve PIN, le code reste refusé');
reset role;
select is((select invite_code from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 'aaaa1111',
  'CA-23 : code de A inchangé');
select lives_ok($$update public.families set invite_code = 'cccc3333cccc' where id = 'b0000000-0000-4000-8000-00000000000b'$$,
  'CA-25 : le propriétaire (fonction serveur) change le code');
select lives_ok($$update public.families set invite_code = 'bbbb2222' where id = 'b0000000-0000-4000-8000-00000000000b'$$,
  'CA-25 : le propriétaire remet le code');

select * from finish();
rollback;
