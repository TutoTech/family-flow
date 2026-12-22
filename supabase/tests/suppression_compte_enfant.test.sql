-- Suppression d'un compte enfant (WORK-502) : cascade complète, isolation entre foyers, upgrade sur données
-- orphelines et limitation des tentatives de PIN parental. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a, plan payant : deux enfants) : parent PA (…a1), enfants CA1 (…c1, supprimé) et CA2 (…c2). Foyer B (…0b) : parent PB (…b1), enfant CB (…d1).
begin;
select plan(40);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('c2', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Structure attendue : les deux clés ajoutées cascadent, et ne sont pas validées (NOT VALID).
select is((select confdeltype::text from pg_constraint where conrelid = 'public.child_badges'::regclass and conname = 'child_badges_child_id_fkey'), 'c', 'CA-10 : child_badges.child_id en CASCADE');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.savings_goals'::regclass and conname = 'savings_goals_child_id_fkey'), 'c', 'CA-10 : savings_goals.child_id en CASCADE');
select is((select count(*) from pg_constraint where not convalidated and conname in ('child_badges_child_id_fkey', 'savings_goals_child_id_fkey')), 2::bigint, 'CA-10 : les deux clés sont ajoutées NOT VALID');

-- Données de CA1, CA2 et CB dans toutes les tables liées.
insert into public.house_rules (id, family_id, label, points_penalty) values
  ('e0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a', 'Règle A', 5),
  ('e0000000-0000-4000-8000-0000000000e2', 'b0000000-0000-4000-8000-00000000000b', 'Règle B', 5);
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 10),
  ('f0000000-0000-4000-8000-0000000000f2', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10);
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle CA1', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', 'Modèle CA2', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle CB', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a5', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date, now() + interval '1 day'),
  ('a5000000-0000-4000-8000-0000000000a6', '70000000-0000-4000-8000-000000000072', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c2', current_date, now() + interval '1 day'),
  ('b5000000-0000-4000-8000-0000000000b5', '70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', current_date, now() + interval '1 day');
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key) values
  ('a6000000-0000-4000-8000-0000000000a6', 'a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1', 'a/photo.jpg'),
  ('a6000000-0000-4000-8000-0000000000a7', 'a5000000-0000-4000-8000-0000000000a6', '00000000-0000-4000-8000-0000000000c2', 'a/photo-ca2.jpg'),
  ('b6000000-0000-4000-8000-0000000000b6', 'b5000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000d1', 'b/photo.jpg');
