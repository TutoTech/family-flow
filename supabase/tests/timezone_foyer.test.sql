-- Fuseau horaire du foyer (WORK-457) : colonne, validation IANA, isolation RLS, due_at, auto-validation et série.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
--
-- « Maintenant » ne peut pas être figé dans une transaction : les tests de date relatifs au jour courant utilisent
-- donc deux fuseaux extrêmes (Pacific/Kiritimati UTC+14, Pacific/Pago_Pago UTC-11) dont le jour local diffère du jour
-- UTC la plupart du temps, et des attentes calculées dans le fuseau du foyer. Le décalage hiver/été d'Europe/Paris
-- est vérifié sur des dates fixes par la même expression que celle de la fonction.
begin;
select plan(34);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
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
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- CA-01 : un foyer créé sans préciser le fuseau reçoit Europe/Paris.
select is((select timezone from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  'Europe/Paris', 'ca01_defaut_europe_paris : fuseau par défaut du foyer créé');
select col_not_null('public', 'family_settings', 'timezone', 'ca01_defaut_europe_paris : la colonne est NOT NULL');

-- CA-02 : un nom de fuseau invalide est refusé (SQLSTATE 22023) sans modifier la valeur existante.
select throws_ok(
  $$update public.family_settings set timezone = 'Mars/Olympus' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '22023', 'invalid timezone: Mars/Olympus', 'ca02_rejet_timezone_invalide : nom inconnu refusé à la mise à jour');
select throws_ok(
  $$update public.family_settings set timezone = '' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '22023', null, 'ca02_rejet_timezone_invalide : chaîne vide refusée');
select throws_ok(
  $$update public.family_settings set timezone = null where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  null, null, 'ca02_rejet_timezone_invalide : valeur nulle refusée');
select throws_ok(
  $$insert into public.families (id, name, invite_code) values ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333');
    insert into public.family_settings (family_id, timezone) values ('c0000000-0000-4000-8000-00000000000c', 'Nulle/Part')$$,
  null, null, 'ca02_rejet_timezone_invalide : insertion avec un nom inconnu refusée');
select is((select timezone from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  'Europe/Paris', 'ca02_rejet_timezone_invalide : valeur existante inchangée');
select lives_ok(
  $$update public.family_settings set timezone = 'America/Montreal' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca02_rejet_timezone_invalide : un nom IANA valide est accepté');
update public.family_settings set timezone = 'Europe/Paris' where family_id = 'a0000000-0000-4000-8000-00000000000a';

-- Droits d'exécution : la fonction de déclencheur n'est appelable par aucun rôle client ; les fonctions
-- remplacées gardent leurs droits (service_role seul pour les deux fonctions de maintenance).
select ok(not has_function_privilege('anon', 'public.validate_family_settings_timezone()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.validate_family_settings_timezone()', 'EXECUTE'),
  'droits : validate_family_settings_timezone non exécutable par anon ni authenticated');
select ok(not has_function_privilege('anon', 'public.auto_validate_pending_tasks()', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.auto_validate_pending_tasks()', 'EXECUTE')
  and has_function_privilege('service_role', 'public.auto_validate_pending_tasks()', 'EXECUTE'),
  'droits : auto_validate_pending_tasks réservée à service_role');
select ok(not has_function_privilege('anon', 'public.calculate_child_streak(uuid)', 'EXECUTE')
  and not has_function_privilege('authenticated', 'public.calculate_child_streak(uuid)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.calculate_child_streak(uuid)', 'EXECUTE'),
  'droits : calculate_child_streak réservée à service_role');

-- CA-03 : un enfant du foyer A et un parent du foyer B ne modifient pas le fuseau du foyer A ; un parent de A le peut.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set timezone = 'America/New_York' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca03_isolation_rls_timezone : tentative de l''enfant de A sans erreur (0 ligne visible)');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set timezone = 'America/New_York' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca03_isolation_rls_timezone : tentative du parent de B sans erreur (0 ligne visible)');
select is((select count(*)::int from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'), 0,
  'ca03_isolation_rls_timezone : le parent de B ne lit pas les réglages de A');
reset role;
select is((select timezone from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  'Europe/Paris', 'ca03_isolation_rls_timezone : fuseau de A inchangé après les deux tentatives');

set local role anon;
select lives_ok(
  $$update public.family_settings set timezone = 'America/New_York' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca03_isolation_rls_timezone : tentative anonyme sans effet (0 ligne visible)');
reset role;
select is((select timezone from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  'Europe/Paris', 'ca03_isolation_rls_timezone : fuseau de A inchangé après la tentative anonyme');

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set timezone = 'America/New_York' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca03_isolation_rls_timezone : le parent de A modifie le fuseau de son foyer');
select throws_ok(
  $$update public.family_settings set timezone = 'Mars/Olympus' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '22023', null, 'ca03_isolation_rls_timezone : le parent de A ne peut pas saisir un fuseau invalide');
select throws_ok(
  $$update public.family_settings set family_id = 'b0000000-0000-4000-8000-00000000000b' where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  null, null, 'ca03_isolation_rls_timezone : le parent de A ne déplace pas ses réglages vers le foyer B');
reset role;
select is((select timezone from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  'America/New_York', 'ca03_isolation_rls_timezone : seul le parent de A a modifié le fuseau de A');
select is((select timezone from public.family_settings where family_id = 'b0000000-0000-4000-8000-00000000000b'),
  'Europe/Paris', 'ca03_isolation_rls_timezone : foyer B intact');

-- CA-04 : la génération quotidienne place due_at dans le fuseau du foyer.
-- Asia/Kolkata (UTC+5:30, sans heure d'été) : 20:00 locales = 14:30 UTC, quelle que soit la saison.
update public.family_settings set timezone = 'Asia/Kolkata' where family_id = 'a0000000-0000-4000-8000-00000000000a';
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   'Modèle A', '20:00', 10, '00000000-0000-4000-8000-0000000000a1');
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'ca04_due_at_hiver_ete : génération pour un foyer en Asia/Kolkata');
select is((select scheduled_for_date from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000071'),
  (now() at time zone 'Asia/Kolkata')::date, 'ca04_due_at_hiver_ete : le jour est celui du fuseau du foyer');
select is((select due_at from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000071'),
  ((now() at time zone 'Asia/Kolkata')::date + time '14:30') at time zone 'UTC',
  'ca04_due_at_hiver_ete : 20:00 à Kolkata = 14:30 UTC (et non 20:00 UTC)');
-- Foyer B (Europe/Paris par défaut) : l'échéance, relue en heure de Paris, vaut 20:00 en toute saison.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
   'Modèle B', '20:00', 10, '00000000-0000-4000-8000-0000000000b1');
select public.generate_daily_task_instances('b0000000-0000-4000-8000-00000000000b');
select is((select due_at at time zone 'Europe/Paris' from public.task_instances where task_template_id = '70000000-0000-4000-8000-000000000072'),
  (now() at time zone 'Europe/Paris')::date + time '20:00',
  'ca04_due_at_hiver_ete : 20:00 à Paris, relue en heure de Paris, aujourd''hui');
-- Hiver et été : même expression que la fonction, sur des dates fixes.
select is(((date '2026-01-15' + time '20:00') at time zone 'Europe/Paris'), timestamptz '2026-01-15 19:00:00+00',
  'ca04_due_at_hiver_ete : hiver (UTC+1) 20:00 Paris = 19:00 UTC');
select is(((date '2026-07-15' + time '20:00') at time zone 'Europe/Paris'), timestamptz '2026-07-15 18:00:00+00',
  'ca04_due_at_hiver_ete : été (UTC+2) 20:00 Paris = 18:00 UTC');

-- CA-05 : auto-validation. Foyer A en Pacific/Kiritimati (UTC+14), foyer B en Pacific/Pago_Pago (UTC-11),
-- auto-validation activée. Une tâche du jour local n'est jamais validée ; celle de la veille locale l'est.
update public.family_settings set timezone = 'Pacific/Kiritimati', auto_validate_after_midnight = true
  where family_id = 'a0000000-0000-4000-8000-00000000000a';
update public.family_settings set timezone = 'Pacific/Pago_Pago', auto_validate_after_midnight = true
  where family_id = 'b0000000-0000-4000-8000-00000000000b';
-- Les instances du jour générées en CA-04 partagent le modèle des fixtures ci-dessous : selon l'heure UTC, leur date
-- coïncide avec l'une d'elles et l'index unique (modèle, date) de WORK-458 refuse l'insertion.
delete from public.task_instances
  where task_template_id in ('70000000-0000-4000-8000-000000000071', '70000000-0000-4000-8000-000000000072');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Pacific/Kiritimati')::date - 1, now(), 'awaiting_validation'),
  ('b5000000-0000-4000-8000-0000000000b1', '70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Pacific/Pago_Pago')::date - 1, now(), 'awaiting_validation'),
  ('b5000000-0000-4000-8000-0000000000b2', '70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', (now() at time zone 'Pacific/Pago_Pago')::date, now(), 'awaiting_validation');
-- Les instances des modèles d'exemple du foyer restent en base ; on ne suit que les fixtures ci-dessus.
set local role service_role;
select lives_ok($$select public.auto_validate_pending_tasks()$$, 'ca05_auto_validate_et_streak : exécution par service_role');
reset role;
select is((select status::text from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a1'), 'validated',
  'ca05_auto_validate_et_streak : veille locale (Kiritimati) validée');
select is((select status::text from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b1'), 'validated',
  'ca05_auto_validate_et_streak : veille locale (Pago_Pago) validée');
select is((select status::text from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b2'), 'awaiting_validation',
  'ca05_auto_validate_et_streak : jour local courant (Pago_Pago) non validé avant minuit local');

-- CA-05 (série) : l'enfant CA du foyer A (Kiritimati) a deux jours validés (J-1 et J-2 locaux).
-- Les instances générées plus haut (modèle de test et modèles d'exemple du foyer, au jour local de Kolkata ou de
-- Paris) sont retirées : leur jour local peut coïncider avec J-1 ou J-2 et fausserait le décompte.
delete from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c1'
  and id <> 'a5000000-0000-4000-8000-0000000000a1';
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('a5000000-0000-4000-8000-0000000000a3', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Pacific/Kiritimati')::date - 2, now(), 'validated');
select is(public.calculate_child_streak('00000000-0000-4000-8000-0000000000c1'), 2,
  'ca05_auto_validate_et_streak : série de 2 jours locaux validés, sans pénalité');
-- Pénalité à 01:00 heure locale du jour courant : en UTC elle tombe la veille, mais elle compte pour le jour local.
insert into public.penalties_log (family_id, child_id, logged_by_parent_id, custom_title, points_amount, wallet_amount, created_at) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1',
   'Pénalité test', 0, 0, ((now() at time zone 'Pacific/Kiritimati')::date + time '01:00') at time zone 'Pacific/Kiritimati');
select is(public.calculate_child_streak('00000000-0000-4000-8000-0000000000c1'), 0,
  'ca05_auto_validate_et_streak : une pénalité à 01:00 locale compte pour le jour local courant');

select * from finish();
rollback;
