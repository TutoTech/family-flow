-- Génération des tâches du jour : une seule instance par modèle et par jour (index unique + ON CONFLICT),
-- et dédoublonnage des instances existantes en conservant la plus avancée (WORK-458).
-- Données fictives, annulées en fin de transaction.
-- Foyers A (…0a) et B (…0b) ; PA (…a1) parent de A, CA (…c1) enfant de A ; PB (…b1) parent de B, CB (…d1) enfant de B.
-- Modèles quotidiens : T1 (…091) et T2 (…092) dans A, assignés à CA ; T3 (…093) dans B, assigné à CB.
-- Fuseau par défaut Europe/Paris : « aujourd'hui » vaut (now() at time zone 'Europe/Paris')::date.
begin;
select plan(30);

insert into public.families (id, name, invite_code) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa4581'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb4582');
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '@example.test', json_build_object('name', k, 'role', r)
from (values ('a1', 'parent'), ('c1', 'child'), ('b1', 'parent'), ('d1', 'child')) u(k, r);
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id in
  ('00000000-0000-4000-8000-0000000000a1', '00000000-0000-4000-8000-0000000000c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id in
  ('00000000-0000-4000-8000-0000000000b1', '00000000-0000-4000-8000-0000000000d1');

insert into public.task_templates (id, family_id, assigned_to_user_id, title, recurrence_type, due_time, points_reward, created_by_user_id) values
  ('70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   'Modèle T1', 'daily', '18:00', 10, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000092', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   'Modèle T2', 'daily', '18:00', 10, '00000000-0000-4000-8000-0000000000a1'),
  ('70000000-0000-4000-8000-000000000093', 'b0000000-0000-4000-8000-00000000000b', '00000000-0000-4000-8000-0000000000d1',
   'Modèle T3', 'daily', '18:00', 10, '00000000-0000-4000-8000-0000000000b1');

create temp table jour on commit drop as select (now() at time zone 'Europe/Paris')::date as d;

-- ===== Partie génération (index présent) =====

-- CA-01 : l'index unique existe, sans prédicat, sur exactement (task_template_id, scheduled_for_date).
select ok((
  select i.indisunique and i.indpred is null
    and array(select a.attname::text from unnest(i.indkey) with ordinality k(attnum, n)
              join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum order by k.n)
        = array['task_template_id', 'scheduled_for_date']
  from pg_index i
  join pg_class c on c.oid = i.indexrelid
  join pg_namespace s on s.oid = c.relnamespace
  where s.nspname = 'public' and c.relname = 'idx_task_instances_template_date_unique'),
  'CA-01 : index unique (task_template_id, scheduled_for_date)');

-- CA-02 : une insertion directe d'un doublon est refusée.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
select 'a5000000-0000-4000-8000-000000000001', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1', d, now() from jour;
select throws_ok(
  $$insert into public.task_instances (task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
    select '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
      '00000000-0000-4000-8000-0000000000c1', d, now() from jour$$,
  '23505', null, 'CA-02 : doublon direct refusé (23505)');
select is((select count(*) from public.task_instances, jour
  where task_template_id = '70000000-0000-4000-8000-000000000091' and scheduled_for_date = d), 1::bigint,
  'CA-02 : doublon direct refusé (23505), une seule instance de T1 aujourd''hui');
delete from public.task_instances where family_id = 'a0000000-0000-4000-8000-00000000000a';

-- CA-03 : deux appels du parent puis un appel de l'enfant, une instance par modèle.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000a1","role":"authenticated"}', true);
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'CA-03 : appels successifs parent puis enfant, premier appel du parent');
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'CA-03 : appels successifs parent puis enfant, second appel du parent');
select set_config('request.jwt.claims', '{"sub":"00000000-0000-4000-8000-0000000000c1","role":"authenticated"}', true);
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'CA-03 : appels successifs parent puis enfant, appel de l''enfant');
reset role;
select is((select count(*) from public.task_instances, jour
  where task_template_id = '70000000-0000-4000-8000-000000000091' and scheduled_for_date = d and status = 'pending'), 1::bigint,
  'CA-03 : appels successifs parent puis enfant, une instance par modèle (T1, pending)');
select is((select count(*) from public.task_instances, jour
  where task_template_id = '70000000-0000-4000-8000-000000000092' and scheduled_for_date = d and status = 'pending'), 1::bigint,
  'CA-03 : appels successifs parent puis enfant, une instance par modèle (T2, pending)');
-- Le foyer reçoit aussi des modèles d'exemple (tr_seed_example_tasks) : aucun d'eux n'est en double non plus.
select is((select count(*) from (select 1 from public.task_instances, jour
  where family_id = 'a0000000-0000-4000-8000-00000000000a' and scheduled_for_date = d
  group by task_template_id having count(*) > 1) x), 0::bigint,
  'CA-03 : appels successifs parent puis enfant, une instance par modèle (aucun modèle en double dans A)');

