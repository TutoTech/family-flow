-- Changement de profil : vérification du code PIN côté serveur, preuve PIN récente et mode enfant.
-- Données fictives, annulées en fin de transaction. Chaque description commence par le nom du test de la spec.
-- Foyers A (…0a) et B (…0b), au plan « family ». PA (…a1) et PA2 (…a2) parents de A, CA (…c1) et CA2 (…c2) enfants
-- de A ; PB (…b1) parent de B, CB (…d1) enfant de B ; E1 (…e1) et E2 (…e2) enfants inscrits, sans foyer.
begin;
select plan(233);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'family');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('a2', 'parent'), ('c1', 'child'), ('c2', 'child'), ('b1', 'parent'), ('d1', 'child'),
  ('e1', 'child'), ('e2', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2',
   '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Modèles non obligatoires à 10 points : …71, …74 à …76 pour CA, …72 et …77 pour CA2, …73 pour CB (foyer B).
-- Une instance par modèle et par jour (index unique idx_task_instances_template_date_unique).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, is_obligatory, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle CA', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', 'Modèle CA2', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle CB', '18:00', 10, false, '00000000-0000-4000-8000-0000000000b1'),
  ('70000000-0000-4000-8000-000000000074', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle CA bis', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000075', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle CA ter', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000076', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle CA quater', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000077', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', 'Modèle CA2 bis', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1');
insert into public.family_settings (family_id, auto_validate_after_midnight, timezone) values
  ('a0000000-0000-4000-8000-00000000000a', true, 'Europe/Paris'),
  ('b0000000-0000-4000-8000-00000000000b', false, 'Europe/Paris')
on conflict (family_id) do update set auto_validate_after_midnight = excluded.auto_validate_after_midnight, timezone = 'Europe/Paris';
-- Seules les instances ci-dessous comptent : les modèles d'exemple semés à l'inscription n'en ont pas encore.
delete from public.task_instances where family_id in ('a0000000-0000-4000-8000-00000000000a', 'b0000000-0000-4000-8000-00000000000b');
-- Instances du jour local : …c1x pour CA, …c2x pour CA2, …d1x pour CB.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status)
select ('a5000000-0000-4000-8000-000000000' || k)::uuid, t::uuid, f::uuid, ('00000000-0000-4000-8000-0000000000' || u)::uuid,
  (now() at time zone 'Europe/Paris')::date, now() + interval '1 day', 'pending'
from (values
  ('c11', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', 'c1'),
  ('c12', '70000000-0000-4000-8000-000000000074', 'a0000000-0000-4000-8000-00000000000a', 'c1'),
  ('c13', '70000000-0000-4000-8000-000000000075', 'a0000000-0000-4000-8000-00000000000a', 'c1'),
  ('c14', '70000000-0000-4000-8000-000000000076', 'a0000000-0000-4000-8000-00000000000a', 'c1'),
  ('c21', '70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', 'c2'),
  ('c22', '70000000-0000-4000-8000-000000000077', 'a0000000-0000-4000-8000-00000000000a', 'c2'),
  ('d11', '70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b', 'd1')
) i(k, t, f, u);
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000fa', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 10),
  ('f0000000-0000-4000-8000-0000000000fb', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10);
insert into public.savings_goals (id, child_id, family_id, title, target_amount) values
  ('90000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Objectif CA', 10),
  ('90000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a', 'Objectif CA2', 10),
  ('90000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000d1', 'b0000000-0000-4000-8000-00000000000b', 'Objectif CB', 10);
update public.child_stats set current_points = 100, total_points_earned = 0
  where child_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000d1');

-- Claims JWT d'un utilisateur fictif, avec un identifiant de session facultatif.
create function pg_temp.jwt(_u text, _s text default null) returns text language sql as $f$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-0000000000' || _u, 'role', 'authenticated', 'session_id', _s)::text, true)
$f$;
-- Nombre de lignes touchées, ou -1 si la base refuse (42501).
create function pg_temp.try_exec(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
exception when insufficient_privilege then
  return -1;
end $f$;
create function pg_temp.pin_row(_u text) returns private.parent_pins language sql security definer as $f$
  select * from private.parent_pins where user_id = ('00000000-0000-4000-8000-0000000000' || _u)::uuid
$f$;
-- Preuve PIN d'une session, posée ou relue en postgres (âge facultatif).
create function pg_temp.preuve(_u text, _s text, _age interval default interval '0') returns void language sql security definer as $f$
  insert into private.parent_pin_proofs (user_id, session_id, verified_at)
  values (('00000000-0000-4000-8000-0000000000' || _u)::uuid, _s, now() - _age)
  on conflict (user_id, session_id) do update set verified_at = excluded.verified_at
$f$;
create function pg_temp.sans_preuve(_u text) returns void language sql security definer as $f$
  delete from private.parent_pin_proofs where user_id = ('00000000-0000-4000-8000-0000000000' || _u)::uuid
$f$;
create function pg_temp.preuve_le(_u text, _s text) returns timestamptz language sql security definer as $f$
  select verified_at from private.parent_pin_proofs
  where user_id = ('00000000-0000-4000-8000-0000000000' || _u)::uuid and session_id = _s
$f$;
create function pg_temp.statut(_k text) returns text language sql security definer as $f$
  select status::text from public.task_instances where id = ('a5000000-0000-4000-8000-000000000' || _k)::uuid
$f$;
create function pg_temp.nb_taches(_u text) returns bigint language sql security definer as $f$
  select count(*) from public.task_instances where assigned_to_user_id = ('00000000-0000-4000-8000-0000000000' || _u)::uuid
$f$;
create function pg_temp.titre_objectif(_u text) returns text language sql security definer as $f$
  select title from public.savings_goals where id = ('90000000-0000-4000-8000-0000000000' || _u)::uuid
$f$;

-- ---------------------------------------------------------------------------------------------------------------
-- test_select_pin_hash_refuse (CA-01) et test_update_pin_hash_refuse (CA-19)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('c1');
select throws_ok($$select pin_code_hash from public.profiles$$, '42501', null,
  'test_select_pin_hash_refuse (CA-01) : un enfant ne lit pas pin_code_hash');
select is((select count(*) from public.profiles where family_id = 'a0000000-0000-4000-8000-00000000000a' and name is not null and user_id is not null),
  4::bigint, 'test_select_pin_hash_refuse (CA-01) : id, user_id, name, avatar_url restent lisibles pour le foyer');
select pg_temp.jwt('a1');
select throws_ok($$select pin_code_hash from public.profiles where user_id = auth.uid()$$, '42501', null,
  'test_select_pin_hash_refuse (CA-01) : un parent ne lit pas pin_code_hash, même le sien');
select throws_ok($$select * from public.profiles$$, '42501', null,
  'test_select_pin_hash_refuse (CA-01) : select * refusé (colonne non accordée)');
select throws_ok($$update public.profiles set pin_code_hash = 'x' where user_id = auth.uid()$$, '42501', null,
  'test_update_pin_hash_refuse (CA-19) : mise à jour directe du hash refusée au parent');
select lives_ok($$update public.profiles set name = 'ok', avatar_url = '🦊' where user_id = auth.uid()$$,
  'test_update_pin_hash_refuse (CA-19) : nom et avatar restent modifiables');
reset role; set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select pin_code_hash from public.profiles$$, '42501', null,
  'test_select_pin_hash_refuse (CA-01) : anon ne lit pas pin_code_hash');
select throws_ok($$update public.profiles set pin_code_hash = 'x'$$, '42501', null,
  'test_update_pin_hash_refuse (CA-19) : anon ne modifie pas le hash');
reset role;
select is((select row(name, avatar_url)::text from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'),
  row('ok', '🦊')::text, 'test_update_pin_hash_refuse (CA-19) : nom et avatar enregistrés');

-- ---------------------------------------------------------------------------------------------------------------
-- test_refus_sans_pin_puis_premiere_config (CA-15)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is(public.has_recent_parent_pin(), false, 'test_refus_sans_pin_puis_premiere_config (CA-15) : sans PIN, aucune preuve');
select throws_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Sans PIN', '18:00', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'test_refus_sans_pin_puis_premiere_config (CA-15) : création de modèle refusée sans PIN');
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'pin_proof_required',
  'test_refus_sans_pin_puis_premiere_config (CA-15) : mode vacances refusé sans PIN');
select is(public.set_parent_pin(null, '1234'), 'ok', 'test_refus_sans_pin_puis_premiere_config (CA-15) : première configuration');
select is(public.has_recent_parent_pin(), true, 'test_refus_sans_pin_puis_premiere_config (CA-15) : la configuration ouvre la fenêtre de 5 minutes');
select lives_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Avec PIN', '18:00', '00000000-0000-4000-8000-0000000000a1')$$,
  'test_refus_sans_pin_puis_premiere_config (CA-15) : création de modèle acceptée après configuration');
