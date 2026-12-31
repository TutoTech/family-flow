-- Contrôles de validation côté serveur : transitions de statut des tâches, preuve photo, demandes de récompense
-- et pénalité automatique du parcours « Pas fait ».
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
begin;
select plan(75);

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

-- Modèles : …71 sans photo, …73 avec photo (foyer A), …72 (foyer B). Points de récompense : 10.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', 10, false, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000073', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A photo', '18:00', 10, true, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', 10, false, '00000000-0000-4000-8000-0000000000b1');
-- WORK-458 : une seule instance par modèle et par jour. Chaque instance qui partage son jour avec une autre sur …71
-- reçoit son propre modèle, clone de …71 (id 71…<suffixe de l'instance>).
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo, created_by_user_id)
select ('71000000-0000-4000-8000-0000000000' || k)::uuid, family_id, assigned_to_user_id, title, due_time, points_reward,
  requires_photo, created_by_user_id
from public.task_templates, unnest(array['01', '03', '04', '05', '07', '08', '09', '10', '12', '14', '15', '16']) k where id = '70000000-0000-4000-8000-000000000071';
-- Jour local du foyer A : fuseau fixé explicitement, comme la validation automatique après minuit.
insert into public.family_settings (family_id, auto_validate_after_midnight, timezone) values
  ('a0000000-0000-4000-8000-00000000000a', true, 'Europe/Paris')
on conflict (family_id) do update set auto_validate_after_midnight = true, timezone = 'Europe/Paris';
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 80);

-- Instances de l'enfant CA (foyer A), une par scénario : suffixe = numéro du scénario.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status)
select ('a5000000-0000-4000-8000-0000000000' || k)::uuid, t::uuid, 'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1', (now() at time zone 'Europe/Paris')::date - j, now() + interval '1 day', s::task_status
from (values
  ('01', '71000000-0000-4000-8000-000000000001', 'pending', 0),
  ('02', '70000000-0000-4000-8000-000000000071', 'pending', 0),
  ('03', '71000000-0000-4000-8000-000000000003', 'pending', 0),
  ('04', '71000000-0000-4000-8000-000000000004', 'rejected', 0),
  ('05', '71000000-0000-4000-8000-000000000005', 'late', 0),
  ('06', '70000000-0000-4000-8000-000000000073', 'pending', 0),
  ('07', '71000000-0000-4000-8000-000000000007', 'pending', 0),
  ('08', '71000000-0000-4000-8000-000000000008', 'pending', 0),
  ('09', '71000000-0000-4000-8000-000000000009', 'pending', 0),
  ('10', '71000000-0000-4000-8000-000000000010', 'pending', 0),
  ('12', '71000000-0000-4000-8000-000000000012', 'not_done', 0),
  ('14', '71000000-0000-4000-8000-000000000014', 'rejected', 0),
  ('15', '71000000-0000-4000-8000-000000000015', 'late', 0),
  ('16', '71000000-0000-4000-8000-000000000016', 'validated', 0),
  ('17', '70000000-0000-4000-8000-000000000071', 'rejected', 1),
  ('18', '70000000-0000-4000-8000-000000000071', 'pending', 3),
  ('19', '70000000-0000-4000-8000-000000000071', 'late', 30)
) i(k, t, s, j);
update public.child_stats set current_points = 100, wallet_balance = 5, total_points_earned = 0, daily_penalties = 0
  where child_id in ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000d1');

-- Renvoie le nombre de lignes touchées, ou -1 si l'accès est refusé (42501). Un UPDATE filtré par RLS touche 0 ligne
-- sans erreur, ce que l'on veut mesurer.
create function pg_temp.try_exec(_sql text) returns integer language plpgsql as $f$
declare _n integer;
begin
  execute _sql;
  get diagnostics _n = row_count;
  return _n;
exception when insufficient_privilege then
  return -1;
end $f$;
-- Empreinte de l'état de l'enfant CA.
create function pg_temp.stats_a() returns text language sql as $f$
  select row(current_points, wallet_balance, total_points_earned, daily_penalties)::text
    from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'
$f$;
create function pg_temp.statut(_k text) returns text language sql as $f$
  select status::text from public.task_instances where id = ('a5000000-0000-4000-8000-0000000000' || _k)::uuid
$f$;
create function pg_temp.nb_penalites() returns integer language sql as $f$
  select count(*)::int from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000c1'
$f$;

-- Garde-fous structurels.
select has_trigger('public', 'task_instances', 'aa_guard_task_instances_update', 'le déclencheur de garde existe');
select hasnt_trigger('public', 'task_instances', 'on_child_task_not_done', 'aucun déclencheur de pénalité enfant');

