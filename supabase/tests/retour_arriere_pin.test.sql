-- Retour arrière de la vérification du PIN côté serveur (scripts de supabase/retour-arriere/) :
-- private.enable_pin_legacy_compat() rend la base utilisable par la version précédente de l'application,
-- private.disable_pin_legacy_compat() rétablit la vérification. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a) : PA (…a1) parent, CA (…c1) enfant.
begin;
select plan(29);

insert into public.families (id, name, invite_code) values ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');

create function pg_temp.jwt(_u text, _s text default null) returns text language sql as $f$
  select set_config('request.jwt.claims', json_build_object(
    'sub', '00000000-0000-4000-8000-0000000000' || _u, 'role', 'authenticated', 'session_id', _s)::text, true)
$f$;
-- Nombre de lignes touchées par une instruction.
create function pg_temp.nb_lignes(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
end $f$;
create function pg_temp.sha(_pin text) returns text language sql as $f$
  select encode(extensions.digest(_pin, 'sha256'), 'hex')
$f$;
create function pg_temp.hash_profil() returns text language sql security definer as $f$
  select pin_code_hash from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'
$f$;
create function pg_temp.hash_prive() returns text language sql security definer as $f$
  select pin_hash from private.parent_pins where user_id = '00000000-0000-4000-8000-0000000000a1'
$f$;
create function pg_temp.verdict_suppression(_pin text) returns text language sql security definer as $f$
  select public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', pg_temp.sha(_pin))
$f$;

-- ---------------------------------------------------------------------------------------------------------------
-- État après la migration : vérification active, empreinte tenue à jour pour un retour arrière.
-- ---------------------------------------------------------------------------------------------------------------
select is((select enabled from private.pin_legacy_compat), false, 'migration : compatibilité désactivée par défaut');
set local role authenticated; select pg_temp.jwt('a1', 's-new');
select is(public.set_parent_pin(null, '1234'), 'ok', 'version actuelle : premier PIN défini');
reset role;
select is(pg_temp.hash_profil(), pg_temp.sha('1234'), 'version actuelle : empreinte SHA-256 reportée dans profiles.pin_code_hash');
select ok(pg_temp.hash_prive() like '$2%', 'version actuelle : le déclencheur garde l''empreinte bcrypt équivalente');
set local role authenticated; select pg_temp.jwt('a1', 's-new');
select throws_ok($$select pin_code_hash from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'version actuelle : pin_code_hash illisible');
select lives_ok($$select public.activate_child_mode('00000000-0000-4000-8000-0000000000c1')$$, 'version actuelle : un mode enfant est en cours');
reset role;

-- ---------------------------------------------------------------------------------------------------------------
-- Aller : compatibilité activée, la version précédente de l'application fonctionne.
-- ---------------------------------------------------------------------------------------------------------------
select lives_ok($$select private.enable_pin_legacy_compat()$$, 'aller : compatibilité activée');
select lives_ok($$select private.enable_pin_legacy_compat()$$, 'aller : seconde exécution sans erreur');
select is((select count(*) from private.child_mode_sessions), 0::bigint, 'aller : aucun mode enfant ne survit à la bascule');
set local role authenticated; select pg_temp.jwt('a1', 's-old');
-- Changement de profil de la version précédente : relecture de l'empreinte puis comparaison dans le navigateur.
select is((select pin_code_hash from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), pg_temp.sha('1234'),
  'version précédente : l''empreinte du PIN à jour est lisible');
select is(public.has_recent_parent_pin(), true, 'version précédente : aucune preuve PIN exigée');
select lives_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Compat', 5)$$,
  'version précédente : récompense créée sans preuve PIN');
select lives_ok($$insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
  values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Compat', '18:00', '00000000-0000-4000-8000-0000000000a1')$$,
  'version précédente : tâche créée sans preuve PIN');
select lives_ok($$select public.activate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$,
  'version précédente : mode vacances activé sans preuve PIN');
select lives_ok($$select public.deactivate_vacation_mode('a0000000-0000-4000-8000-00000000000a')$$,
  'version précédente : mode vacances désactivé sans preuve PIN');
-- Changement de PIN de la version précédente : écriture directe de l'empreinte.
select is(pg_temp.nb_lignes(format($$update public.profiles set pin_code_hash = %L
  where user_id = '00000000-0000-4000-8000-0000000000a1'$$, pg_temp.sha('5678'))), 1,
  'version précédente : nouveau PIN enregistré dans profiles.pin_code_hash');
reset role;
select is(pg_temp.hash_prive(), pg_temp.sha('5678'), 'version précédente : le déclencheur reporte le nouveau PIN dans private.parent_pins');
select is(pg_temp.verdict_suppression('5678'), 'ok', 'version précédente : les Edge Functions de suppression acceptent le nouveau PIN');
select is(pg_temp.verdict_suppression('1234'), 'invalid_pin', 'version précédente : l''ancien PIN est refusé par les Edge Functions');

-- ---------------------------------------------------------------------------------------------------------------
-- Retour : vérification rétablie quand la version actuelle revient.
-- ---------------------------------------------------------------------------------------------------------------
select lives_ok($$select private.disable_pin_legacy_compat()$$, 'retour : vérification rétablie');
select lives_ok($$select private.disable_pin_legacy_compat()$$, 'retour : seconde exécution sans erreur');
select is((select enabled from private.pin_legacy_compat), false, 'retour : compatibilité désactivée');
set local role authenticated; select pg_temp.jwt('a1', 's-new');
select throws_ok($$select pin_code_hash from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  '42501', null, 'retour : pin_code_hash de nouveau illisible');
select throws_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Sans preuve', 5)$$,
  '42501', null, 'retour : écriture parentale de nouveau refusée sans preuve PIN');
select is((select valid from public.verify_parent_pin('5678')), true, 'retour : le PIN changé pendant le retour arrière est accepté');
select lives_ok($$insert into public.rewards (family_id, title, cost_points) values ('a0000000-0000-4000-8000-00000000000a', 'Avec preuve', 5)$$,
  'retour : écriture parentale acceptée avec la preuve');
select lives_ok($$select id, name from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'$$,
  'retour : les colonnes ordinaires du profil restent lisibles');
reset role;
select ok(pg_temp.hash_prive() like '$2%', 'retour : l''empreinte reprise est convertie en bcrypt à la vérification');

-- Les bascules ne sont jamais exposées.
select ok(not has_function_privilege('authenticated', 'private.enable_pin_legacy_compat()', 'execute')
  and not has_function_privilege('anon', 'private.enable_pin_legacy_compat()', 'execute')
  and not has_function_privilege('authenticated', 'private.disable_pin_legacy_compat()', 'execute')
  and not has_function_privilege('anon', 'private.disable_pin_legacy_compat()', 'execute'),
  'bascules : non exécutables par anon ni authenticated');

select * from finish();
rollback;