select throws_ok($$select public.set_parent_pin(null, '12a4')$$, '22023', 'invalid_pin_format',
  'test_refus_sans_pin_puis_premiere_config (CA-15) : format de PIN contrôlé (4 chiffres)');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_verify_pin_valide_bcrypt (CA-03), test_verify_pin_invalide (CA-20), test_lockout_after_5_failures (CA-05)
-- ---------------------------------------------------------------------------------------------------------------
select ok((pg_temp.pin_row('a1')).pin_hash like '$2%', 'test_verify_pin_valide_bcrypt (CA-03) : hash stocké en bcrypt');
select pg_temp.preuve('a1', 's0', interval '1 hour');
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is((select row(valid, locked_until, remaining_attempts)::text from public.verify_parent_pin('1234')), row(true, null::timestamptz, 5)::text,
  'test_verify_pin_valide_bcrypt (CA-03) : bon PIN → (true, NULL, 5)');
select is(pg_temp.preuve_le('a1', 's0'), now(), 'test_verify_pin_valide_bcrypt (CA-03) : preuve de la session mise à jour');
reset role;
select pg_temp.preuve('a1', 's0', interval '1 hour');
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is((select row(valid, locked_until, remaining_attempts)::text from public.verify_parent_pin('0000')), row(false, null::timestamptz, 4)::text,
  'test_verify_pin_invalide (CA-20) : mauvais PIN → (false, NULL, 4)');
select is(pg_temp.preuve_le('a1', 's0'), now() - interval '1 hour', 'test_verify_pin_invalide (CA-20) : preuve de la session inchangée');
select is((select remaining_attempts from public.verify_parent_pin('9999')), 3, 'test_lockout_after_5_failures (CA-05) : 2e échec');
select is((select remaining_attempts from public.verify_parent_pin('9999')), 2, 'test_lockout_after_5_failures (CA-05) : 3e échec');
select is((select remaining_attempts from public.verify_parent_pin('9999')), 1, 'test_lockout_after_5_failures (CA-05) : 4e échec');
select is((select row(valid, locked_until > now(), remaining_attempts)::text from public.verify_parent_pin('9999')), row(false, true, 0)::text,
  'test_lockout_after_5_failures (CA-05) : 5e échec → blocage (locked_until > now(), 0 essai restant)');
select is((select valid from public.verify_parent_pin('1234')), false, 'test_lockout_after_5_failures (CA-05) : le bon PIN est refusé pendant le blocage');
select ok((pg_temp.pin_row('a1')).locked_until between now() + interval '14 minutes' and now() + interval '15 minutes',
  'test_lockout_after_5_failures (CA-05) : blocage de 15 minutes');
reset role;
update private.parent_pins set locked_until = now() - interval '1 second' where user_id = '00000000-0000-4000-8000-0000000000a1';
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_lockout_after_5_failures (CA-05) : après le blocage, le bon PIN passe');
select is((pg_temp.pin_row('a1')).failed_attempts, 0, 'test_lockout_after_5_failures (CA-05) : compteur remis à zéro');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_legacy_sha256_upgrade (CA-04)
-- ---------------------------------------------------------------------------------------------------------------
insert into private.parent_pins (user_id, pin_hash) values ('00000000-0000-4000-8000-0000000000b1', encode(extensions.digest('4321', 'sha256'), 'hex'));
set local role authenticated; select pg_temp.jwt('b1', 'sb');
select is((select row(valid, locked_until, remaining_attempts)::text from public.verify_parent_pin('4321')), row(true, null::timestamptz, 5)::text,
  'test_legacy_sha256_upgrade (CA-04) : ancien hash SHA-256 accepté');
reset role;
select ok((pg_temp.pin_row('b1')).pin_hash like '$2%', 'test_legacy_sha256_upgrade (CA-04) : hash converti en bcrypt');
select ok(extensions.crypt(encode(extensions.digest('4321', 'sha256'), 'hex'), (pg_temp.pin_row('b1')).pin_hash) = (pg_temp.pin_row('b1')).pin_hash,
  'test_legacy_sha256_upgrade (CA-04) : le hash converti vérifie toujours le même PIN');

-- ---------------------------------------------------------------------------------------------------------------
-- test_set_parent_pin_valide (CA-06), test_set_parent_pin_ancien_invalide (CA-21), test_set_parent_pin_refuse_enfant_et_anon (CA-22)
-- ---------------------------------------------------------------------------------------------------------------
create temp table hash_avant as select (pg_temp.pin_row('a1')).pin_hash as h;
grant select on hash_avant to authenticated, anon;
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is(public.set_parent_pin('1234', '5678'), 'ok', 'test_set_parent_pin_valide (CA-06) : changement avec l''ancien PIN exact');
select ok((pg_temp.pin_row('a1')).pin_hash like '$2%' and (pg_temp.pin_row('a1')).pin_hash <> (select h from hash_avant),
  'test_set_parent_pin_valide (CA-06) : nouveau hash bcrypt');