---------------------------------------------------------------------------------------------------------------
-- Session de l'enfant CA.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);

-- CA-01 : transitions de validation réservées aux parents.
select throws_ok($$update public.task_instances set status = 'validated' where id = 'a5000000-0000-4000-8000-000000000001'$$,
  '42501', 'task_status_transition_forbidden', 'CA-01 : pending → validated refusé à l''enfant');
select throws_ok($$update public.task_instances set status = 'done' where id = 'a5000000-0000-4000-8000-000000000001'$$,
  '42501', 'task_status_transition_forbidden', 'CA-01 : pending → done refusé à l''enfant');
select throws_ok($$update public.task_instances set status = 'rejected' where id = 'a5000000-0000-4000-8000-000000000001'$$,
  '42501', 'task_status_transition_forbidden', 'CA-01 : pending → rejected refusé à l''enfant');
select throws_ok($$update public.task_instances set status = 'pending' where id = 'a5000000-0000-4000-8000-000000000016'$$,
  '42501', 'task_status_transition_forbidden', 'CA-01 : validated → pending refusé à l''enfant');
reset role;
select is(pg_temp.statut('01'), 'pending', 'CA-01 : statut inchangé');
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-01 : points et tirelire inchangés');

-- CA-02 : colonnes protégées.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.task_instances set assigned_to_user_id = '00000000-0000-4000-8000-0000000000a1' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'CA-02 : assigned_to_user_id protégé');
select throws_ok($$update public.task_instances set family_id = 'b0000000-0000-4000-8000-00000000000b' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', null, 'CA-02 : family_id protégé');
select throws_ok($$update public.task_instances set task_template_id = '70000000-0000-4000-8000-000000000073' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : task_template_id protégé');
select throws_ok($$update public.task_instances set validated_by_user_id = '00000000-0000-4000-8000-0000000000a1' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : validated_by_user_id protégé');
select throws_ok($$update public.task_instances set validated_at = now() where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : validated_at protégé');
-- Nouvelle valeur calculée en jour local du foyer : elle diffère toujours du jour local stocké par la fixture,
-- y compris entre minuit UTC et minuit de Paris, donc la garde task_instance_forbidden est bien déclenchée.
select throws_ok($$update public.task_instances set scheduled_for_date = (now() at time zone 'Europe/Paris')::date + 1 where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : scheduled_for_date protégé');
select throws_ok($$update public.task_instances set due_at = now() + interval '9 days' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : due_at protégé');
select throws_ok($$update public.task_instances set display_order = 99 where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : display_order protégé');
select throws_ok($$update public.task_instances set id = 'a5000000-0000-4000-8000-0000000000f2' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : id protégé');
select throws_ok($$update public.task_instances set created_at = now() - interval '9 days' where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : created_at protégé');
select throws_ok($$update public.task_instances set completed_at = now() where id = 'a5000000-0000-4000-8000-000000000002'$$,
  '42501', 'task_instance_forbidden', 'CA-02 : completed_at seul (sans transition de statut) refusé');
reset role;
select is((select row(assigned_to_user_id, family_id, task_template_id, validated_by_user_id, validated_at, display_order)::text
    from public.task_instances where id = 'a5000000-0000-4000-8000-000000000002'),
  '(00000000-0000-4000-8000-0000000000c1,a0000000-0000-4000-8000-00000000000a,70000000-0000-4000-8000-000000000071,,,0)',
  'CA-02 : aucune colonne protégée modifiée');

-- CA-03 : transitions légitimes de l'enfant (sans photo requise).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.task_instances set status = 'awaiting_validation', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000003'$$,
  'CA-03 : pending → awaiting_validation');
select lives_ok($$update public.task_instances set status = 'pending', completed_at = null where id = 'a5000000-0000-4000-8000-000000000003'$$,
  'CA-03 : awaiting_validation → pending');
select lives_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000004'$$,
  'CA-03 : rejected → awaiting_validation');
select lives_ok($$update public.task_instances set status = 'skipped' where id = 'a5000000-0000-4000-8000-000000000003'$$,
  'CA-03 : pending → skipped');
reset role;
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-03 : points et tirelire inchangés');

-- CA-22 : pas de soumission d'une tâche en retard ni d'un jour passé (la validation automatique après minuit,
-- activée sur le foyer, validerait sinon sans parent). Le jour même reste accepté (CA-03).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000005'$$,
  '42501', 'task_status_transition_forbidden', 'CA-22 : late → awaiting_validation refusé');
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000019'$$,
  '42501', 'task_status_transition_forbidden', 'CA-22 : late d''un jour passé → awaiting_validation refusé');
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000017'$$,
  '42501', 'task_date_passed', 'CA-22 : rejected de la veille → awaiting_validation refusé');
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000018'$$,
  '42501', 'task_date_passed', 'CA-22 : pending d''un jour passé → awaiting_validation refusé');
reset role;
set local role service_role;
select lives_ok($$select public.auto_validate_pending_tasks()$$, 'CA-22 : la validation automatique s''exécute');
reset role;
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-22 : points et tirelire inchangés après validation automatique');
select is(pg_temp.statut('04') || '/' || pg_temp.statut('17') || '/' || pg_temp.statut('18'), 'awaiting_validation/rejected/pending',
  'CA-22 : seule la tâche du jour est en attente, les autres restent inchangées');

-- CA-04 : preuve photo contrôlée par le serveur.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000006'$$,
  '42501', 'photo_evidence_required', 'CA-04 : sans photo, refusé');
insert into public.task_evidence_photos (task_instance_id, uploaded_by_user_id, storage_key, deleted_at)
  values ('a5000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-000000000006/b.jpg', now());
select throws_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000006'$$,
  '42501', 'photo_evidence_required', 'CA-04 : photo supprimée, refusé');
insert into public.task_evidence_photos (task_instance_id, uploaded_by_user_id, storage_key)
  values ('a5000000-0000-4000-8000-000000000006', '00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-000000000006/c.jpg');
select lives_ok($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000006'$$,
  'CA-04 : photo active, accepté');
reset role;
select is(pg_temp.statut('06'), 'awaiting_validation', 'CA-04 : statut final awaiting_validation');

-- CA-05 : parcours parent et tâche système.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.task_instances set status = 'validated', validated_at = now(), validated_by_user_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'a5000000-0000-4000-8000-000000000007'$$, 'CA-05 : le parent valide');
select lives_ok($$update public.task_instances set status = 'rejected' where id = 'a5000000-0000-4000-8000-000000000007'$$, 'CA-05 : le parent rejette');
select lives_ok($$update public.task_instances set status = 'pending', validated_at = null, validated_by_user_id = null where id = 'a5000000-0000-4000-8000-000000000007'$$,
  'CA-05 : le parent réinitialise');
