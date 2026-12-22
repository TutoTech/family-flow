-- Suppression d'un foyer (WORK-503) : garde d'adhésion, journal privé, barrière d'envoi Storage, isolation entre foyers
-- et cascade complète. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a, plan famille) : parents PA1 (…a1, initiateur) et PA2 (…a2), enfant CA (…c1).
-- Foyer B (…0b) : parent PB (…b1), enfant CB (…d1). Foyer C (…0c, vide). Sans foyer : parent X1 (…e1), enfant X2 (…e2),
-- parent Y1 (…f1), enfant Y2 (…f2).
begin;
select plan(81);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa1111', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb2222', 'free'),
  ('c0000000-0000-4000-8000-00000000000c', 'Foyer C', 'cccc3333', 'family');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('a2', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child'),
  ('e1', 'parent'), ('e2', 'child'), ('f1', 'parent'), ('f2', 'child')) u(k, r);
-- Preuve PIN récente (< 5 min) des parents de fixture pour la session « s-test », celle que portent les claims JWT
-- de ce fichier : leurs écritures parentales restent autorisées (la preuve est testée dans pin_parental.test.sql).
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

-- Compte les lignes touchées par une écriture : un CTE modifiant n'est pas permis dans une sous-requête.
create function pg_temp.lignes_touchees(_ecriture text) returns bigint language plpgsql as $f$
declare n bigint;
begin
  execute 'with x as (' || _ecriture || ' returning 1) select count(*) from x' into n;
  return n;
end;
$f$;

-- Données dans toutes les tables rattachées à un foyer ou à ses membres.
insert into public.house_rules (id, family_id, label, points_penalty) values
  ('e0000000-0000-4000-8000-0000000000e1', 'a0000000-0000-4000-8000-00000000000a', 'Règle A', 5),
  ('e0000000-0000-4000-8000-0000000000e2', 'b0000000-0000-4000-8000-00000000000b', 'Règle B', 5);
insert into public.rewards (id, family_id, title, cost_points) values
  ('f0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-00000000000a', 'Récompense A', 10),
  ('f0000000-0000-4000-8000-0000000000f2', 'b0000000-0000-4000-8000-00000000000b', 'Récompense B', 10);
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000000a5', '70000000-0000-4000-8000-000000000071', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date, now() + interval '1 day'),
  ('b5000000-0000-4000-8000-0000000000b5', '70000000-0000-4000-8000-000000000073', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', current_date, now() + interval '1 day');
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key) values
  ('a6000000-0000-4000-8000-0000000000a6', 'a5000000-0000-4000-8000-0000000000a5', '00000000-0000-4000-8000-0000000000c1', 'a/photo.jpg'),
  ('b6000000-0000-4000-8000-0000000000b6', 'b5000000-0000-4000-8000-0000000000b5', '00000000-0000-4000-8000-0000000000d1', 'b/photo.jpg');
insert into public.penalties_log (id, family_id, child_id, rule_id, logged_by_parent_id) values
  ('a7000000-0000-4000-8000-0000000000a1', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'e0000000-0000-4000-8000-0000000000e1', '00000000-0000-4000-8000-0000000000a1'),
  ('b7000000-0000-4000-8000-0000000000b1', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'e0000000-0000-4000-8000-0000000000e2', '00000000-0000-4000-8000-0000000000b1');
insert into public.reward_redemptions (id, reward_id, child_id, status) values
  ('a8000000-0000-4000-8000-0000000000a1', 'f0000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000c1', 'requested'),
  ('b8000000-0000-4000-8000-0000000000b1', 'f0000000-0000-4000-8000-0000000000f2', '00000000-0000-4000-8000-0000000000d1', 'requested');
insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, reason) values
  ('a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', '00000000-0000-4000-8000-0000000000a1', 'add_points', 3, 'fictif'),
  ('b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', '00000000-0000-4000-8000-0000000000b1', 'add_points', 3, 'fictif');
insert into public.child_badges (child_id, badge_key) values
  ('00000000-0000-4000-8000-0000000000c1', 'premier'), ('00000000-0000-4000-8000-0000000000d1', 'premier');