select is(pg_temp.preuve_le('a1', 's0'), now(), 'test_set_parent_pin_valide (CA-06) : preuve de la session mise à jour');
select is((select valid from public.verify_parent_pin('5678')), true, 'test_set_parent_pin_valide (CA-06) : le nouveau PIN est accepté');
reset role;
update hash_avant set h = (pg_temp.pin_row('a1')).pin_hash;
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is(public.set_parent_pin(null, '1234'), 'invalid_old_pin', 'test_set_parent_pin_ancien_invalide (CA-21) : ancien PIN absent refusé');
select is((pg_temp.pin_row('a1')).failed_attempts, 1, 'test_set_parent_pin_ancien_invalide (CA-21) : tentative comptée (absent)');
select is(public.set_parent_pin('0000', '1234'), 'invalid_old_pin', 'test_set_parent_pin_ancien_invalide (CA-21) : ancien PIN erroné refusé');
select is((pg_temp.pin_row('a1')).failed_attempts, 2, 'test_set_parent_pin_ancien_invalide (CA-21) : tentative comptée (erroné)');
select is((pg_temp.pin_row('a1')).pin_hash, (select h from hash_avant), 'test_set_parent_pin_ancien_invalide (CA-21) : hash inchangé');
select is(public.set_parent_pin('5678', '1234'), 'ok', 'test_set_parent_pin_valide (CA-06) : retour au PIN 1234');
select pg_temp.jwt('c1');
select throws_ok($$select public.set_parent_pin(null, '1234')$$, '42501', 'forbidden',
  'test_set_parent_pin_refuse_enfant_et_anon (CA-22) : refusé à un enfant');
reset role; set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.set_parent_pin(null, '1234')$$, '42501', null,
  'test_set_parent_pin_refuse_enfant_et_anon (CA-22) : refusé à anon');
reset role;
select is((select count(*) from private.parent_pins where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint,
  'test_set_parent_pin_refuse_enfant_et_anon (CA-22) : aucune ligne créée');

-- ---------------------------------------------------------------------------------------------------------------
-- test_cross_family_forbidden (CA-07), test_has_pin_foyer (CA-02), test_has_pin_refuse_anon (CA-17)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's0');
select throws_ok($$select * from public.verify_parent_pin('4321', '00000000-0000-4000-8000-0000000000b1')$$, '42501', 'forbidden',
  'test_cross_family_forbidden (CA-07) : vérifier le PIN d''un parent d''un autre foyer est refusé');
select throws_ok($$select * from public.verify_parent_pin('1234', '00000000-0000-4000-8000-0000000000c1')$$, '42501', 'forbidden',
  'test_cross_family_forbidden (CA-07) : la cible doit être un parent');
select is(public.has_parent_pin(), true, 'test_has_pin_foyer (CA-02) : le parent A a un PIN');
select is((select string_agg(right(user_id::text, 2) || ':' || has_pin, ',' order by user_id) from public.get_family_pins()),
  'a1:true,a2:false,c1:false,c2:false', 'test_has_pin_foyer (CA-02) : booléens du seul foyer A, aucun membre de B');
select is((select string_agg(a, ',') from unnest((select proargnames from pg_proc where oid = 'public.get_family_pins()'::regprocedure)) a),
  'user_id,has_pin', 'test_has_pin_foyer (CA-02) : seules les colonnes user_id et has_pin, aucun hash');
select pg_temp.jwt('c1');
select is(public.has_parent_pin(), false, 'test_has_pin_foyer (CA-02) : un enfant n''a pas de PIN');
select is((select count(*) from public.get_family_pins()), 4::bigint, 'test_has_pin_foyer (CA-02) : l''enfant voit les booléens de son foyer');
reset role;
select ok(not has_function_privilege('anon', 'public.has_parent_pin()', 'execute')
  and not has_function_privilege('anon', 'public.get_family_pins()', 'execute'),
  'test_has_pin_refuse_anon (CA-17) : pas d''EXECUTE pour anon');
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.has_parent_pin()$$, '42501', null, 'test_has_pin_refuse_anon (CA-17) : has_parent_pin refusé à anon');
select throws_ok($$select * from public.get_family_pins()$$, '42501', null, 'test_has_pin_refuse_anon (CA-17) : get_family_pins refusé à anon');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_preuve_pin_5_minutes (CA-12) et test_revoke_pin_proof (CA-13)
-- ---------------------------------------------------------------------------------------------------------------
update private.parent_pins set failed_attempts = 0 where user_id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.preuve('a1', 's0', interval '6 minutes');
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_5_minutes (CA-12) : preuve de 6 minutes expirée');
select throws_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Expiré', '18:00', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'test_preuve_pin_5_minutes (CA-12) : task_templates refusé');
select throws_ok($$update public.family_settings set currency = currency where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', null, 'test_preuve_pin_5_minutes (CA-12) : family_settings refusé');
select throws_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Expiré', 5)$$,
  '42501', null, 'test_preuve_pin_5_minutes (CA-12) : rewards refusé');
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'pin_proof_required',
  'test_preuve_pin_5_minutes (CA-12) : activate_vacation_mode refusé');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_preuve_pin_5_minutes (CA-12) : nouvelle vérification');
select lives_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Frais', '18:00', '00000000-0000-4000-8000-0000000000a1')$$,
  'test_preuve_pin_5_minutes (CA-12) : task_templates accepté dans les 5 minutes');
select is(pg_temp.try_exec($$update public.family_settings set currency = currency where family_id = 'a0000000-0000-4000-8000-00000000000a'$$), 1,
  'test_preuve_pin_5_minutes (CA-12) : family_settings accepté dans les 5 minutes');
select lives_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Frais', 5)$$,
  'test_preuve_pin_5_minutes (CA-12) : rewards accepté dans les 5 minutes');
select lives_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$,
  'test_preuve_pin_5_minutes (CA-12) : activate_vacation_mode accepté dans les 5 minutes');
select lives_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$,
  'test_preuve_pin_5_minutes (CA-12) : deactivate_vacation_mode accepté dans les 5 minutes');
select lives_ok($$select public.revoke_parent_pin_proof()$$, 'test_revoke_pin_proof (CA-13) : révocation explicite');
select is(public.has_recent_parent_pin(), false, 'test_revoke_pin_proof (CA-13) : preuve immédiatement révoquée');
select throws_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Révoqué', 5)$$,
  '42501', null, 'test_revoke_pin_proof (CA-13) : écriture parentale refusée après révocation');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_savings_goals_et_redemptions_pin (CA-16)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's0');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Sans preuve', 5)$$,
  '42501', null, 'test_savings_goals_et_redemptions_pin (CA-16) : parent sans preuve, création d''objectif refusée');
select throws_ok($$update public.savings_goals set title = 'Sans preuve' where id = '90000000-0000-4000-8000-0000000000c1'$$,
  '42501', null, 'test_savings_goals_et_redemptions_pin (CA-16) : parent sans preuve, modification refusée');
