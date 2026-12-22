-- Purge planifiée des notifications lues et de l'historique d'activité (WORK-505) :
-- défauts, contraintes CHECK, isolation RLS, privilèges EXECUTE, planification pg_cron,
-- purge sélective multi-foyers, préservation des soldes/streak/badges/photos actives/demandes en cours,
-- non-contournement par un client authenticated et idempotence.
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
begin;
select plan(56);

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

-- CA-01 : valeurs par défaut NOT NULL (dont ligne insérée sans préciser les deux colonnes) et bornes valides.
select is(
  (select notifications_retention_days from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  30,
  'ca01_defauts_et_bornes_valides : notifications_retention_days vaut 30 par défaut'
);
select col_not_null('public', 'family_settings', 'notifications_retention_days',
  'ca01_defauts_et_bornes_valides : notifications_retention_days est NOT NULL');
select is(
  (select history_retention_days from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  365,
  'ca01_defauts_et_bornes_valides : history_retention_days vaut 365 par défaut'
);
select col_not_null('public', 'family_settings', 'history_retention_days',
  'ca01_defauts_et_bornes_valides : history_retention_days est NOT NULL');

-- Insertion explicite d'une ligne de réglages sans préciser les deux nouvelles colonnes (compatibilité N-1).
insert into public.families (id, name, invite_code) values
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333');
delete from public.family_settings where family_id = 'c0000000-0000-4000-8000-00000000000c';
insert into public.family_settings (family_id) values ('c0000000-0000-4000-8000-00000000000c');
select is(
  (select notifications_retention_days || '/' || history_retention_days
   from public.family_settings where family_id = 'c0000000-0000-4000-8000-00000000000c'),
  '30/365',
  'ca01_defauts_et_bornes_valides : une ligne insérée sans les deux colonnes reçoit 30 et 365'
);

select lives_ok(
  $$update public.family_settings set notifications_retention_days = 7 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca01_defauts_et_bornes_valides : borne basse notifications_retention_days = 7 acceptée'
);
select lives_ok(
  $$update public.family_settings set notifications_retention_days = 90 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca01_defauts_et_bornes_valides : borne haute notifications_retention_days = 90 acceptée'
);
select lives_ok(
  $$update public.family_settings set history_retention_days = 90 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca01_defauts_et_bornes_valides : borne basse history_retention_days = 90 acceptée'
);
select lives_ok(
  $$update public.family_settings set history_retention_days = 730 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca01_defauts_et_bornes_valides : borne haute history_retention_days = 730 acceptée'
);
update public.family_settings
set notifications_retention_days = 30, history_retention_days = 365
where family_id = 'a0000000-0000-4000-8000-00000000000a';

-- CA-02 : rejet en base (23514) des valeurs hors bornes sur notifications_retention_days.
select throws_ok(
  $$update public.family_settings set notifications_retention_days = 6 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '23514', null,
  'ca02_check_notifications_hors_bornes : valeur 6 rejetée (check_violation)'
);
select throws_ok(
  $$update public.family_settings set notifications_retention_days = 91 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '23514', null,
  'ca02_check_notifications_hors_bornes : valeur 91 rejetée (check_violation)'
);
select is(
  (select notifications_retention_days from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  30,
  'ca02_check_notifications_hors_bornes : valeur inchangée après rejets'
);

-- CA-03 : rejet en base (23514) des valeurs hors bornes sur history_retention_days.
select throws_ok(
  $$update public.family_settings set history_retention_days = 89 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '23514', null,
  'ca03_check_history_hors_bornes : valeur 89 rejetée (check_violation)'
);
select throws_ok(
  $$update public.family_settings set history_retention_days = 731 where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '23514', null,
  'ca03_check_history_hors_bornes : valeur 731 rejetée (check_violation)'
);
select is(
  (select history_retention_days from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  365,
  'ca03_check_history_hors_bornes : valeur inchangée après rejets'
);

-- CA-04 : isolation RLS par foyer et par rôle sur les deux nouvelles colonnes de family_settings.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set notifications_retention_days = 15, history_retention_days = 120
    where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca04_rls_family_settings_retention : tentative de l''enfant de A sans erreur (0 ligne modifiée)'
);
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set notifications_retention_days = 15, history_retention_days = 120
    where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca04_rls_family_settings_retention : tentative du parent de B sans erreur (0 ligne modifiée)'
);
select is(
  (select count(*)::int from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  0,
  'ca04_rls_family_settings_retention : le parent de B ne lit pas les réglages du foyer A'
);
reset role;

set local role anon;
select lives_ok(
  $$update public.family_settings set notifications_retention_days = 15, history_retention_days = 120
    where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca04_rls_family_settings_retention : tentative anonyme sans effet (0 ligne modifiée)'
);
reset role;

select is(
  (select notifications_retention_days || '/' || history_retention_days
   from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  '30/365',
  'ca04_rls_family_settings_retention : valeurs de A inchangées après enfant A, parent B et anon'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok(
  $$update public.family_settings set notifications_retention_days = 14, history_retention_days = 180
    where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'ca04_rls_family_settings_retention : le parent de A met à jour son foyer'
);
select throws_ok(
  $$update public.family_settings set family_id = 'b0000000-0000-4000-8000-00000000000b'
    where family_id = 'a0000000-0000-4000-8000-00000000000a'$$,
  null, null,
  'ca04_rls_family_settings_retention : le parent de A ne déplace pas ses réglages vers le foyer B'
);
reset role;

select is(
  (select notifications_retention_days || '/' || history_retention_days
   from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a'),
  '14/180',
  'ca04_rls_family_settings_retention : valeurs de A mises à jour par le parent A'
);
select is(
  (select notifications_retention_days || '/' || history_retention_days
   from public.family_settings where family_id = 'b0000000-0000-4000-8000-00000000000b'),
  '30/365',
  'ca04_rls_family_settings_retention : valeurs de B intactes'
);

-- CA-05 : verrouillage des droits EXECUTE sur purge_expired_family_history() et trigger_update_streak().
select ok(
  not has_function_privilege('anon', 'public.purge_expired_family_history()', 'execute'),
  'ca05_droits_purge : purge_expired_family_history non exécutable par anon'
);
select ok(
  not has_function_privilege('authenticated', 'public.purge_expired_family_history()', 'execute'),
  'ca05_droits_purge : purge_expired_family_history non exécutable par authenticated'
);
select ok(
  has_function_privilege('service_role', 'public.purge_expired_family_history()', 'execute'),
  'ca05_droits_purge : purge_expired_family_history exécutable par service_role'
);
select ok(
  not has_function_privilege('anon', 'public.trigger_update_streak()', 'execute')
  and not has_function_privilege('authenticated', 'public.trigger_update_streak()', 'execute'),
  'ca05_droits_purge : trigger_update_streak non exécutable par anon ni authenticated'
);

set local role anon;
select throws_ok(
  $$select * from public.purge_expired_family_history()$$,
  '42501', null,
  'ca05_droits_purge : appel rejeté pour anon (42501)'
);
reset role;

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok(
  $$select * from public.purge_expired_family_history()$$,
  '42501', null,
  'ca05_droits_purge : appel rejeté pour authenticated (42501)'
);
reset role;

-- CA-06 : planification pg_cron quotidienne de la purge.
select is(
  (select count(*) from cron.job where jobname = 'purge-expired-family-history'),
  1::bigint,
  'ca06_cron_planifie : exactement un job nommé purge-expired-family-history existe'
);
select is(
  (select schedule from cron.job where jobname = 'purge-expired-family-history'),
  '30 3 * * *',
  'ca06_cron_planifie : horaire quotidien fixé à 30 3 * * *'
);
select ok(
  (select command from cron.job where jobname = 'purge-expired-family-history') like '%public.purge_expired_family_history()%',
  'ca06_cron_planifie : commande cron appelle public.purge_expired_family_history()'
);

-- CA-07 : purge sélective des notifications lues par foyer et des notifications orphelines de profil
-- (FK historique NOT VALID : rétention par défaut de 30 j pour les lues, non lues toujours conservées).
update public.family_settings set notifications_retention_days = 10 where family_id = 'a0000000-0000-4000-8000-00000000000a';
update public.family_settings set notifications_retention_days = 60 where family_id = 'b0000000-0000-4000-8000-00000000000b';
delete from public.notifications;

insert into public.notifications (id, user_id, title, body, is_read, created_at) values
  ('11000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a1', 'Lue ancienne A', 'fictif', true, now() - interval '15 days'),
  ('11000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000a1', 'Lue récente A', 'fictif', true, now() - interval '5 days'),
  ('11000000-0000-4000-8000-0000000000a3', '00000000-0000-4000-8000-0000000000a1', 'Non lue 200j A', 'fictif', false, now() - interval '200 days'),
  ('11000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000b1', 'Lue 15j B', 'fictif', true, now() - interval '15 days');

-- Notifications orphelines historiques (user_id sans profil ni auth.users, tolérées par FK NOT VALID).
alter table public.notifications drop constraint notifications_user_id_fkey;
insert into public.notifications (id, user_id, title, body, is_read, created_at) values
  ('11000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000ee', 'Orpheline lue 45j', 'fictif', true, now() - interval '45 days'),
  ('11000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000ee', 'Orpheline lue 10j', 'fictif', true, now() - interval '10 days'),
  ('11000000-0000-4000-8000-0000000000f3', '00000000-0000-4000-8000-0000000000ee', 'Orpheline non lue 200j', 'fictif', false, now() - interval '200 days');
alter table public.notifications add constraint notifications_user_id_fkey
  foreign key (user_id) references auth.users(id) on delete cascade not valid;

set local role service_role;
select is(
  (select notifications_deleted from public.purge_expired_family_history()),
  2::bigint,
  'ca07_purge_notifications : exactement 2 notifications lues expirées supprimées (foyer A + orpheline > 30 j)'
);
reset role;

select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000a1'),
  0::bigint,
  'ca07_purge_notifications : notification lue de 15 j dans A supprimée'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000a2'),
  1::bigint,
  'ca07_purge_notifications : notification lue de 5 j dans A conservée'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000a3'),
  1::bigint,
  'ca07_purge_notifications : notification non lue de 200 j dans A conservée'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000b1'),
  1::bigint,
  'ca07_purge_notifications : notification lue de 15 j dans B conservée (rétention 60 j)'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000f1'),
  0::bigint,
  'ca07_purge_notifications : notification orpheline lue de 45 j supprimée (rétention par défaut 30 j)'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000f2'),
  1::bigint,
  'ca07_purge_notifications : notification orpheline lue de 10 j conservée (sous 30 j)'
);
select is(
  (select count(*) from public.notifications where id = '11000000-0000-4000-8000-0000000000f3'),
  1::bigint,
  'ca07_purge_notifications : notification orpheline non lue de 200 j conservée'
);

-- CA-08 : purge sélective de l'historique par foyer.
update public.family_settings set history_retention_days = 100, timezone = 'Europe/Paris' where family_id = 'a0000000-0000-4000-8000-00000000000a';
update public.family_settings set history_retention_days = 400, timezone = 'Europe/Paris' where family_id = 'b0000000-0000-4000-8000-00000000000b';

insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Tâche A', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Tâche B', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 10),
  ('f0000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10);

-- Lignes expirées (120 j) et récentes (50 j) dans A, plus lignes de 120 j dans B (rétention 400 j).
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('21000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   (now() at time zone 'Europe/Paris')::date - 120, now() - interval '120 days', 'validated'),
  ('21000000-0000-4000-8000-0000000000a2', '70000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   (now() at time zone 'Europe/Paris')::date - 50, now() - interval '50 days', 'validated'),
  ('21000000-0000-4000-8000-0000000000b1', '70000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
   (now() at time zone 'Europe/Paris')::date - 120, now() - interval '120 days', 'validated');

insert into public.penalties_log (id, family_id, child_id, logged_by_parent_id, custom_title, points_amount, wallet_amount, created_at) values
  ('22000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'Ancienne A', 0, 0, now() - interval '120 days'),
  ('22000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'Récente A', 0, 0, now() - interval '50 days'),
  ('22000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1', 'Ancienne B', 0, 0, now() - interval '120 days');

insert into public.manual_adjustments (id, family_id, child_id, parent_id, type, points_amount, reason, created_at) values
  ('23000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 5, 'Ancien A', now() - interval '120 days'),
  ('23000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 5, 'Récent A', now() - interval '50 days'),
  ('23000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1', 'add_points', 5, 'Ancien B', now() - interval '120 days');

insert into public.reward_redemptions (id, reward_id, child_id, status, created_at, updated_at) values
  ('24000000-0000-4000-8000-0000000000a1', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'delivered', now() - interval '125 days', now() - interval '120 days'),
  ('24000000-0000-4000-8000-0000000000a2', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'rejected', now() - interval '125 days', now() - interval '120 days'),
  ('24000000-0000-4000-8000-0000000000a3', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'delivered', now() - interval '55 days', now() - interval '50 days'),
  ('24000000-0000-4000-8000-0000000000a4', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'rejected', now() - interval '55 days', now() - interval '50 days'),
  ('24000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1', 'delivered', now() - interval '125 days', now() - interval '120 days'),
  ('24000000-0000-4000-8000-0000000000b2', 'f0000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1', 'rejected', now() - interval '125 days', now() - interval '120 days');

-- Les triggers de pénalités ont pu créer des notifications récentes (non lues) : elles ne comptent pas dans la purge.
set local role service_role;
select is(
  (select notifications_deleted || '/' || task_instances_deleted || '/' || penalties_deleted || '/' || adjustments_deleted || '/' || redemptions_deleted
   from public.purge_expired_family_history()),
  '0/1/1/1/2',
  'ca08_purge_historique_par_foyer : compteurs exacts retournés pour les lignes expirées du foyer A'
);
reset role;

select is(
  (select count(*) from public.task_instances where id = '21000000-0000-4000-8000-0000000000a1')
  + (select count(*) from public.penalties_log where id = '22000000-0000-4000-8000-0000000000a1')
  + (select count(*) from public.manual_adjustments where id = '23000000-0000-4000-8000-0000000000a1')
  + (select count(*) from public.reward_redemptions where id in ('24000000-0000-4000-8000-0000000000a1', '24000000-0000-4000-8000-0000000000a2')),
  0::bigint,
  'ca08_purge_historique_par_foyer : lignes vieilles de 120 j du foyer A supprimées'
);
select is(
  (select count(*) from public.task_instances where id = '21000000-0000-4000-8000-0000000000a2')
  + (select count(*) from public.penalties_log where id = '22000000-0000-4000-8000-0000000000a2')
  + (select count(*) from public.manual_adjustments where id = '23000000-0000-4000-8000-0000000000a2')
  + (select count(*) from public.reward_redemptions where id in ('24000000-0000-4000-8000-0000000000a3', '24000000-0000-4000-8000-0000000000a4')),
  5::bigint,
  'ca08_purge_historique_par_foyer : lignes récentes de 50 j du foyer A conservées'
);
select is(
  (select count(*) from public.task_instances where id = '21000000-0000-4000-8000-0000000000b1')
  + (select count(*) from public.penalties_log where id = '22000000-0000-4000-8000-0000000000b1')
  + (select count(*) from public.manual_adjustments where id = '23000000-0000-4000-8000-0000000000b1')
  + (select count(*) from public.reward_redemptions where id in ('24000000-0000-4000-8000-0000000000b1', '24000000-0000-4000-8000-0000000000b2')),
  5::bigint,
  'ca08_purge_historique_par_foyer : toutes les lignes de 120 j du foyer B conservées (rétention 400 j)'
);

-- CA-09 (partie 1) : préservation des soldes, du streak (> rétention), des badges, des demandes en cours,
-- des tâches avec photo de preuve active, réinitialisation du GUC et idempotence.
delete from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000c1';
delete from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000c1';
delete from public.notifications;

-- Série continue de 105 jours (J-0 à J-104) pour l'enfant de A (history_retention_days = 100).
insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status)
select
  '70000000-0000-4000-8000-0000000000a1',
  'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1',
  (now() at time zone 'Europe/Paris')::date - d,
  now() - make_interval(days => d),
  'validated'
from generate_series(0, 104) as d;

-- Tâche ancienne (120 j) portant une photo de preuve encore active (deleted_at IS NULL).
-- Statut 'not_done' à J-120 : hors des 105 jours consécutifs, laisse streak_days exactement à 105.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('31000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date - 120, now() - interval '120 days', 'not_done');
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key, deleted_at) values
  ('32000000-0000-4000-8000-0000000000a1', '31000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'a/photo-active.jpg', null);

update public.child_stats
set current_points = 120, total_points_earned = 500, wallet_balance = 15.50
where child_id = '00000000-0000-4000-8000-0000000000c1';

insert into public.child_badges (id, child_id, badge_key) values
  ('33000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'badge_test_purge');

insert into public.reward_redemptions (id, reward_id, child_id, status, created_at, updated_at) values
  ('34000000-0000-4000-8000-0000000000a1', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'requested', now() - interval '125 days', now() - interval '120 days'),
  ('34000000-0000-4000-8000-0000000000a2', 'f0000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', 'approved', now() - interval '125 days', now() - interval '120 days');

select is(
  (select streak_days from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'),
  105,
  'ca09_preservation_et_idempotence : précondition, streak_days de CA vaut 105 avant la purge'
);

set local role service_role;
select is(
  (select notifications_deleted || '/' || task_instances_deleted || '/' || penalties_deleted || '/' || adjustments_deleted || '/' || redemptions_deleted
   from public.purge_expired_family_history()),
  '0/4/0/0/0',
  'ca09_preservation_et_idempotence : exactement les 4 tâches du streak antérieures à 100 j sont purgées'
);
select is(
  current_setting('app.skip_streak_recalc', true),
  'off',
  'ca09_preservation_et_idempotence : app.skip_streak_recalc vaut off en sortie de purge'
);
select is(
  (select notifications_deleted || '/' || task_instances_deleted || '/' || penalties_deleted || '/' || adjustments_deleted || '/' || redemptions_deleted
   from public.purge_expired_family_history()),
  '0/0/0/0/0',
  'ca09_preservation_et_idempotence : second appel immédiat idempotent (0, 0, 0, 0, 0)'
);
reset role;

select is(
  (select streak_days || '/' || current_points || '/' || total_points_earned || '/' || wallet_balance::numeric(10, 2)
   from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'),
  '105/120/500/15.50',
  'ca09_preservation_et_idempotence : streak_days (105), points et tirelire strictement conservés'
);
select is(
  (select count(*) from public.child_badges where id = '33000000-0000-4000-8000-0000000000a1'),
  1::bigint,
  'ca09_preservation_et_idempotence : badge de l''enfant conservé'
);
select is(
  (select count(*) from public.reward_redemptions where id in ('34000000-0000-4000-8000-0000000000a1', '34000000-0000-4000-8000-0000000000a2')),
  2::bigint,
  'ca09_preservation_et_idempotence : demandes de récompenses requested et approved conservées'
);
select is(
  (select count(*) from public.task_instances where id = '31000000-0000-4000-8000-0000000000a1'),
  1::bigint,
  'ca09_preservation_et_idempotence : tâche de 120 j avec photo de preuve active conservée'
);

-- CA-09 (partie 2) : un parent authenticated ne peut pas contourner le recalcul de streak
-- en posant app.skip_streak_recalc = 'on' avant de supprimer un modèle de tâche (ON DELETE CASCADE).
delete from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000d1';
delete from public.task_instances where assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1';

insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status) values
  ('70000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
   (now() at time zone 'Europe/Paris')::date, now(), 'validated'),
  ('70000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
   (now() at time zone 'Europe/Paris')::date - 1, now() - interval '1 day', 'validated');

select is(
  (select streak_days from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000d1'),
  2,
  'ca09_client_ne_contourne_pas_streak : précondition, streak_days de CB vaut 2 avant suppression'
);

set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select set_config('app.skip_streak_recalc', 'on', true);
select lives_ok(
  $$delete from public.task_templates where id = '70000000-0000-4000-8000-0000000000b1'$$,
  'ca09_client_ne_contourne_pas_streak : le parent de B supprime son modèle de tâche en cascade'
);
reset role;

select is(
  (select streak_days from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000d1'),
  0,
  'ca09_client_ne_contourne_pas_streak : streak_days de CB est recalculé à 0 malgré app.skip_streak_recalc = on'
);

select * from finish();
rollback;