insert into public.savings_goals (child_id, family_id, title, target_amount) values
  ('00000000-0000-4000-8000-0000000000c1', 'a0000000-0000-4000-8000-00000000000a', 'Objectif A', 10),
  ('00000000-0000-4000-8000-0000000000d1', 'b0000000-0000-4000-8000-00000000000b', 'Objectif B', 10);
insert into public.device_tokens (user_id, platform, push_token) values
  ('00000000-0000-4000-8000-0000000000a1', 'web', 'jeton-fictif-a1'),
  ('00000000-0000-4000-8000-0000000000c1', 'web', 'jeton-fictif-c1'),
  ('00000000-0000-4000-8000-0000000000d1', 'web', 'jeton-fictif-d1');
delete from public.notifications where user_id in (select user_id from public.profiles);
insert into public.notifications (user_id, title, body) values
  ('00000000-0000-4000-8000-0000000000a2', 'Pour PA2', 'fictif'),
  ('00000000-0000-4000-8000-0000000000c1', 'Pour CA', 'fictif'),
  ('00000000-0000-4000-8000-0000000000d1', 'Pour CB', 'fictif');

-- Objets Storage préexistants (insérés par le propriétaire : seule leur présence compte ici).
insert into storage.objects (bucket_id, name) values
  ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000000a5/photo.jpg'),
  ('task-evidence', 'b0000000-0000-4000-8000-00000000000b/b5000000-0000-4000-8000-0000000000b5/photo.jpg'),
  ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar'),
  ('avatars', '00000000-0000-4000-8000-0000000000d1/avatar');

-- ── Structure attendue en revue (CA-07, CA-08b, CA-11a, CA-14) ────────────────────────────────────────────────
select is((select is_nullable || coalesce(column_default, '-') from information_schema.columns
  where table_schema = 'public' and table_name = 'families' and column_name = 'deletion_started_at'), 'YES-',
  'colonne deletion_started_at nullable, sans valeur par défaut');
select ok((select relrowsecurity from pg_class where oid = 'public.family_deletion_jobs'::regclass), 'CA-11a : RLS activée sur le journal');
select is((select count(*) from pg_policy where polrelid = 'public.family_deletion_jobs'::regclass), 0::bigint, 'CA-11a : aucune politique cliente sur le journal');
select ok(not has_table_privilege('anon', 'public.family_deletion_jobs', 'select')
  and not has_table_privilege('authenticated', 'public.family_deletion_jobs', 'select')
  and not has_table_privilege('authenticated', 'public.family_deletion_jobs', 'insert, update, delete'),
  'CA-11a : aucun droit sur le journal pour anon et authenticated');
select ok(has_table_privilege('service_role', 'public.family_deletion_jobs', 'select, insert, update, delete'), 'CA-11a : service_role gère le journal');
select is((select confdeltype::text from pg_constraint where conrelid = 'public.family_deletion_jobs'::regclass and contype = 'f'
  and confrelid = 'auth.users'::regclass), 'c', 'CA-11a : la clé vers auth.users cascade');
select is((select count(*) from pg_constraint where conrelid = 'public.family_deletion_jobs'::regclass and contype = 'f'
  and confrelid = 'public.families'::regclass), 0::bigint, 'CA-11a : aucune clé vers families (le journal lui survit)');
select ok((select prosecdef and exists (select 1 from unnest(proconfig) c where c like 'search_path=%')
  from pg_proc where oid = 'public.begin_family_deletion(uuid)'::regprocedure), 'CA-14 : begin_family_deletion SECURITY DEFINER, search_path figé');
select ok(not has_function_privilege('anon', 'public.begin_family_deletion(uuid)', 'execute')
  and not has_function_privilege('authenticated', 'public.begin_family_deletion(uuid)', 'execute')
  and has_function_privilege('service_role', 'public.begin_family_deletion(uuid)', 'execute'), 'CA-14 : begin_family_deletion réservée à service_role');