select is(pg_temp.try_exec($$delete from public.savings_goals where id = '90000000-0000-4000-8000-0000000000c1'$$), 0,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent sans preuve, suppression sans effet');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'test_savings_goals_et_redemptions_pin (CA-16) : parent sans preuve, demande de récompense refusée');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_savings_goals_et_redemptions_pin (CA-16) : preuve obtenue');
select lives_ok($$insert into public.savings_goals (id, child_id, family_id, title, target_amount) values ('90000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Avec preuve', 5)$$,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent avec preuve, création acceptée');
select is(pg_temp.try_exec($$update public.savings_goals set title = 'Avec preuve 2' where id = '90000000-0000-4000-8000-0000000000a1'$$), 1,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent avec preuve, modification acceptée');
select is(pg_temp.try_exec($$delete from public.savings_goals where id = '90000000-0000-4000-8000-0000000000a1'$$), 1,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent avec preuve, suppression acceptée');
select lives_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1')$$,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent avec preuve, demande acceptée');
select pg_temp.jwt('c1');
select lives_ok($$insert into public.savings_goals (id, child_id, family_id, title, target_amount) values ('90000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Enfant', 5)$$,
  'test_savings_goals_et_redemptions_pin (CA-16) : l''enfant crée son objectif');
select is(pg_temp.try_exec($$update public.savings_goals set title = 'Enfant 2' where id = '90000000-0000-4000-8000-0000000000a2'$$), 1,
  'test_savings_goals_et_redemptions_pin (CA-16) : l''enfant modifie son objectif');
select is(pg_temp.try_exec($$delete from public.savings_goals where id = '90000000-0000-4000-8000-0000000000a2'$$), 1,
  'test_savings_goals_et_redemptions_pin (CA-16) : l''enfant supprime son objectif');
select lives_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1')$$,
  'test_savings_goals_et_redemptions_pin (CA-16) : l''enfant demande une récompense');
reset role;
select pg_temp.preuve('b1', 'sb');
set local role authenticated; select pg_temp.jwt('b1', 'sb');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Autre foyer', 5)$$,
  '42501', null, 'test_savings_goals_et_redemptions_pin (CA-16) : parent d''un autre foyer, création refusée');
select is(pg_temp.try_exec($$update public.savings_goals set title = 'Autre foyer' where id = '90000000-0000-4000-8000-0000000000c1'$$), 0,
  'test_savings_goals_et_redemptions_pin (CA-16) : parent d''un autre foyer, modification sans effet');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'test_savings_goals_et_redemptions_pin (CA-16) : parent d''un autre foyer, demande refusée');
reset role;
select is(pg_temp.titre_objectif('c1'), 'Objectif CA', 'test_savings_goals_et_redemptions_pin (CA-16) : objectif de CA intact');

-- ---------------------------------------------------------------------------------------------------------------
-- test_inscription_enfant_sans_pin_parent (CA-25)
-- ---------------------------------------------------------------------------------------------------------------
select pg_temp.sans_preuve('a1');
set local role service_role; select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a')$$,
  'test_inscription_enfant_sans_pin_parent (CA-25) : rattachement par service_role sans preuve parentale');
reset role;
set local role authenticated; select pg_temp.jwt('e2', 'se');
select lives_ok($$select * from public.join_family_by_invite_code('aaaa1111')$$,
  'test_inscription_enfant_sans_pin_parent (CA-25) : adhésion par code d''invitation sans preuve parentale');
reset role;
select is((select count(*) from public.profiles where family_id = 'a0000000-0000-4000-8000-00000000000a'
  and user_id in ('00000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000e2')), 2::bigint,
  'test_inscription_enfant_sans_pin_parent (CA-25) : les deux enfants sont rattachés au foyer A');

-- ---------------------------------------------------------------------------------------------------------------
-- test_child_badges_pin_et_triggers (CA-26)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's0');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_26_1')$$,
  '42501', null, 'test_child_badges_pin_et_triggers (CA-26) : (1) parent sans preuve refusé');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_child_badges_pin_et_triggers (CA-26) : preuve obtenue');
select lives_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_26_2')$$,
  'test_child_badges_pin_et_triggers (CA-26) : (2) parent avec preuve, enfant du foyer accepté');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000d1', 'cle_test_26_3')$$,
  '42501', null, 'test_child_badges_pin_et_triggers (CA-26) : (3) parent avec preuve, enfant d''un autre foyer refusé');
select pg_temp.jwt('c1');
select lives_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_26_4')$$,
  'test_child_badges_pin_et_triggers (CA-26) : (4) l''enfant insère son propre badge');
reset role;
select pg_temp.sans_preuve('a1');
update public.child_stats set total_points_earned = 95 where child_id = '00000000-0000-4000-8000-0000000000c2';
update public.task_instances set status = 'validated', validated_at = now() where id = 'a5000000-0000-4000-8000-000000000c22';
select is((select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000c2' and badge_key = 'points_100'), 1::bigint,
  'test_child_badges_pin_et_triggers (CA-26) : (5) badge automatique par déclencheur sans preuve parentale');
set local role authenticated; select pg_temp.jwt('a1', 's0');
select is(public.has_recent_parent_pin(), false, 'test_child_badges_pin_et_triggers (CA-26) : (5) aucune preuve parentale active');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- Mode enfant : test_mode_enfant_refuse_jwt_sans_session_id (CA-48), test_activate_child_mode_revoque_has_recent_parent_pin (CA-49),
-- test_mode_enfant_activation_session_foyer (CA-27)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$, '42501', 'forbidden',
  'test_mode_enfant_refuse_jwt_sans_session_id (CA-48) : activation refusée sans session_id');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_refuse_jwt_sans_session_id (CA-48) : aucun enfant actif sans session_id');
select pg_temp.jwt('a1', '');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$, '42501', 'forbidden',
  'test_mode_enfant_refuse_jwt_sans_session_id (CA-48) : activation refusée avec session_id vide');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_refuse_jwt_sans_session_id (CA-48) : aucun enfant actif avec session_id vide');

select pg_temp.jwt('a1', 's1');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_activate_child_mode_revoque_has_recent_parent_pin (CA-49) : preuve obtenue');
select is(public.has_recent_parent_pin(), true, 'test_activate_child_mode_revoque_has_recent_parent_pin (CA-49) : preuve active avant');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$,
  'test_mode_enfant_activation_session_foyer (CA-27) : activation d''un enfant du foyer');
select is(public.has_recent_parent_pin(), false, 'test_activate_child_mode_revoque_has_recent_parent_pin (CA-49) : preuve révoquée par l''activation');
select is(public.get_active_child_mode(), '00000000-0000-4000-8000-0000000000c1'::uuid, 'test_mode_enfant_activation_session_foyer (CA-27) : CA actif');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000d1')$$, '42501', 'forbidden',
  'test_mode_enfant_activation_session_foyer (CA-27) : enfant d''un autre foyer refusé');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000a2')$$, '42501', 'forbidden',
  'test_mode_enfant_activation_session_foyer (CA-27) : un parent n''est pas un profil enfant');
select is(public.get_active_child_mode(), '00000000-0000-4000-8000-0000000000c1'::uuid,
  'test_mode_enfant_activation_session_foyer (CA-27) : les refus ne modifient pas l''enfant actif');
select pg_temp.jwt('a1', 's2');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_activation_session_foyer (CA-27) : contexte invisible depuis une autre session');
select pg_temp.jwt('c1', 'sc');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c2')$$, '42501', 'forbidden',
  'test_mode_enfant_activation_session_foyer (CA-27) : un non-parent ne peut pas activer');
reset role;
select ok(not has_function_privilege('anon', 'public.activate_child_mode(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.get_active_child_mode()', 'execute'),
  'test_mode_enfant_activation_session_foyer (CA-27) : anon ne lit ni n''active aucun contexte');
select ok(not has_table_privilege('authenticated', 'private.child_mode_sessions', 'select')
  and not has_table_privilege('anon', 'private.child_mode_sessions', 'select'),
  'test_mode_enfant_activation_session_foyer (CA-27) : table de contexte inaccessible directement');