insert into public.penalties_log (id, family_id, child_id, rule_id, logged_by_parent_id) values
  ('a7000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1'),
  ('a7000000-0000-4000-8000-0000000000a2', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1'),
  ('b7000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000b1');
insert into public.reward_redemptions (id, reward_id, child_id, status) values
  ('a8000000-0000-4000-8000-0000000000a1', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'requested'),
  ('a8000000-0000-4000-8000-0000000000a2', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c2', 'requested'),
  ('b8000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000d1', 'requested');
insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 3, 'fictif'),
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000a1', 'add_points', 3, 'fictif');
insert into public.child_badges (child_id, badge_key) values
  ('00000000-0000-4000-8000-0000000000c1', 'premier'), ('00000000-0000-4000-8000-0000000000c2', 'premier'), ('00000000-0000-4000-8000-0000000000d1', 'premier');
insert into public.savings_goals (child_id, family_id, title, target_amount) values
  ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Objectif CA1', 10),
  ('00000000-0000-4000-8000-0000000000c2', 'a0000000-0000-4000-8000-00000000000a', 'Objectif CA2', 10),
  ('00000000-0000-4000-8000-0000000000d1', 'b0000000-0000-4000-8000-00000000000b', 'Objectif CB', 10);
insert into public.device_tokens (user_id, platform, push_token) values
  ('00000000-0000-4000-8000-0000000000c1', 'web', 'jeton-fictif-c1'),
  ('00000000-0000-4000-8000-0000000000c2', 'web', 'jeton-fictif-c2'),
  ('00000000-0000-4000-8000-0000000000d1', 'web', 'jeton-fictif-d1');
-- Les triggers ont pu créer des notifications : on part d'un état connu.
delete from public.notifications where user_id in
  ('00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000c2', '00000000-0000-4000-8000-0000000000d1');
insert into public.notifications (user_id, title, body) values
  ('00000000-0000-4000-8000-0000000000c1', 'Pour CA1', 'fictif'),
  ('00000000-0000-4000-8000-0000000000c2', 'Pour CA2', 'fictif'),
  ('00000000-0000-4000-8000-0000000000d1', 'Pour CB', 'fictif');

-- CA-10 : suppression de CA1.
select lives_ok($$delete from auth.users where id = '00000000-0000-4000-8000-0000000000c1'$$, 'CA-10 : la suppression d''un enfant réussit');
select is((select count(*) from auth.users where id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : utilisateur auth supprimé');
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : profil supprimé');
select is((select count(*) from public.user_roles where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : rôle supprimé');
select is((select count(*) from public.device_tokens where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : jetons push supprimés');
select is((select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : notifications supprimées');
select is((select count(*) from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : statistiques supprimées');
select is((select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : badges supprimés');
select is((select count(*) from public.savings_goals where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : objectifs d''épargne supprimés');
select is((select count(*) from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : pénalités supprimées');
select is((select count(*) from public.reward_redemptions where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : échanges de récompenses supprimés');
select is((select count(*) from public.manual_adjustments where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint, 'CA-10 : ajustements manuels supprimés');
select is((select assigned_to_user_id from public.task_templates where id = '70000000-0000-4000-8000-000000000071'), null::uuid, 'CA-10 : modèle conservé, assigné à NULL');
select is((select is_active from public.task_templates where id = '70000000-0000-4000-8000-000000000071'), false, 'CA-10 : ce modèle est désactivé');
select is((select count(*) from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a5' and assigned_to_user_id is null), 1::bigint, 'CA-10 : tâche conservée, assignée à NULL');
select is((select uploaded_by_user_id from public.task_evidence_photos where id = 'a6000000-0000-4000-8000-0000000000a6'), null::uuid, 'CA-10 : photo de preuve conservée, auteur à NULL');
-- Isolation : le parent, le frère CA2 et le foyer B sont intacts.
select is((select count(*) from public.profiles where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c2')), 2::bigint, 'CA-10 : PA et CA2 restent');
select is((select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000c2')
  + (select count(*) from public.savings_goals where child_id = '00000000-0000-4000-8000-0000000000c2')
  + (select count(*) from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000c2')
  + (select count(*) from public.manual_adjustments where child_id = '00000000-0000-4000-8000-0000000000c2')
  + (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000c2' and title = 'Pour CA2'), 5::bigint, 'CA-10 : données de CA2 intactes');
select is((select is_active from public.task_templates where id = '70000000-0000-4000-8000-000000000072'), true, 'CA-10 : modèle de CA2 toujours actif');
select is((select count(*) from public.profiles where user_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.savings_goals where child_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.penalties_log where child_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.device_tokens where user_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000d1' and title = 'Pour CB'), 6::bigint, 'CA-10 : foyer B intact');

-- Tâches et photos de preuve hors cible : CA2 (tâche, modèle, photo) et CB (tâche, modèle, photo) sont conservées intactes.
select is((select count(*) from public.task_instances where id = 'a5000000-0000-4000-8000-0000000000a6' and assigned_to_user_id = '00000000-0000-4000-8000-0000000000c2')
  + (select count(*) from public.task_evidence_photos where id = 'a6000000-0000-4000-8000-0000000000a7' and uploaded_by_user_id = '00000000-0000-4000-8000-0000000000c2'),
  2::bigint, 'CA-10 : tâche et photo de preuve de CA2 intactes');
select is((select count(*) from public.task_templates where id = '70000000-0000-4000-8000-000000000073' and is_active and assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b5' and assigned_to_user_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.task_evidence_photos where id = 'b6000000-0000-4000-8000-0000000000b6' and uploaded_by_user_id = '00000000-0000-4000-8000-0000000000d1'),
  3::bigint, 'CA-10 : modèle actif, tâche et photo de preuve de CB intacts');

-- CA-10 : base existante contenant des lignes orphelines. On retire les clés (schéma N-1), on insère les
-- orphelines, puis on rejoue exactement les deux instructions de la migration.
alter table public.child_badges drop constraint child_badges_child_id_fkey;
alter table public.savings_goals drop constraint savings_goals_child_id_fkey;
insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000ee', 'orpheline');
insert into public.savings_goals (child_id, family_id, title, target_amount) values
  ('00000000-0000-4000-8000-0000000000ee', 'a0000000-0000-4000-8000-00000000000a', 'Orpheline', 10);
select lives_ok($$alter table public.child_badges add constraint child_badges_child_id_fkey
    foreign key (child_id) references auth.users(id) on delete cascade not valid;
  alter table public.savings_goals add constraint savings_goals_child_id_fkey
    foreign key (child_id) references auth.users(id) on delete cascade not valid$$,
  'CA-10 : la migration s''applique malgré des lignes orphelines');
select is((select count(*) from public.child_badges where badge_key = 'orpheline')
  + (select count(*) from public.savings_goals where title = 'Orpheline'), 2::bigint, 'CA-10 : les orphelines historiques sont tolérées');
select throws_ok($$insert into public.child_badges (child_id, badge_key) values ('00000000-0000-4000-8000-0000000000ee', 'nouvelle')$$,
  '23503', null, 'CA-10 : un nouveau badge orphelin est refusé');
select throws_ok($$insert into public.savings_goals (child_id, family_id, title, target_amount) values ('00000000-0000-4000-8000-0000000000ee', 'a0000000-0000-4000-8000-00000000000a', 'Nouvelle', 10)$$,
  '23503', null, 'CA-10 : un nouvel objectif orphelin est refusé');

-- CA-21 : limitation des tentatives de PIN. Le hash fictif est celui de la chaîne « 1234 » (SHA-256).
-- Le PIN est stocké dans private.parent_pins (ancien format SHA-256, accepté puis converti en bcrypt).
insert into private.parent_pins (user_id, pin_hash) values
  ('00000000-0000-4000-8000-0000000000a1', '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000b1', 'x'), 'no_pin', 'CA-21 : sans PIN configuré, la fonction répond no_pin');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', ''), 'invalid_pin', 'CA-21 : un hash vide consomme une tentative (1)');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', 'mauvais'), 'invalid_pin', 'CA-21 : mauvais hash (2)');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', 'mauvais'), 'invalid_pin', 'CA-21 : mauvais hash (3)');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', 'mauvais'), 'invalid_pin', 'CA-21 : mauvais hash (4)');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', 'mauvais'), 'rate_limited', 'CA-21 : le 5e échec bloque');
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'), 'rate_limited', 'CA-21 : même avec le bon PIN, le blocage tient');
update private.parent_pins set locked_until = now() - interval '1 second' where user_id = '00000000-0000-4000-8000-0000000000a1';
select is(public.verify_parent_pin_attempt('00000000-0000-4000-8000-0000000000a1', '03ac674216f3e15c761ee1a5e255f067953623c8b388b4459e13f978d7c846f4'), 'ok', 'CA-21 : après expiration, le bon PIN est accepté');
select is((select failed_attempts from private.parent_pins where user_id = '00000000-0000-4000-8000-0000000000a1'), 0, 'CA-21 : le compteur est remis à zéro après succès');

-- CA-21 : droits. Ni anon ni authenticated n'atteignent la table ou la fonction ; service_role oui.
select ok(not has_table_privilege('authenticated', 'public.pin_verification_attempts', 'select')
  and not has_table_privilege('anon', 'public.pin_verification_attempts', 'select'), 'CA-21 : aucun accès direct à la table pour authenticated et anon');
select ok(not has_function_privilege('anon', 'public.verify_parent_pin_attempt(uuid, text)', 'execute')
  and not has_function_privilege('authenticated', 'public.verify_parent_pin_attempt(uuid, text)', 'execute')
  and has_function_privilege('service_role', 'public.verify_parent_pin_attempt(uuid, text)', 'execute'), 'CA-21 : fonction réservée à service_role');

select * from finish();
rollback;