select ok((select provolatile = 'v' and prosecdef and exists (select 1 from unnest(proconfig) c where c = 'search_path=public, pg_temp')
  from pg_proc where oid = 'public.can_upload_to_active_family_storage(text, text)'::regprocedure),
  'CA-08b : garde d''envoi VOLATILE SECURITY DEFINER, search_path = public, pg_temp');
select ok(not has_function_privilege('anon', 'public.can_upload_to_active_family_storage(text, text)', 'execute')
  and has_function_privilege('authenticated', 'public.can_upload_to_active_family_storage(text, text)', 'execute'),
  'CA-08b : garde d''envoi sans droit anon, exécutable par authenticated');
select ok((select prosrc ~* 'for share' from pg_proc where oid = 'public.can_upload_to_active_family_storage(text, text)'::regprocedure),
  'CA-08a : la garde d''envoi prend FOR SHARE sur la ligne du foyer');
select ok((select prosrc ~* 'for update' from pg_proc where oid = 'public.begin_family_deletion(uuid)'::regprocedure)
  and (select proconfig::text like '%lock_timeout=5s%' from pg_proc where oid = 'public.begin_family_deletion(uuid)'::regprocedure),
  'CA-08a/08c : le démarrage prend FOR UPDATE avec lock_timeout 5 s');
select ok(not has_function_privilege('authenticated', 'public.attach_child_to_family(uuid, uuid)', 'execute')
  and (select prosecdef from pg_proc where oid = 'public.attach_child_to_family(uuid, uuid)'::regprocedure),
  'CA-14 : attach_child_to_family reste réservée au serveur');
select is((select count(*) from pg_policy where polrelid = 'storage.objects'::regclass and polname = 'Authenticated users can upload evidence'),
  0::bigint, 'CA-08b : l''ancienne politique permissive de task-evidence est retirée');

-- ── Gardes d'envoi Storage avant le marqueur (CA-08b) ─────────────────────────────────────────────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000000a5/nouvelle.jpg')$$,
  'CA-08b : un parent de A envoie une preuve sous son foyer');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'b0000000-0000-4000-8000-00000000000b/b5000000-0000-4000-8000-0000000000b5/intrus.jpg')$$,
  '42501', null, 'CA-08b : envoi sous le préfixe du foyer B refusé');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/../b0000000-0000-4000-8000-00000000000b/x.jpg')$$,
  '42501', null, 'CA-08b : traversée .. refusée sur task-evidence');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'evidence-sans-foyer.jpg')$$,
  '42501', null, 'CA-08b : chemin sans préfixe de foyer refusé');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar2')$$,
  'CA-08b : avatar dans son propre dossier accepté');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a2/avatar')$$,
  '42501', null, 'CA-08b : avatar dans le dossier d''un autre membre refusé');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/../00000000-0000-4000-8000-0000000000d1/avatar')$$,
  '42501', null, 'CA-08b : traversée .. refusée sur avatars');
select is(pg_temp.lignes_touchees($$update storage.objects set metadata = '{}'::jsonb where bucket_id = 'avatars'
  and name = '00000000-0000-4000-8000-0000000000a1/avatar'$$), 1::bigint,
  'CA-08b : remplacement (upsert) de son avatar accepté avant le marqueur');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('other-bucket', 'a0000000-0000-4000-8000-00000000000a/x')$$,
  '42501', null, 'CA-08b : le bucket inconnu n''est pas couvert par la garde');
-- L'enfant de A envoie aussi des preuves.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000000a5/enfant.jpg')$$,
  'CA-08b : l''enfant de A envoie une preuve sous son foyer');
-- X1 est en onboarding (sans foyer) : avatar oui, preuve non.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","session_id":"s-test"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000e1/avatar')$$,
  'CA-08b : un utilisateur sans foyer envoie son avatar');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/x/preuve.jpg')$$,
  '42501', null, 'CA-08b : un utilisateur sans foyer n''envoie pas de preuve');
set local role anon; select set_config('request.jwt.claims', '{}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', 'anonyme/avatar')$$,
  '42501', null, 'CA-08b : anon ne peut rien envoyer');