select ok(not has_table_privilege('authenticated', 'private.parent_pin_proofs', 'select')
  and not has_table_privilege('authenticated', 'private.parent_pin_proofs', 'insert')
  and not has_table_privilege('anon', 'private.parent_pin_proofs', 'select')
  and not has_table_privilege('authenticated', 'private.pin_legacy_compat', 'update')
  and not has_table_privilege('anon', 'private.pin_legacy_compat', 'select'),
  'test_preuve_pin_liee_a_la_session : tables des preuves et de compatibilité inaccessibles directement');

-- ---------------------------------------------------------------------------------------------------------------
-- test_mode_enfant_transitions_taches (CA-29), test_mode_enfant_refuse_validation (CA-30),
-- test_mode_enfant_lecture_taches_bornee (CA-47, lecture)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is((select count(*) from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c2'), 0::bigint,
  'test_mode_enfant_lecture_taches_bornee (CA-47) : aucune tâche de CA2 lisible en mode enfant CA');
select is((select count(*) from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c1'), pg_temp.nb_taches('c1'),
  'test_mode_enfant_lecture_taches_bornee (CA-47) : toutes les tâches de CA restent lisibles');
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000c11'$$), 1,
  'test_mode_enfant_transitions_taches (CA-29) : terminer (pending → awaiting_validation)');
select is(pg_temp.try_exec($$update public.task_instances set status = 'pending', completed_at = null where id = 'a5000000-0000-4000-8000-000000000c11'$$), 1,
  'test_mode_enfant_transitions_taches (CA-29) : remettre en attente (awaiting_validation → pending)');
select is(pg_temp.try_exec($$update public.task_instances set status = 'skipped', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000c12'$$), 1,
  'test_mode_enfant_transitions_taches (CA-29) : passer (pending → skipped)');
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000c13'$$), 1,
  'test_mode_enfant_transitions_taches (CA-29) : terminer une autre tâche');
reset role;
select is(pg_temp.statut('c11') || ',' || pg_temp.statut('c12') || ',' || pg_temp.statut('c13'), 'pending,skipped,awaiting_validation',
  'test_mode_enfant_transitions_taches (CA-29) : statuts enregistrés');
select ok(exists (select 1 from public.notifications where metadata ->> 'task_instance_id' = 'a5000000-0000-4000-8000-000000000c13'),
  'test_mode_enfant_transitions_taches (CA-29) : le déclencheur de notification parent s''exécute toujours');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$update public.task_instances set status = 'validated' where id = 'a5000000-0000-4000-8000-000000000c13'$$, '42501', null,
  'test_mode_enfant_refuse_validation (CA-30) : validation refusée en mode enfant');
select throws_ok($$update public.task_instances set validated_by_user_id = '00000000-0000-4000-8000-0000000000a1', validated_at = now() where id = 'a5000000-0000-4000-8000-000000000c13'$$,
  '42501', null, 'test_mode_enfant_refuse_validation (CA-30) : validated_by_user_id / validated_at refusés en mode enfant');
reset role;
select is((select row(status, validated_at, validated_by_user_id)::text from public.task_instances where id = 'a5000000-0000-4000-8000-000000000c13'),
  row('awaiting_validation'::task_status, null::timestamptz, null::uuid)::text, 'test_mode_enfant_refuse_validation (CA-30) : aucune donnée de validation modifiée');

-- ---------------------------------------------------------------------------------------------------------------
-- test_mode_enfant_photos_limitees (CA-31), test_mode_enfant_demandes_recompense (CA-32),
-- test_mode_enfant_creation_objectif (CA-33), test_mode_enfant_modification_objectif (CA-34),
-- test_mode_enfant_suppression_objectif (CA-35)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select lives_ok($$insert into public.task_evidence_photos (task_instance_id, storage_key, uploaded_by_user_id)
  values ('a5000000-0000-4000-8000-000000000c14', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-000000000c14/photo.jpg', '00000000-0000-4000-8000-0000000000a1')$$,
  'test_mode_enfant_photos_limitees (CA-31) : photo d''une tâche de l''enfant actif acceptée');
select throws_ok($$insert into public.task_evidence_photos (task_instance_id, storage_key, uploaded_by_user_id)
  values ('a5000000-0000-4000-8000-000000000c21', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-000000000c21/photo.jpg', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'test_mode_enfant_photos_limitees (CA-31) : photo d''une tâche d''un autre enfant refusée');
select lives_ok($$insert into public.reward_redemptions (id, reward_id, child_id) values ('c0000000-0000-4000-8000-0000000000c1', 'f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1')$$,
  'test_mode_enfant_demandes_recompense (CA-32) : demande pour l''enfant actif acceptée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c2')$$,
  '42501', null, 'test_mode_enfant_demandes_recompense (CA-32) : demande pour un autre enfant refusée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status, approved_by_parent_id) values ('f0000000-0000-4000-8000-0000000000fa', '00000000-0000-4000-8000-0000000000c1', 'approved', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'test_mode_enfant_demandes_recompense (CA-32) : une demande approuvée d''office est refusée');
select lives_ok($$insert into public.savings_goals (id, child_id, family_id, title, target_amount) values ('90000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Mode enfant', 5)$$,
  'test_mode_enfant_creation_objectif (CA-33) : objectif de l''enfant actif créé');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a', 'Autre enfant', 5)$$,
  '42501', null, 'test_mode_enfant_creation_objectif (CA-33) : objectif d''un autre enfant refusé');
select is(pg_temp.try_exec($$update public.savings_goals set title = 'CA modifié' where id = '90000000-0000-4000-8000-0000000000c1'$$), 1,
  'test_mode_enfant_modification_objectif (CA-34) : objectif de l''enfant actif modifié');
-- L'objectif d'un autre enfant n'est pas modifiable en mode enfant : filtré par la RLS (0 ligne), comme CA-35.
select is(pg_temp.try_exec($$update public.savings_goals set title = 'CA2 modifié' where id = '90000000-0000-4000-8000-0000000000c2'$$), 0,
  'test_mode_enfant_modification_objectif (CA-34) : objectif d''un autre enfant sans effet (filtré par la RLS)');
select is(pg_temp.try_exec($$update public.savings_goals set child_id = '00000000-0000-4000-8000-0000000000c1' where id = '90000000-0000-4000-8000-0000000000c2'$$), 0,
  'test_mode_enfant_modification_objectif (CA-34) : l''objectif d''un autre enfant ne peut pas être repris par l''enfant actif');
select is(pg_temp.try_exec($$delete from public.savings_goals where id = '90000000-0000-4000-8000-0000000000a3'$$), 1,
  'test_mode_enfant_suppression_objectif (CA-35) : objectif de l''enfant actif supprimé');
select is(pg_temp.try_exec($$delete from public.savings_goals where id = '90000000-0000-4000-8000-0000000000c2'$$), 0,
  'test_mode_enfant_suppression_objectif (CA-35) : suppression d''un objectif d''un autre enfant sans effet (filtrée par la RLS)');
reset role;
select is((select row(status, approved_by_parent_id)::text from public.reward_redemptions where id = 'c0000000-0000-4000-8000-0000000000c1'),
  row('requested'::redemption_status, null::uuid)::text, 'test_mode_enfant_demandes_recompense (CA-32) : demande « requested » sans approbateur');
select is(pg_temp.titre_objectif('c1') || ',' || pg_temp.titre_objectif('c2'), 'CA modifié,Objectif CA2',
  'test_mode_enfant_modification_objectif (CA-34) : seul l''objectif de CA a changé');
select is((select count(*) from public.savings_goals where id = '90000000-0000-4000-8000-0000000000c2'), 1::bigint,
  'test_mode_enfant_suppression_objectif (CA-35) : l''objectif de CA2 demeure');
select is((select count(*) from public.task_evidence_photos where task_instance_id = 'a5000000-0000-4000-8000-000000000c21'), 0::bigint,
  'test_mode_enfant_photos_limitees (CA-31) : aucune photo sur la tâche de CA2');

-- ---------------------------------------------------------------------------------------------------------------
-- test_mode_enfant_stats_badges_et_triggers (CA-38), test_mode_enfant_refuse_ecritures_parent (CA-39)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is(pg_temp.try_exec($$update public.child_stats set current_points = 999 where child_id = '00000000-0000-4000-8000-0000000000c1'$$), 0,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : child_stats de l''enfant actif non modifiable (0 ligne)');
select is(pg_temp.try_exec($$update public.child_stats set current_points = 999 where child_id = '00000000-0000-4000-8000-0000000000c2'$$), 0,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : child_stats d''un autre enfant non modifiable (0 ligne)');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_38_ca')$$,
  '42501', null, 'test_mode_enfant_stats_badges_et_triggers (CA-38) : badge direct pour l''enfant actif refusé');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c2', 'cle_test_38_ca2')$$,
  '42501', null, 'test_mode_enfant_stats_badges_et_triggers (CA-38) : badge direct pour un autre enfant refusé');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000a1', 'cle_test_38_pa')$$,
  '42501', null, 'test_mode_enfant_stats_badges_et_triggers (CA-38) : badge direct pour le parent lui-même refusé');