-- CA-04 : appel après une insertion manuelle, ni doublon ni modification de l'instance existante.
delete from public.task_instances t using jour
  where t.family_id = 'a0000000-0000-4000-8000-00000000000a' and t.scheduled_for_date = jour.d;
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status, updated_at)
select 'a5000000-0000-4000-8000-000000000004', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
  '00000000-0000-4000-8000-0000000000c1', d, now(), 'awaiting_validation', '2026-01-01 10:00:00+00' from jour;
set local role service_role;
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'CA-04 : appel après insertion manuelle, pas de doublon (appel service_role)');
reset role;
select is((select array_agg(id::text) from public.task_instances, jour
  where task_template_id = '70000000-0000-4000-8000-000000000091' and scheduled_for_date = d),
  array['a5000000-0000-4000-8000-000000000004'],
  'CA-04 : appel après insertion manuelle, pas de doublon (T1 : seule l''instance manuelle)');
select ok((select status = 'awaiting_validation' and updated_at = '2026-01-01 10:00:00+00'
  from public.task_instances where id = 'a5000000-0000-4000-8000-000000000004'),
  'CA-04 : appel après insertion manuelle, pas de doublon (instance manuelle inchangée)');
select is((select count(*) from public.task_instances, jour
  where task_template_id = '70000000-0000-4000-8000-000000000092' and scheduled_for_date = d), 1::bigint,
  'CA-04 : appel après insertion manuelle, pas de doublon (T2 créée)');

-- CA-12 : droits des fonctions.
select ok(not has_function_privilege('anon', 'private.dedoublonner_instances_taches()', 'EXECUTE'),
  'CA-12 : droits des fonctions (anon ne peut pas dédoublonner)');
select ok(not has_function_privilege('authenticated', 'private.dedoublonner_instances_taches()', 'EXECUTE'),
  'CA-12 : droits des fonctions (authenticated ne peut pas dédoublonner)');
select ok(not has_function_privilege('service_role', 'private.dedoublonner_instances_taches()', 'EXECUTE'),
  'CA-12 : droits des fonctions (service_role ne peut pas dédoublonner)');
select ok(not has_function_privilege('anon', 'private.generate_daily_task_instances_impl(uuid)', 'EXECUTE'),
  'CA-12 : droits des fonctions (anon ne peut pas exécuter l''implémentation)');
select ok(has_function_privilege('authenticated', 'private.generate_daily_task_instances_impl(uuid)', 'EXECUTE'),
  'CA-12 : droits des fonctions (authenticated peut exécuter l''implémentation)');
select ok((select prosecdef and 'search_path=public, pg_temp' = any(proconfig)
  from pg_proc where oid = 'private.generate_daily_task_instances_impl(uuid)'::regprocedure),
  'CA-12 : droits des fonctions (implémentation SECURITY DEFINER, search_path figé)');

-- ===== Partie dédoublonnage (schéma N-1 : index supprimé, restauré par le rollback final) =====
-- Ne plus appeler la génération jusqu'à la recréation de l'index (CA-11) : son ON CONFLICT exige l'index.
drop index public.idx_task_instances_template_date_unique;

-- J = aujourd'hui - 2. T1 à J : i1 pending, i2 validated (updated_at le plus ancien), i3 awaiting_validation.
-- T2 à J : j1 et j2 pending. Instances uniques : u1 (T1 à J-1, foyer A), u2 (T3 à J, foyer B).
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at, status, updated_at)
select v.id::uuid, v.tpl::uuid, v.fam::uuid, v.usr::uuid, jour.d - v.decalage, now() - interval '2 days',
  v.st::public.task_status, now() - v.age
from jour, (values
  ('e1000000-0000-4000-8000-0000000000e1', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 2, 'pending', interval '2 hours'),
  ('e1000000-0000-4000-8000-0000000000e2', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 2, 'validated', interval '5 hours'),
  ('e1000000-0000-4000-8000-0000000000e3', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 2, 'awaiting_validation', interval '1 hour'),
  ('e2000000-0000-4000-8000-0000000000f1', '70000000-0000-4000-8000-000000000092', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 2, 'pending', interval '3 hours'),
  ('e2000000-0000-4000-8000-0000000000f2', '70000000-0000-4000-8000-000000000092', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 2, 'pending', interval '1 hour'),
  ('e3000000-0000-4000-8000-0000000000a1', '70000000-0000-4000-8000-000000000091', 'a0000000-0000-4000-8000-00000000000a',
   '00000000-0000-4000-8000-0000000000c1', 3, 'pending', interval '4 hours'),
  ('e3000000-0000-4000-8000-0000000000b2', '70000000-0000-4000-8000-000000000093', 'b0000000-0000-4000-8000-00000000000b',
   '00000000-0000-4000-8000-0000000000d1', 2, 'pending', interval '4 hours')
) v(id, tpl, fam, usr, decalage, st, age);