reset role;

-- ── Adhésions avant le marqueur : possibles (CA-07 nominal) ───────────────────────────────────────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000e1","session_id":"s-test"}', true);
select lives_ok($$select * from public.join_family_by_invite_code('cccc3333')$$, 'CA-07 : adhésion possible tant que le foyer n''est pas fermé');
reset role;
select lives_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000e2', 'c0000000-0000-4000-8000-00000000000c')$$,
  'CA-07 : rattachement d''un enfant possible tant que le foyer n''est pas fermé');

-- ── Un client ne contourne ni le marqueur ni la garde (CA-14) ────────────────────────────────────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$update public.families set deletion_started_at = now() where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  '42501', 'deletion_marker_forbidden', 'CA-14 : un parent ne pose pas le marqueur directement');
select lives_ok($$update public.families set name = 'Foyer A renommé' where id = 'a0000000-0000-4000-8000-00000000000a'$$,
  'CA-14 : la modification ordinaire du foyer reste possible');
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000a1')$$,
  '42501', null, 'CA-14 : un parent authentifié ne peut pas appeler la RPC privilégiée');
select throws_ok($$select * from public.family_deletion_jobs$$, '42501', null, 'CA-11a : lecture du journal refusée à un parent');
select throws_ok($$delete from public.family_deletion_jobs$$, '42501', null, 'CA-11a : écriture du journal refusée à un parent');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select throws_ok($$select * from public.family_deletion_jobs$$, '42501', null, 'CA-11a : lecture du journal refusée à un enfant');
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000c1')$$,
  '42501', null, 'CA-14 : un enfant ne peut pas appeler la RPC privilégiée');
select is(pg_temp.lignes_touchees($$delete from public.families where id = 'a0000000-0000-4000-8000-00000000000a'$$), 0::bigint,
  'CA-14 : un enfant ne supprime pas le foyer');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","session_id":"s-test"}', true);
select is(pg_temp.lignes_touchees($$delete from public.families where id = 'a0000000-0000-4000-8000-00000000000a'$$), 0::bigint,
  'CA-14 : un parent de B ne supprime pas le foyer A');