select throws_ok($$update public.task_templates set title = 'Mode enfant' where id = '70000000-0000-4000-8000-000000000071'$$, '42501', null,
  'test_mode_enfant_refuse_ecritures_parent (CA-39) : modèle de tâche refusé en mode enfant');
select throws_ok($$update public.family_settings set currency = currency where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', null, 'test_mode_enfant_refuse_ecritures_parent (CA-39) : réglage du foyer refusé en mode enfant');
select throws_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$, '42501', 'pin_proof_required',
  'test_mode_enfant_refuse_ecritures_parent (CA-39) : mode vacances refusé en mode enfant');
reset role;
select is((select count(*) from public.child_badges where badge_key like 'cle_test_38_%'), 0::bigint,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : aucun badge de test créé');
select is((select current_points from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 100,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : points de CA inchangés');
-- Déclencheur sans preuve parentale : tâche de la veille locale validée par l'autovalidation (service_role, comme le cron).
update public.child_stats set total_points_earned = 95 where child_id = '00000000-0000-4000-8000-0000000000c1';
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-000000000c19', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date - 1, now() - interval '1 day', 'awaiting_validation');
set local role service_role; select set_config('request.jwt.claims', '{"role":"service_role"}', true);
select lives_ok($$select public.auto_validate_pending_tasks()$$, 'test_mode_enfant_stats_badges_et_triggers (CA-38) : autovalidation par service_role');
reset role;
select is(pg_temp.statut('c19'), 'validated', 'test_mode_enfant_stats_badges_et_triggers (CA-38) : tâche de la veille validée');
select is((select total_points_earned from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 105,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : 95 + 10 points crédités par le déclencheur');
select is((select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000c1' and badge_key = 'points_100'), 1::bigint,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : badge points_100 attribué par le déclencheur');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is(public.has_recent_parent_pin() || ',' || public.get_active_child_mode(), 'false,00000000-0000-4000-8000-0000000000c1',
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : pendant ce temps, pas de preuve et mode enfant toujours actif');
reset role;
select ok((select prosecdef from pg_proc where oid = 'public.check_and_award_badges()'::regprocedure)
  and (select prosecdef from pg_proc where oid = 'public.handle_task_validated()'::regprocedure),
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : déclencheurs SECURITY DEFINER');
select is((select proowner from pg_proc where oid = 'public.check_and_award_badges()'::regprocedure),
  (select relowner from pg_class where oid = 'public.child_badges'::regclass),
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : check_and_award_badges appartient au propriétaire de child_badges');
select is((select relforcerowsecurity from pg_class where oid = 'public.child_badges'::regclass), false,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : RLS non forcée sur child_badges');
set local role authenticated; select pg_temp.jwt('c1', 'sc');
select lives_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000c1', 'cle_test_38_enfant')$$,
  'test_mode_enfant_stats_badges_et_triggers (CA-38) : un vrai compte enfant insère son badge');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_mode_enfant_changement_enfant_actif (CA-36), test_mode_enfant_isolation_inter_foyers (CA-37)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c2')$$,
  'test_mode_enfant_changement_enfant_actif (CA-36) : changement direct CA → CA2');
select is(public.get_active_child_mode(), '00000000-0000-4000-8000-0000000000c2'::uuid,
  'test_mode_enfant_changement_enfant_actif (CA-36) : seul CA2 est actif');
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000c14'$$), 0,
  'test_mode_enfant_changement_enfant_actif (CA-36) : tâche de CA refusée (invisible, 0 ligne)');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Ancien enfant', 5)$$,
  '42501', null, 'test_mode_enfant_changement_enfant_actif (CA-36) : écriture pour CA refusée (42501)');
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000c21'$$), 1,
  'test_mode_enfant_changement_enfant_actif (CA-36) : tâche de CA2 acceptée');
select is((select count(*) from public.task_instances where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'test_mode_enfant_isolation_inter_foyers (CA-37) : aucune tâche de B lisible');
select is((select count(*) from public.savings_goals where family_id = 'b0000000-0000-4000-8000-00000000000b'), 0::bigint,
  'test_mode_enfant_isolation_inter_foyers (CA-37) : aucun objectif de B lisible');
select is((select count(*) from public.reward_redemptions where child_id = '00000000-0000-4000-8000-0000000000d1'), 0::bigint,
  'test_mode_enfant_isolation_inter_foyers (CA-37) : aucune demande de B lisible');
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000d11'$$), 0,
  'test_mode_enfant_isolation_inter_foyers (CA-37) : tâche de B non modifiable');
select is(pg_temp.try_exec($$update public.savings_goals set title = 'x' where id = '90000000-0000-4000-8000-0000000000d1'$$), 0,
  'test_mode_enfant_isolation_inter_foyers (CA-37) : objectif de B non modifiable');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000d1', 'b0000000-0000-4000-8000-00000000000b', 'B', 5)$$,
  '42501', null, 'test_mode_enfant_isolation_inter_foyers (CA-37) : objectif pour B refusé');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id) values ('f0000000-0000-4000-8000-0000000000fb', '00000000-0000-4000-8000-0000000000d1')$$,
  '42501', null, 'test_mode_enfant_isolation_inter_foyers (CA-37) : demande pour B refusée');
select throws_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000d1')$$, '42501', 'forbidden',
  'test_mode_enfant_isolation_inter_foyers (CA-37) : activer un enfant de B est refusé');
reset role;
select is(pg_temp.statut('c14') || ',' || pg_temp.statut('d11'), 'pending,pending',
  'test_mode_enfant_isolation_inter_foyers (CA-37) : tâches de CA et de B inchangées');

-- ---------------------------------------------------------------------------------------------------------------
-- test_pin_valide_revoque_mode_enfant (CA-41), test_mode_enfant_lecture_taches_bornee (CA-47, sortie)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is((select valid from public.verify_parent_pin('0000')), false, 'test_pin_valide_revoque_mode_enfant (CA-41) : PIN faux');
select is(public.get_active_child_mode(), '00000000-0000-4000-8000-0000000000c2'::uuid,
  'test_pin_valide_revoque_mode_enfant (CA-41) : après un PIN faux, le mode enfant reste actif');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_pin_valide_revoque_mode_enfant (CA-41) : PIN valide');
select is(public.get_active_child_mode(), null, 'test_pin_valide_revoque_mode_enfant (CA-41) : le mode enfant est clos');
select is(public.has_recent_parent_pin(), true, 'test_pin_valide_revoque_mode_enfant (CA-41) : preuve fraîche');
select is((select count(distinct assigned_to_user_id) from public.task_instances
  where assigned_to_user_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2')), 2::bigint,
  'test_mode_enfant_lecture_taches_bornee (CA-47) : après sortie, le parent revoit les tâches de CA et de CA2');
select is(pg_temp.try_exec($$update public.task_templates set title = 'Parent' where id = '70000000-0000-4000-8000-000000000071'$$), 1,
  'test_pin_valide_revoque_mode_enfant (CA-41) : opération parentale acceptée avec la preuve fraîche');
reset role;
select pg_temp.preuve('a1', 's1', interval '6 minutes');
set local role authenticated; select pg_temp.jwt('a1', 's1');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a', 'Hors contexte', 5)$$,
  '42501', null, 'test_pin_valide_revoque_mode_enfant (CA-41) : l''écriture enfant échoue faute de contexte');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_mode_enfant_invalide_apres_changement_session (CA-43)
-- ---------------------------------------------------------------------------------------------------------------
set local role authenticated; select pg_temp.jwt('a1', 's1');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$,
  'test_mode_enfant_invalide_apres_changement_session (CA-43) : mode enfant CA dans la session s1');
