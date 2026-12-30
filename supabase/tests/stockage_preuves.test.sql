-- Stockage des photos de preuve (WORK-489) : limites du bucket task-evidence, politique INSERT bornée au
-- dossier <family_id>/<task_instance_id>/ d'une tâche du foyer, et liste des orphelins pour la purge.
-- Données fictives, annulées en fin de transaction.
-- Foyer A (…0a) : parent PA (…a1), enfant CA (…c1). Foyer B (…0b) : parent PB (…b1), enfant CB (…d1).
begin;
select plan(14);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa4890', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb4890', 'family');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
-- Preuve PIN récente (< 5 min) pour la session « s-test » que portent les claims de ce fichier.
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

insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000489', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1', 'Modèle A', '18:00', '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-0000000004b9', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1', 'Modèle B', '18:00', '00000000-0000-4000-8000-0000000000b1');
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('a5000000-0000-4000-8000-0000000004a9', '70000000-0000-4000-8000-000000000489', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', current_date, now() + interval '1 day'),
  ('b5000000-0000-4000-8000-0000000004b9', '70000000-0000-4000-8000-0000000004b9', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', current_date, now() + interval '1 day');

-- ── CA-01 / CA-02 : limites du bucket ────────────────────────────────────────────────────────────────────────
select is((select file_size_limit from storage.buckets where id = 'task-evidence'), 5242880::bigint,
  'CA-01 : task-evidence limité à 5 Mio');
select is((select allowed_mime_types from storage.buckets where id = 'task-evidence'),
  array['image/jpeg', 'image/png', 'image/webp', 'image/gif']::text[],
  'CA-02 : task-evidence n''accepte que les 4 types image');

-- ── CA-03…CA-10 : POLITIQUE INSERT (chemin réel) ────────────────────────────────────────────────────────────
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","session_id":"s-test"}', true);
select throws_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/99999999-0000-4000-8000-000000000000/1.jpg')$$,
  '42501', null, 'CA-03 : tâche inexistante refusée');
select throws_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/b5000000-0000-4000-8000-0000000004b9/1.jpg')$$,
  '42501', null, 'CA-04 : tâche d''un autre foyer refusée');
select lives_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/1.jpg')$$,
  'CA-05 : dépôt dans sa propre tâche accepté (parent)');
select throws_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/../b0000000-0000-4000-8000-00000000000b/x.jpg')$$,
  '42501', null, 'CA-07 : traversée .. refusée');
select throws_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/x.jpg')$$,
  '42501', null, 'CA-08 : chemin sans tâche refusé');
select lives_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/sous/dossier.jpg')$$,
  'CA-09 : sous-dossier sous la tâche toléré (profondeur > 3)');
select throws_ok($$insert into storage.objects (bucket_id, name) values ('other-bucket', 'a0000000-0000-4000-8000-00000000000a/a/x')$$,
  '42501', null, 'CA-10 : bucket inconnu refusé');
-- CA-06 : l'enfant de A dépose dans la tâche de son foyer.
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","session_id":"s-test"}', true);
select lives_ok($$insert into storage.objects (bucket_id, name) values
    ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/enfant.jpg')$$,
  'CA-06 : l''enfant dépose dans sa tâche du foyer');
reset role;

-- ── CA-11 / CA-12 / CA-13 : liste des orphelins ─────────────────────────────────────────────────────────────
-- Objets propriétaires (anciens, > 24 h) de formes variées.
insert into storage.objects (bucket_id, name, created_at) values
  ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/vieux.jpg', now() - interval '3 days'),
  ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/avec-ligne.jpg', now() - interval '3 days'),
  ('task-evidence', 'avatars/ancien-avatar.png', now() - interval '3 days'),
  ('task-evidence', 'trop-court.jpg', now() - interval '3 days'),
  ('task-evidence', 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/recent.jpg', now());
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key) values
  ('a6000000-0000-4000-8000-0000000004a9', 'a5000000-0000-4000-8000-0000000004a9',
   '00000000-0000-4000-8000-0000000000c1',
   'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/avec-ligne.jpg');

select is((select count(*) from public.list_orphan_evidence_objects(500)), 1::bigint,
  'CA-11 : un seul objet orphelin (gabarit UUID, > 24 h, sans ligne)');
select is((select name from public.list_orphan_evidence_objects(500)),
  'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/vieux.jpg',
  'CA-11 : l''objet renvoyé est l''orphelin attendu, pas avatars/… ni le chemin court ni le récent');
select is((select count(*) from public.list_orphan_evidence_objects(500)
  where name = 'a0000000-0000-4000-8000-00000000000a/a5000000-0000-4000-8000-0000000004a9/avec-ligne.jpg'), 0::bigint,
  'CA-12 : un objet qui a une ligne task_evidence_photos n''est pas proposé');
select ok(not has_function_privilege('authenticated', 'public.list_orphan_evidence_objects(int)', 'execute')
  and not has_function_privilege('anon', 'public.list_orphan_evidence_objects(int)', 'execute')
  and has_function_privilege('service_role', 'public.list_orphan_evidence_objects(int)', 'execute'),
  'CA-13 : list_orphan_evidence_objects réservée à service_role');

select * from finish();
rollback;