-- Photo de preuve rattachée au doublon i3, pénalité rattachée au doublon i1.
insert into public.task_evidence_photos (id, task_instance_id, uploaded_by_user_id, storage_key, mime_type) values
  ('f0000000-0000-4000-8000-0000000000f8', 'e1000000-0000-4000-8000-0000000000e3', '00000000-0000-4000-8000-0000000000c1',
   'a/preuve.jpg', 'image/jpeg');
insert into public.penalties_log (id, family_id, child_id, task_instance_id, points_amount, wallet_amount, custom_title) values
  ('f0000000-0000-4000-8000-0000000000f9', 'a0000000-0000-4000-8000-00000000000a', '00000000-0000-4000-8000-0000000000c1',
   'e1000000-0000-4000-8000-0000000000e1', 5, 0.50, 'Modèle T1');

create temp table soldes_avant on commit drop as
  select current_points, wallet_balance, total_points_earned from public.child_stats
  where child_id = '00000000-0000-4000-8000-0000000000c1';
create temp table uniques_avant on commit drop as
  select id, status, updated_at, scheduled_for_date from public.task_instances
  where id in ('e3000000-0000-4000-8000-0000000000a1', 'e3000000-0000-4000-8000-0000000000b2');
create temp table premier_appel on commit drop as select private.dedoublonner_instances_taches() as n;

-- CA-06 : la plus avancée (validated) est conservée.
select is((select array_agg(t.id::text) from public.task_instances t, jour
  where t.task_template_id = '70000000-0000-4000-8000-000000000091' and t.scheduled_for_date = jour.d - 2),
  array['e1000000-0000-4000-8000-0000000000e2'],
  'CA-06 : la plus avancée (validated) est conservée');

-- CA-07 : à statut égal, la plus récemment modifiée est conservée.
select is((select array_agg(t.id::text) from public.task_instances t, jour
  where t.task_template_id = '70000000-0000-4000-8000-000000000092' and t.scheduled_for_date = jour.d - 2),
  array['e2000000-0000-4000-8000-0000000000f2'],
  'CA-07 : statut égal, updated_at le plus récent conservé');

-- CA-08 : la photo du doublon supprimé est rattachée à l'instance conservée.
select is((select task_instance_id::text from public.task_evidence_photos where id = 'f0000000-0000-4000-8000-0000000000f8'),
  'e1000000-0000-4000-8000-0000000000e2',
  'CA-08 : photo du doublon rattachée à l''instance conservée');

-- CA-09 : la pénalité est conservée sans instance, les soldes ne changent pas.
select ok((select task_instance_id is null and points_amount = 5 and wallet_amount = 0.50
  from public.penalties_log where id = 'f0000000-0000-4000-8000-0000000000f9'),
  'CA-09 : pénalité conservée, soldes inchangés (pénalité détachée)');
select ok((select (s.current_points, s.wallet_balance, s.total_points_earned)
    = (b.current_points, b.wallet_balance, b.total_points_earned)
  from public.child_stats s, soldes_avant b where s.child_id = '00000000-0000-4000-8000-0000000000c1'),
  'CA-09 : pénalité conservée, soldes inchangés (child_stats)');

-- CA-10 : instances uniques et foyer B intacts, 3 suppressions (i1, i3, j1).
select ok((select count(*) = 2 from public.task_instances t join uniques_avant u using (id)
  where (t.status, t.updated_at, t.scheduled_for_date) = (u.status, u.updated_at, u.scheduled_for_date)),
  'CA-10 : instances uniques et foyer B intacts, 3 suppressions (instances intactes)');
select is((select n from premier_appel), 3,
  'CA-10 : instances uniques et foyer B intacts, 3 suppressions (valeur renvoyée)');

-- CA-11 : second appel sans effet, index recréable.
select is(private.dedoublonner_instances_taches(), 0,
  'CA-11 : second appel sans effet, index recréable (0 suppression)');
select lives_ok(
  $$create unique index idx_task_instances_template_date_unique on public.task_instances (task_template_id, scheduled_for_date)$$,
  'CA-11 : second appel sans effet, index recréable (création de l''index)');

-- Après recréation de l'index, la génération refonctionne sans doublon pour le jour courant.
set local role service_role;
select lives_ok($$select public.generate_daily_task_instances('a0000000-0000-4000-8000-00000000000a')$$,
  'CA-04 : appel après insertion manuelle, pas de doublon (nouvel appel après recréation de l''index)');
reset role;
select is((select count(*) from (select 1 from public.task_instances, jour
  where family_id = 'a0000000-0000-4000-8000-00000000000a' and scheduled_for_date = d
  group by task_template_id having count(*) > 1) x), 0::bigint,
  'CA-04 : appel après insertion manuelle, pas de doublon (aucun modèle en double après recréation de l''index)');

select * from finish();
rollback;