select pg_temp.jwt('a1', 's3');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : une nouvelle session démarre sans enfant actif');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Nouvelle session', 5)$$,
  '42501', null, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : la nouvelle session n''hérite pas du contexte');
select pg_temp.jwt('a1', 's1');
select lives_ok($$select public.revoke_child_mode()$$, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : révocation avant déconnexion');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : contexte supprimé');
select is(public.has_recent_parent_pin(), false, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : la révocation ne donne aucune preuve');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Ancien jeton', 5)$$,
  '42501', null, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : l''ancien jeton n''autorise plus d''écriture enfant');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$,
  'test_mode_enfant_invalide_apres_changement_session (CA-43) : nouvelle activation');
reset role;
update private.child_mode_sessions set expires_at = now() - interval '1 second'
  where parent_user_id = '00000000-0000-4000-8000-0000000000a1' and session_id = 's1';
set local role authenticated; select pg_temp.jwt('a1', 's1');
select is(public.get_active_child_mode(), null, 'test_mode_enfant_invalide_apres_changement_session (CA-43) : un contexte expiré (12 h) est ignoré');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- test_rpc_pas_fait_preuve_pin et test_rpc_couleur_preuve_pin (CA-12, CA-39) : RPC d'écriture ouvertes aux parents
-- ---------------------------------------------------------------------------------------------------------------
delete from private.child_mode_sessions where parent_user_id = '00000000-0000-4000-8000-0000000000a1';
update private.parent_pins set failed_attempts = 0, locked_until = null where user_id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.sans_preuve('a1');
-- Instances de demain, en attente, réservées à ces tests.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-000000000c1a', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date + 1, now() + interval '2 days', 'pending');
update public.task_templates set child_bg_color = null where id = '70000000-0000-4000-8000-000000000071';

set local role authenticated; select pg_temp.jwt('a1', 's9');
select throws_ok($$select public.marquer_tache_non_faite('a5000000-0000-4000-8000-000000000c1a')$$, '42501', 'pin_proof_required',
  'test_rpc_pas_fait_preuve_pin (CA-12) : « Pas fait » refusé sans preuve PIN récente');
select throws_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000071', 'bg-green-100 dark:bg-green-900/40')$$,
  '42501', 'pin_proof_required', 'test_rpc_couleur_preuve_pin (CA-12) : couleur refusée au parent sans preuve ni mode enfant');
reset role;
-- Mode enfant CA dans la session s9, puis preuve fraîche : elle ne compte pas pendant le mode enfant.
insert into private.child_mode_sessions (parent_user_id, session_id, child_user_id)
  values ('00000000-0000-4000-8000-0000000000a1', 's9', '00000000-0000-4000-8000-0000000000c1');
select pg_temp.preuve('a1', 's9');
set local role authenticated; select pg_temp.jwt('a1', 's9');
select throws_ok($$select public.marquer_tache_non_faite('a5000000-0000-4000-8000-000000000c1a')$$, '42501', 'pin_proof_required',
  'test_rpc_pas_fait_preuve_pin (CA-39) : « Pas fait » refusé en mode enfant, même avec une preuve récente');
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000071', 'bg-green-100 dark:bg-green-900/40')$$,
  'test_rpc_couleur_preuve_pin (CA-39) : en mode enfant, la session parent garde le droit de l''enfant sur la couleur');
reset role;
select is(pg_temp.statut('c1a'), 'pending', 'test_rpc_pas_fait_preuve_pin (CA-12, CA-39) : statut inchangé après les refus');
select is((select count(*) from public.penalties_log where task_instance_id = 'a5000000-0000-4000-8000-000000000c1a'), 0::bigint,
  'test_rpc_pas_fait_preuve_pin (CA-12, CA-39) : aucune pénalité après les refus');
select is((select child_bg_color from public.task_templates where id = '70000000-0000-4000-8000-000000000071'),
  'bg-green-100 dark:bg-green-900/40', 'test_rpc_couleur_preuve_pin (CA-39) : couleur enregistrée en mode enfant');
-- Sortie du mode enfant, preuve récente : le parent agit pour lui-même.
delete from private.child_mode_sessions where parent_user_id = '00000000-0000-4000-8000-0000000000a1';
set local role authenticated; select pg_temp.jwt('a1', 's9');
select is(public.marquer_tache_non_faite('a5000000-0000-4000-8000-000000000c1a'), true,
  'test_rpc_pas_fait_preuve_pin (CA-12) : « Pas fait » accepté avec une preuve PIN récente');
select lives_ok($$select public.update_child_task_color('70000000-0000-4000-8000-000000000071', 'bg-pink-100 dark:bg-pink-900/40')$$,
  'test_rpc_couleur_preuve_pin (CA-12) : couleur acceptée au parent avec une preuve PIN récente');