select lives_ok($$update public.task_instances set status = 'not_done' where id = 'a5000000-0000-4000-8000-000000000008'$$,
  'CA-05 : le parent marque non fait');
select lives_ok($$update public.task_instances set display_order = 5 where id = 'a5000000-0000-4000-8000-000000000008'$$,
  'CA-05 : le parent réordonne');
reset role;
select is(pg_temp.stats_a(), '(110,6.00,10,0)', 'CA-05 : la validation parentale crédite l''enfant, aucune pénalité automatique pour le parent');
select is(pg_temp.nb_penalites(), 0, 'CA-05 : aucune pénalité créée par le déclencheur pour une action parentale');
set local role service_role;
select lives_ok($$update public.task_instances set status = 'late' where id = 'a5000000-0000-4000-8000-000000000009'$$,
  'CA-05 : service_role passe une tâche à late');
reset role;

-- CA-11 : « Pas fait » est réservé aux parents ; la pénalité n'est jamais créée par la base pour un enfant.
update public.child_stats set current_points = 100, wallet_balance = 5, total_points_earned = 0, daily_penalties = 0
  where child_id = '00000000-0000-4000-8000-0000000000c1';
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok($$update public.task_instances set status = 'not_done', completed_at = now() where id = 'a5000000-0000-4000-8000-000000000010'$$,
  '42501', 'task_status_transition_forbidden', 'CA-11 : pending → not_done refusé à l''enfant');
reset role;
select is(pg_temp.statut('10'), 'pending', 'CA-11 : statut inchangé');
select is(pg_temp.nb_penalites(), 0, 'CA-11 : aucune pénalité créée');
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-11 : points et tirelire inchangés');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select throws_ok(
  $$insert into public.penalties_log (family_id, child_id, logged_by_parent_id, points_amount, wallet_amount, custom_title)
    values ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c1', 1, 0.1, 'Directe')$$,
  '42501', null, 'CA-11 : l''insertion directe dans penalties_log reste refusée à l''enfant');

-- CA-12 / CA-13 : une tâche « Pas fait » ne se rouvre pas et ne se valide pas côté enfant.
select throws_ok($$update public.task_instances set status = 'pending' where id = 'a5000000-0000-4000-8000-000000000012'$$,
  '42501', 'task_status_transition_forbidden', 'CA-12 : not_done → pending refusé à l''enfant');