select is((select count(*) from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 0::bigint, 'CA-14 : le foyer A est invisible depuis B');
select throws_ok($$update public.families set deletion_started_at = now() where id = 'b0000000-0000-4000-8000-00000000000b'$$,
  '42501', 'deletion_marker_forbidden', 'CA-14 : un parent de B ne ferme pas son foyer à la main');
set local role anon; select set_config('request.jwt.claims', '{}', true);
select throws_ok($$select * from public.family_deletion_jobs$$, '42501', null, 'CA-11a : lecture du journal refusée à anon');
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000a1')$$, '42501', null, 'CA-14 : anon ne démarre pas de suppression');
reset role;
select is((select count(*) from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 1::bigint, 'CA-14 : le foyer A existe toujours');

-- ── Démarrage atomique par le serveur (CA-10, CA-11a) ─────────────────────────────────────────────────────────
set local role service_role;
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000c1')$$, 'P0001', 'parent_only', 'CA-04 : un enfant ne démarre pas la suppression');
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000f1')$$, 'P0001', 'not_in_family', 'CA-05 : un parent sans foyer est refusé');
select is((select count(*) from public.family_deletion_jobs), 0::bigint, 'CA-04/05 : aucun job créé par les refus');
select is((select deletion_started_at from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), null::timestamptz, 'CA-04 : aucun marqueur posé par les refus');
select lives_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000a1')$$, 'CA-10 : démarrage par PA1');
select is((select count(*) from public.family_deletion_jobs), 1::bigint, 'CA-10 : un seul job créé');
select is((select family_id from public.family_deletion_jobs where initiated_by = '00000000-0000-4000-8000-0000000000a1'),
  'a0000000-0000-4000-8000-00000000000a'::uuid, 'CA-10 : le job vise le foyer de l''initiateur');
select is((select member_ids from public.family_deletion_jobs), array['00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2',
  '00000000-0000-4000-8000-0000000000c1']::uuid[], 'CA-10 : les IDs capturés sont ceux des seuls membres de A');
select is((select phase from public.family_deletion_jobs), 'prepared', 'CA-10 : phase initiale');
select is((select storage_roots from public.family_deletion_jobs), array['task-evidence/a0000000-0000-4000-8000-00000000000a',
  'avatars/00000000-0000-4000-8000-0000000000a1', 'avatars/00000000-0000-4000-8000-0000000000a2', 'avatars/00000000-0000-4000-8000-0000000000c1'],
  'CA-08 : racines Storage = dossier du foyer + un avatar par membre, aucun préfixe de B');
select isnt((select deletion_started_at from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), null::timestamptz, 'CA-10 : marqueur posé');
select is((select deletion_started_at from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), null::timestamptz, 'CA-10 : B non marqué');
select throws_ok($$select public.begin_family_deletion('00000000-0000-4000-8000-0000000000a2')$$, 'P0001', 'deletion_in_progress',
  'CA-11 : un autre parent ne reprend pas le job de PA1');
select is((select count(*) from public.family_deletion_jobs), 1::bigint, 'CA-11 : toujours un seul job');
reset role;

-- ── Adhésions fermées après le marqueur (CA-07) ──────────────────────────────────────────────────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000f1","session_id":"s-test"}', true);
select throws_ok($$select * from public.join_family_by_invite_code('aaaa1111')$$, 'P0001', 'invalid_invite_code',
  'CA-07 : adhésion par code refusée après le marqueur');
reset role;
select throws_ok($$select public.attach_child_to_family('00000000-0000-4000-8000-0000000000f2', 'a0000000-0000-4000-8000-00000000000a')$$,
  'P0001', 'family_deleting', 'CA-07 : rattachement d''un enfant refusé après le marqueur');
select is((select count(*) from public.profiles where user_id in ('00000000-0000-4000-8000-0000000000f1', '00000000-0000-4000-8000-0000000000f2')
  and family_id is not null), 0::bigint, 'CA-07 : aucun profil rattaché à A après le marqueur');

-- ── Envois Storage refusés après le marqueur, B inchangé (CA-08b) ────────────────────────────────────────────
set local role authenticated; select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000000a5/tardive.jpg')$$,
  '42501', null, 'CA-08b : preuve refusée au parent de A après le marqueur');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000a1/avatar3')$$,
  '42501', null, 'CA-08b : insertion d''avatar refusée après le marqueur');
select throws_ok($$update storage.objects set metadata = '{"a":1}'::jsonb where bucket_id = 'avatars' and name = '00000000-0000-4000-8000-0000000000a1/avatar'$$,
  '42501', null, 'CA-08b : remplacement d''avatar refusé après le marqueur');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000000a5/enfant-tardive.jpg')$$,
  '42501', null, 'CA-08b : preuve refusée à l''enfant de A après le marqueur');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000b1","session_id":"s-test"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values ('task-evidence', 'b0000000-0000-4000-8000-00000000000b/b5000000-0000-4000-8000-0000000000b5/nouvelle.jpg')$$,
  'CA-08b : B peut toujours envoyer une preuve');
select lives_ok($$insert into storage.objects (bucket_id, name) values ('avatars', '00000000-0000-4000-8000-0000000000b1/avatar')$$,
  'CA-08b : B peut toujours envoyer un avatar');
reset role;

-- ── Cascade complète dans l'ordre du job (CA-10, CA-11a) ─────────────────────────────────────────────────────
-- Ordre de l'Edge Function : autres comptes, foyer, puis initiateur en dernier.
select lives_ok($$delete from auth.users where id in ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1')$$,
  'CA-10 : suppression des autres comptes du foyer');
select is((select count(*) from public.family_deletion_jobs), 1::bigint, 'CA-11 : le job survit à la suppression des autres comptes');
select lives_ok($$delete from public.families where id = 'a0000000-0000-4000-8000-00000000000a'$$, 'CA-10 : suppression de la ligne families');
select is((select family_id from public.profiles where user_id = '00000000-0000-4000-8000-0000000000a1'), null::uuid,
  'CA-11 : le profil de l''initiateur survit, détaché, pour la reprise');