reset role;
select is(pg_temp.statut('c1a'), 'not_done', 'test_rpc_pas_fait_preuve_pin (CA-12) : statut not_done enregistré');
select is((select count(*) from public.penalties_log where task_instance_id = 'a5000000-0000-4000-8000-000000000c1a'), 1::bigint,
  'test_rpc_pas_fait_preuve_pin (CA-12) : une pénalité enregistrée');
select is((select child_bg_color from public.task_templates where id = '70000000-0000-4000-8000-000000000071'),
  'bg-pink-100 dark:bg-pink-900/40', 'test_rpc_couleur_preuve_pin (CA-12) : couleur du parent enregistrée');

-- ---------------------------------------------------------------------------------------------------------------
-- test_preuve_pin_liee_a_la_session (CA-12, CA-39) : la preuve PIN ne vaut que pour la session qui l'a obtenue (P).
-- Une autre session du même parent (T) n'en a pas, quel que soit l'état de son mode enfant (fermé par
-- revoke_child_mode, expiré), ni une session sans ligne ou sans session_id.
-- ---------------------------------------------------------------------------------------------------------------
delete from private.child_mode_sessions where parent_user_id = '00000000-0000-4000-8000-0000000000a1';
select pg_temp.sans_preuve('a1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-000000000c1b', '70000000-0000-4000-8000-000000000074', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date + 1, now() + interval '2 days', 'awaiting_validation');
-- Les trois écritures parentales attendues refusées sur T.
create function pg_temp.ecritures_refusees(_cas text) returns setof text language plpgsql as $f$
begin
  return next throws_ok($$update public.task_instances set status = 'validated', validated_by_user_id = '00000000-0000-4000-8000-0000000000a1', validated_at = now()
    where id = 'a5000000-0000-4000-8000-000000000c1b'$$, '42501', null, 'test_preuve_pin_liee_a_la_session : validation refusée (' || _cas || ')');
  return next throws_ok($$insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason)
    values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 500, 'test')$$,
    '42501', null, 'test_preuve_pin_liee_a_la_session : ajustement manuel refusé (' || _cas || ')');
  return next throws_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Session', 1)$$,
    '42501', null, 'test_preuve_pin_liee_a_la_session : récompense refusée (' || _cas || ')');
end $f$;

-- T passe en mode enfant, P saisit le PIN : l'activation sur T ne touche pas la preuve de P.
set local role authenticated; select pg_temp.jwt('a1', 'sp');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_preuve_pin_liee_a_la_session : P saisit le PIN');
select pg_temp.jwt('a1', 'st');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$, 'test_preuve_pin_liee_a_la_session : T passe en mode enfant');
select pg_temp.jwt('a1', 'sp');
select is(public.has_recent_parent_pin(), true, 'test_preuve_pin_liee_a_la_session : l''activation sur T ne retire pas la preuve de P');

-- Cas 1 : mode enfant de T fermé par revoke_child_mode.
select pg_temp.jwt('a1', 'st');
select lives_ok($$select public.revoke_child_mode()$$, 'test_preuve_pin_liee_a_la_session : T appelle revoke_child_mode');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : T sans preuve après revoke_child_mode');
select * from pg_temp.ecritures_refusees('après revoke_child_mode');
select pg_temp.jwt('a1', 'sp');
select is(public.has_recent_parent_pin(), true, 'test_preuve_pin_liee_a_la_session : P garde sa preuve (après revoke_child_mode)');

-- Cas 2 : le contexte enfant de T expire (12 h).
select pg_temp.jwt('a1', 'st');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$, 'test_preuve_pin_liee_a_la_session : T repasse en mode enfant');
reset role;
update private.child_mode_sessions set expires_at = now() - interval '1 second'
  where parent_user_id = '00000000-0000-4000-8000-0000000000a1' and session_id = 'st';
set local role authenticated; select pg_temp.jwt('a1', 'st');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : T sans preuve après expiration du contexte');
select * from pg_temp.ecritures_refusees('après expiration');
select pg_temp.jwt('a1', 'sp');
select is(public.has_recent_parent_pin(), true, 'test_preuve_pin_liee_a_la_session : P garde sa preuve (après expiration)');

-- Cas 3 : session sans ligne de preuve, puis jeton sans session_id.
select pg_temp.jwt('a1', 'sx');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : session sans ligne, aucune preuve');
select * from pg_temp.ecritures_refusees('session sans ligne');
select pg_temp.jwt('a1');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : jeton sans session_id, aucune preuve');
select is((select valid from public.verify_parent_pin('1234')), true, 'test_preuve_pin_liee_a_la_session : PIN juste sans session_id');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : sans session_id, le PIN juste ne donne aucune preuve');
reset role;
select is((select count(*) from private.parent_pin_proofs where user_id = '00000000-0000-4000-8000-0000000000a1'), 1::bigint,
  'test_preuve_pin_liee_a_la_session : une seule preuve en base, celle de P');
-- Révoquer sur P ne touche que P.
set local role authenticated; select pg_temp.jwt('a1', 'sp');
select lives_ok($$select public.revoke_parent_pin_proof()$$, 'test_preuve_pin_liee_a_la_session : P révoque sa preuve');
select is(public.has_recent_parent_pin(), false, 'test_preuve_pin_liee_a_la_session : P sans preuve après révocation');
reset role;
select is(pg_temp.statut('c1b'), 'awaiting_validation', 'test_preuve_pin_liee_a_la_session : la tâche n''a pas été validée');

-- ---------------------------------------------------------------------------------------------------------------
-- test_anon_zero_ligne_et_zero_execute (CA-46)
-- ---------------------------------------------------------------------------------------------------------------
set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select is((select count(*) from public.task_instances), 0::bigint, 'test_anon_zero_ligne_et_zero_execute (CA-46) : task_instances → 0 ligne sans erreur');
select is((select count(*) from public.savings_goals), 0::bigint, 'test_anon_zero_ligne_et_zero_execute (CA-46) : savings_goals → 0 ligne sans erreur');
reset role;
select ok(not has_function_privilege('anon', 'public.get_active_child_mode()', 'execute')
  and not has_function_privilege('anon', 'public.has_recent_parent_pin(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.activate_child_mode(uuid)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_child_mode()', 'execute'),
  'test_anon_zero_ligne_et_zero_execute (CA-46) : aucune des 4 fonctions n''est exécutable par anon');
select ok(not has_function_privilege('anon', 'public.verify_parent_pin(text, uuid)', 'execute')
  and not has_function_privilege('anon', 'public.set_parent_pin(text, text)', 'execute')
  and not has_function_privilege('anon', 'public.revoke_parent_pin_proof()', 'execute'),
  'test_anon_zero_ligne_et_zero_execute (CA-46) : les autres RPC du PIN ne sont pas exécutables par anon');
select is((select count(*) from pg_policies where schemaname = 'public' and 'public' = any(roles)
  and (coalesce(qual, '') ~ '(get_active_child_mode|has_recent_parent_pin)\(' or coalesce(with_check, '') ~ '(get_active_child_mode|has_recent_parent_pin)\(')),
  0::bigint, 'test_anon_zero_ligne_et_zero_execute (CA-46) : aucune politique ouverte à PUBLIC n''appelle ces fonctions');

select * from finish();
rollback;