select throws_ok($$update public.task_instances set status = 'validated' where id = 'a5000000-0000-4000-8000-000000000012'$$,
  '42501', 'task_status_transition_forbidden', 'CA-13 : not_done → validated refusé à l''enfant');
-- CA-14 / CA-15 : « Pas fait » est refusé à l'enfant depuis rejected et late.
select throws_ok($$update public.task_instances set status = 'not_done' where id = 'a5000000-0000-4000-8000-000000000014'$$,
  '42501', 'task_status_transition_forbidden', 'CA-14 : rejected → not_done refusé à l''enfant');
select throws_ok($$update public.task_instances set status = 'not_done' where id = 'a5000000-0000-4000-8000-000000000015'$$,
  '42501', 'task_status_transition_forbidden', 'CA-15 : late → not_done refusé à l''enfant');
reset role;
select is(pg_temp.statut('12'), 'not_done', 'CA-12/CA-13 : statut inchangé');
select is(pg_temp.statut('14') || '/' || pg_temp.statut('15'), 'rejected/late', 'CA-14/CA-15 : statuts inchangés');
select is(pg_temp.nb_penalites(), 0, 'CA-14/CA-15 : aucune pénalité supplémentaire');
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-13 : points et tirelire inchangés');

---------------------------------------------------------------------------------------------------------------
-- Demandes de récompense.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
-- CA-06
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'approved')$$,
  '42501', null, 'CA-06 : demande directement approved refusée');
-- CA-16 / CA-17 / CA-18
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'delivered')$$,
  '42501', null, 'CA-16 : demande directement delivered refusée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'rejected')$$,
  '42501', null, 'CA-17 : demande directement rejected refusée');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status, approved_by_parent_id)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'requested', '00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-18 : approved_by_parent_id renseigné refusé');
reset role;
select is((select count(*)::int from public.reward_redemptions), 0, 'CA-06/16/17/18 : aucune demande insérée');
select is(pg_temp.stats_a(), '(100,5.00,0,0)', 'CA-06 : points inchangés');

-- CA-07 : demande légitime puis approbation parentale (débit de 80 points).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$insert into public.reward_redemptions (id, reward_id, child_id)
  values ('c0000000-0000-4000-8000-0000000000c9', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1')$$,
  'CA-07 : demande requested (défaut) acceptée');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated","session_id":"s-test"}', true);
select lives_ok($$update public.reward_redemptions set status = 'approved', approved_by_parent_id = '00000000-0000-4000-8000-0000000000a1'
  where id = 'c0000000-0000-4000-8000-0000000000c9'$$, 'CA-07 : le parent approuve');
reset role;
select is(pg_temp.stats_a(), '(20,5.00,0,0)', 'CA-07 : 80 points débités à l''approbation');

---------------------------------------------------------------------------------------------------------------
-- CA-08 : isolation inter-foyers (parent B et enfant B vers le foyer A).
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","role":"authenticated","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.task_instances set status = 'validated' where id = 'a5000000-0000-4000-8000-000000000003'$$),
  0, 'CA-08 : le parent B ne modifie aucune tâche du foyer A');
select is(pg_temp.try_exec($$insert into public.reward_redemptions (reward_id, child_id) values
  ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1')$$),
  -1, 'CA-08 : le parent B ne demande pas la récompense du foyer A');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000d1","role":"authenticated","session_id":"s-test"}', true);
select is(pg_temp.try_exec($$update public.task_instances set status = 'awaiting_validation' where id = 'a5000000-0000-4000-8000-000000000003'$$),
  0, 'CA-08 : l''enfant B ne modifie aucune tâche du foyer A');
select is(pg_temp.try_exec($$insert into public.reward_redemptions (reward_id, child_id) values
  ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000d1')$$),
  -1, 'CA-08 : l''enfant B ne demande pas la récompense du foyer A');
reset role;
select is(pg_temp.statut('03'), 'skipped', 'CA-08 : tâche du foyer A inchangée');

-- CA-19 / CA-20 : anonyme.
set local role anon;
select cmp_ok(pg_temp.try_exec($$update public.task_instances set status = 'validated' where id = 'a5000000-0000-4000-8000-000000000001'$$),
  '<=', 0, 'CA-19 : aucune mise à jour anonyme de tâche');
select throws_ok($$insert into public.reward_redemptions (reward_id, child_id, status)
  values ('f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'requested')$$,
  '42501', null, 'CA-20 : aucune demande de récompense anonyme');
reset role;
select is(pg_temp.statut('01'), 'pending', 'CA-19 : statut inchangé');
select is(pg_temp.stats_a(), '(20,5.00,0,0)', 'CA-19 : points inchangés');

select * from finish();
rollback;