select is((select count(*) from public.family_deletion_jobs), 1::bigint, 'CA-11 : le job survit à la suppression du foyer');
select lives_ok($$delete from auth.users where id = '00000000-0000-4000-8000-0000000000a1'$$, 'CA-10 : l''initiateur est supprimé en dernier');
select is((select count(*) from public.family_deletion_jobs), 0::bigint, 'CA-11a : la FK efface le job avec son initiateur');
select is((select count(*) from public.families where id = 'a0000000-0000-4000-8000-00000000000a'), 0::bigint, 'CA-10 : foyer supprimé');
select is((select count(*) from public.house_rules where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.rewards where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.task_templates where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.task_instances where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.penalties_log where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.manual_adjustments where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.savings_goals where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.family_settings where family_id = 'a0000000-0000-4000-8000-00000000000a')
  + (select count(*) from public.profiles where family_id = 'a0000000-0000-4000-8000-00000000000a'), 0::bigint,
  'CA-10 : aucune ligne ne conserve le family_id de A');
select is((select count(*) from public.profiles where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1'))
  + (select count(*) from public.user_roles where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1'))
  + (select count(*) from auth.users where id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1'))
  + (select count(*) from public.device_tokens where user_id in ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1'))
  + (select count(*) from public.notifications where user_id in ('00000000-0000-4000-8000-0000000000a2', '00000000-0000-4000-8000-0000000000c1'))
  + (select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000c1')
  + (select count(*) from public.reward_redemptions where child_id = '00000000-0000-4000-8000-0000000000c1')
  + (select count(*) from public.child_stats where child_id = '00000000-0000-4000-8000-0000000000c1'), 0::bigint,
  'CA-10 : profils, rôles, comptes auth et données personnelles des membres de A supprimés');
select is((select count(*) from public.task_evidence_photos where id = 'a6000000-0000-4000-8000-0000000000a6'), 0::bigint,
  'CA-10 : la photo de preuve de A part avec ses tâches');
-- Foyer B et témoin C intacts.
select is((select count(*) from public.families where id in ('b0000000-0000-4000-8000-00000000000b', 'c0000000-0000-4000-8000-00000000000c')), 2::bigint,
  'CA-10 : les foyers B et C subsistent');
select is((select count(*) from public.profiles where user_id in ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1')
  and family_id = 'b0000000-0000-4000-8000-00000000000b')
  + (select count(*) from public.house_rules where id = 'e0000000-0000-4000-8000-0000000000e2')
  + (select count(*) from public.rewards where id = 'f0000000-0000-4000-8000-0000000000f2')
  + (select count(*) from public.task_templates where id = '70000000-0000-4000-8000-000000000073')
  + (select count(*) from public.task_instances where id = 'b5000000-0000-4000-8000-0000000000b5')
  + (select count(*) from public.task_evidence_photos where id = 'b6000000-0000-4000-8000-0000000000b6')
  + (select count(*) from public.penalties_log where id = 'b7000000-0000-4000-8000-0000000000b1')
  + (select count(*) from public.reward_redemptions where id = 'b8000000-0000-4000-8000-0000000000b1')
  + (select count(*) from public.manual_adjustments where family_id = 'b0000000-0000-4000-8000-00000000000b')
  + (select count(*) from public.child_badges where child_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.savings_goals where child_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.device_tokens where user_id = '00000000-0000-4000-8000-0000000000d1')
  + (select count(*) from public.notifications where user_id = '00000000-0000-4000-8000-0000000000d1' and title = 'Pour CB'),
  14::bigint, 'CA-10 : toutes les données de B sont intactes');
select is((select deletion_started_at from public.families where id = 'b0000000-0000-4000-8000-00000000000b'), null::timestamptz, 'CA-10 : B jamais marqué');

select * from finish();
rollback;
