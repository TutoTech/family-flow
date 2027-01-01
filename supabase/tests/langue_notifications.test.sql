-- WORK-467 : chaque nouvelle notification est écrite dans la langue de son destinataire (fr ou en), sans toucher aux
-- fonctions qui la créent. Données fictives, annulées en fin de transaction.
-- Foyer A (…0a) : parents PA « Alex » (…a1) et PA2 « Sam » (…a2), enfant « Lea » (…c1).
-- Foyer B (…0b) : parent PB « Bea » (…b1), enfant « Tom » (…d1).
begin;
select plan(59);

insert into public.families (id, name, invite_code, plan) values
  ('a0000000-0000-4000-8000-00000000000a', 'Foyer A', 'aaaa4670', 'family'),
  ('b0000000-0000-4000-8000-00000000000b', 'Foyer B', 'bbbb4670', 'family');
update public.family_settings set timezone = 'America/Montreal' where family_id = 'a0000000-0000-4000-8000-00000000000a';
-- handle_new_user crée le profil (sans foyer) et le rôle.
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000000' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', k || '.langue@example.test', json_build_object('name', n, 'role', r)
from (values ('a1', 'Alex', 'parent'), ('a2', 'Sam', 'parent'), ('b1', 'Bea', 'parent'),
  ('c1', 'Lea', 'child'), ('d1', 'Tom', 'child')) u(k, n, r);
-- Preuve PIN récente des parents de fixture pour la session « s-test », celle des claims JWT de ce fichier.
insert into private.parent_pins (user_id, pin_hash)
select ur.user_id, 'fixture' from public.user_roles ur where ur.role = 'parent'
on conflict (user_id) do nothing;
insert into private.parent_pin_proofs (user_id, session_id, verified_at)
select ur.user_id, 's-test', now() from public.user_roles ur where ur.role = 'parent'
on conflict (user_id, session_id) do update set verified_at = now();

create function pg_temp.uid(_k text) returns uuid language sql immutable as $f$
  select ('00000000-0000-4000-8000-0000000000' || _k)::uuid
$f$;
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a'
  where user_id in (pg_temp.uid('a1'), pg_temp.uid('a2'));
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = pg_temp.uid('b1');
update public.profiles set family_id = 'a0000000-0000-4000-8000-00000000000a' where user_id = pg_temp.uid('c1');
update public.profiles set family_id = 'b0000000-0000-4000-8000-00000000000b' where user_id = pg_temp.uid('d1');

insert into public.rewards (id, family_id, title, cost_points) values
  ('e0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'Cinéma', 50),
  ('e0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', 'Secret B', 10);
insert into public.house_rules (id, family_id, label, points_penalty) values
  ('f0000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', 'Écrans', 8),
  ('f0000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', 'Secret B', 3);
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, created_by_user_id) values
  ('70000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', pg_temp.uid('c1'), 'Ranger', '18:00', pg_temp.uid('a1')),
  ('70000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', pg_temp.uid('d1'), 'Secret B', '18:00', pg_temp.uid('b1'));
-- Instances à échéance fixe, pour le rappel (23:00 UTC en janvier = 18:00 à Montréal).
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at) values
  ('71000000-0000-4000-8000-00000000000a', '70000000-0000-4000-8000-00000000000a', 'a0000000-0000-4000-8000-00000000000a', pg_temp.uid('c1'), '2027-01-15', '2027-01-15 23:00:00+00'),
  ('71000000-0000-4000-8000-00000000000b', '70000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', pg_temp.uid('d1'), '2027-01-15', '2027-01-15 23:00:00+00');
insert into public.penalties_log (id, family_id, child_id, custom_title, points_amount) values
  ('90000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', pg_temp.uid('d1'), 'Secret B', 1);
insert into public.manual_adjustments (id, family_id, child_id, parent_id, type, points_amount, reason) values
  ('80000000-0000-4000-8000-00000000000b', 'b0000000-0000-4000-8000-00000000000b', pg_temp.uid('d1'), pg_temp.uid('b1'), 'add_points', 1, 'Secret B');

create temp sequence jour;

create function pg_temp.session(_k text) returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims',
    json_build_object('sub', pg_temp.uid(_k), 'role', 'authenticated', 'session_id', 's-test')::text, true);
  set local role authenticated;
end $f$;

-- Notifications reçues par un compte depuis le dernier scénario : « titre | texte », doublons compris.
create function pg_temp.recu(_k text) returns text language sql as $f$
  select coalesce(string_agg(title || ' | ' || body, ' ;; '), '') from public.notifications where user_id = pg_temp.uid(_k)
$f$;

-- Langue enregistrée de PA, PA2 et de l'enfant de A.
create function pg_temp.langues(_pa text, _pa2 text, _enfant text) returns void language sql as $f$
  update public.profiles set locale = case user_id when pg_temp.uid('a1') then _pa when pg_temp.uid('a2') then _pa2 else _enfant end
  where user_id in (pg_temp.uid('a1'), pg_temp.uid('a2'), pg_temp.uid('c1'))
$f$;

-- Rejoue le parcours réel qui crée un type de notification, avec la session de son auteur.
create function pg_temp.jouer(_type text, _titre text default 'Ranger', _montant numeric default null) returns void
language plpgsql as $f$
declare
  _famille constant uuid := 'a0000000-0000-4000-8000-00000000000a';
  _id uuid := gen_random_uuid();
begin
  if _type = 'task_completed' then
    insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
    values (_id, '70000000-0000-4000-8000-00000000000a', _famille, pg_temp.uid('c1'),
      current_date + 1 + nextval('jour')::int, now() + interval '2 days');
    delete from public.notifications;
    perform pg_temp.session('c1');
    -- L'enfant ne passe jamais directement à « done » (garde serveur) : il soumet sa tâche à validation.
    update public.task_instances set status = 'awaiting_validation' where id = _id;
  elsif _type = 'redemption_requested' then
    delete from public.notifications;
    perform pg_temp.session('c1');
    insert into public.reward_redemptions (reward_id, child_id)
    values ('e0000000-0000-4000-8000-00000000000a', pg_temp.uid('c1'));
  elsif _type = 'reward_approved' then
    update public.child_stats set current_points = 100 where child_id = pg_temp.uid('c1');
    insert into public.reward_redemptions (id, reward_id, child_id)
    values (_id, 'e0000000-0000-4000-8000-00000000000a', pg_temp.uid('c1'));
    delete from public.notifications;
    perform pg_temp.session('a1');
    update public.reward_redemptions set status = 'approved' where id = _id;
  elsif _type in ('penalty', 'overdue_penalty') then
    delete from public.notifications;
    perform pg_temp.session('a1');
    insert into public.penalties_log (family_id, child_id, logged_by_parent_id, rule_id, custom_title, points_amount)
    values (_famille, pg_temp.uid('c1'), pg_temp.uid('a1'),
      case when _type = 'penalty' then 'f0000000-0000-4000-8000-00000000000a'::uuid end,
      case when _type = 'overdue_penalty' then _titre end,
      case when _type = 'overdue_penalty' then 7 end);
  elsif _type = 'task_assigned' then
    delete from public.notifications;
    perform pg_temp.session('a1');
    insert into public.task_templates (family_id, assigned_to_user_id, title, due_time, created_by_user_id)
    values (_famille, pg_temp.uid('c1'), _titre, '18:00', pg_temp.uid('a1'));
  elsif _type in ('add_points', 'remove_points', 'add_money', 'remove_money') then
    delete from public.notifications;
    perform pg_temp.session('a1');
    insert into public.manual_adjustments (family_id, child_id, parent_id, type, points_amount, wallet_amount, reason)
    values (_famille, pg_temp.uid('c1'), pg_temp.uid('a1'), _type::public.adjustment_type,
      case when _type in ('add_points', 'remove_points') then _montant else 0 end,
      case when _type in ('add_money', 'remove_money') then _montant else 0 end,
      case when _type like 'add%' then 'Aide' else 'Erreur' end);
  elsif _type = 'task_reminder' then
    delete from public.notifications;
    set local role service_role;
    -- Même ligne que supabase/functions/task-reminders.
    insert into public.notifications (user_id, title, body, type, metadata)
    values (pg_temp.uid('c1'), '⏰ Rappel de tâche', 'N''oublie pas : "Ranger" est à faire avant 18:00 !',
      'task_reminder', jsonb_build_object('task_instance_id', '71000000-0000-4000-8000-00000000000a'));
  end if;
  reset role;
end $f$;

-- Insère une notification « brute » (texte témoin) comme le ferait service_role et renvoie ce qui est enregistré.
create function pg_temp.brute(_type text, _meta jsonb, _k text default 'c1') returns text language plpgsql as $f$
declare _recu text;
begin
  set local role service_role;
  insert into public.notifications (user_id, title, body, type, metadata)
  values (pg_temp.uid(_k), 'T', 'B', _type, _meta) returning title || ' | ' || body into _recu;
  reset role;
  return _recu;
end $f$;

-- Parcours parent.
select pg_temp.langues('en', 'fr', 'en');
select pg_temp.jouer('task_completed');
select is(pg_temp.recu('a1'), 'Task completed | Lea completed the task "Ranger"',
  'CA-01 : le parent anglophone apprend en anglais que la tâche est terminée');
select is(pg_temp.recu('a2'), 'Tâche complétée | Lea a terminé la tâche "Ranger"',
  'CA-03 : le parent francophone du même foyer reçoit le français, une seule fois');
select pg_temp.langues('fr', 'en', 'en');
select pg_temp.jouer('task_completed');
select is(pg_temp.recu('a1'), 'Tâche complétée | Lea a terminé la tâche "Ranger"', 'CA-03 : premier parent en français');
select is(pg_temp.recu('a2'), 'Task completed | Lea completed the task "Ranger"', 'CA-03 : second parent en anglais');

select pg_temp.langues('en', 'en', 'en');
select pg_temp.jouer('redemption_requested');
select is(pg_temp.recu('a1'), 'Reward request | Lea would like to redeem 50 pts for "Cinéma"',
  'CA-02 : demande de récompense en anglais');

-- Parcours enfant.
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'New task assigned | Alex assigned you the task "Ranger"', 'CA-04 : tâche assignée en anglais');
select pg_temp.jouer('reward_approved');
select is(pg_temp.recu('c1'), 'Reward approved! | Your reward "Cinéma" has been approved!', 'CA-05 : récompense approuvée en anglais');
select pg_temp.jouer('penalty');
select is(pg_temp.recu('c1'), 'Penalty received | You received a penalty "Écrans" (-8 pts)', 'CA-06 : pénalité avec règle en anglais');
select pg_temp.jouer('overdue_penalty');
select is(pg_temp.recu('c1'), '⚠️ Automatic penalty | You lost 7 points because "Ranger" was marked as not done.',
  'CA-07 : pénalité sans règle en anglais');

update public.child_stats set current_points = 20, wallet_balance = 5 where child_id = pg_temp.uid('c1');
select pg_temp.jouer('add_points', _montant => 10);
select is(pg_temp.recu('c1'), 'Bonus! 🌟 | You received a bonus of 10 points. (Aide)', 'CA-08 : bonus de points en anglais');
select is((select current_points from public.child_stats where child_id = pg_temp.uid('c1')), 30, 'CA-08 : le solde augmente de 10');
select pg_temp.jouer('remove_points', _montant => 5);
select is(pg_temp.recu('c1'), 'Adjustment 📉 | Your points have been adjusted: -5 points. (Erreur)', 'CA-09 : retrait de points en anglais');
select pg_temp.jouer('add_money', _montant => 2.50);
select is(pg_temp.recu('c1'), 'Pocket money! 💶 | Your wallet has been credited with €2.50. (Aide)', 'CA-10 : versement en anglais');
select pg_temp.jouer('remove_money', _montant => 1.00);
select is(pg_temp.recu('c1'), 'Adjustment 📉 | Your wallet has been debited by €1.00. (Erreur)', 'CA-11 : retrait d''argent en anglais');
select pg_temp.jouer('task_reminder');
select is(pg_temp.recu('c1'), '⏰ Task reminder | Don''t forget: "Ranger" is due before 18:00!',
  'CA-12 : rappel en anglais, à l''heure du foyer');

-- CA-13 : en français, les textes restent exactement ceux de main (un contrôle par type).
select pg_temp.langues('fr', 'fr', 'fr');
select pg_temp.jouer('task_completed');
select is(pg_temp.recu('a1'), 'Tâche complétée | Lea a terminé la tâche "Ranger"', 'CA-13 : task_completed inchangé');
select pg_temp.jouer('redemption_requested');
select is(pg_temp.recu('a1'), 'Demande de récompense | Lea souhaite échanger 50 pts contre "Cinéma"', 'CA-13 : redemption_requested inchangé');
select pg_temp.jouer('reward_approved');
select is(pg_temp.recu('c1'), 'Récompense approuvée ! | Ta récompense "Cinéma" a été approuvée !', 'CA-13 : reward_approved inchangé');
select pg_temp.jouer('penalty');
select is(pg_temp.recu('c1'), 'Pénalité reçue | Tu as reçu une pénalité "Écrans" (-8 pts)', 'CA-13 : penalty inchangé');
select pg_temp.jouer('overdue_penalty');
select is(pg_temp.recu('c1'), '⚠️ Pénalité automatique | Tu as perdu 7 points car "Ranger" a été marquée comme non faite.', 'CA-13 : overdue_penalty inchangé');
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'Nouvelle tâche assignée | Alex t''a assigné la tâche "Ranger"', 'CA-13 : task_assigned inchangé');
select pg_temp.jouer('add_points', _montant => 10);
select is(pg_temp.recu('c1'), 'Bonus ! 🌟 | Tu as reçu un bonus de 10 points. (Aide)', 'CA-13 : bonus inchangé');
select pg_temp.jouer('task_reminder');
select is(pg_temp.recu('c1'), '⏰ Rappel de tâche | N''oublie pas : "Ranger" est à faire avant 18:00 !', 'CA-13 : task_reminder inchangé');

-- Choix de la langue.
select pg_temp.langues('en', 'en', null);
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'New task assigned | Alex assigned you the task "Ranger"',
  'CA-14 : enfant jamais connecté, langue de son parent');
update public.profiles set created_at = now() - interval '1 day' where user_id = pg_temp.uid('a2');
select pg_temp.langues('en', 'fr', null);
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'Nouvelle tâche assignée | Alex t''a assigné la tâche "Ranger"',
  'CA-14 : entre deux parents, le profil le plus ancien décide');
select pg_temp.langues('en', null, null);
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'New task assigned | Alex assigned you the task "Ranger"',
  'CA-14 : un parent sans langue est ignoré, même plus ancien');
select pg_temp.langues(null, null, null);
update public.profiles set locale = 'en' where user_id = pg_temp.uid('b1');
select pg_temp.jouer('task_assigned');
select is(pg_temp.recu('c1'), 'Nouvelle tâche assignée | Alex t''a assigné la tâche "Ranger"',
  'CA-15 : aucune langue connue dans le foyer (celle du foyer B ne compte pas), français');

-- CA-23 : un identifiant du foyer B ne fait jamais entrer sa donnée dans la notification.
select pg_temp.langues('en', 'en', 'en');
select is(pg_temp.brute('task_reminder', '{"task_instance_id":"71000000-0000-4000-8000-00000000000b"}'), 'T | B',
  'CA-23 : tâche du foyer B, notification inchangée');
select is(pg_temp.brute('task_completed', '{"task_instance_id":"71000000-0000-4000-8000-00000000000b"}', 'a1'), 'T | B',
  'CA-23 : tâche terminée du foyer B');
select is(pg_temp.brute('redemption_requested',
  jsonb_build_object('reward_id', 'e0000000-0000-4000-8000-00000000000b', 'child_id', pg_temp.uid('c1')), 'a1'), 'T | B',
  'CA-23 : récompense du foyer B (demande)');
select is(pg_temp.brute('redemption_requested',
  jsonb_build_object('reward_id', 'e0000000-0000-4000-8000-00000000000a', 'child_id', pg_temp.uid('d1')), 'a1'), 'T | B',
  'CA-23 : child_id du foyer B');
select is(pg_temp.brute('reward_approved', '{"reward_id":"e0000000-0000-4000-8000-00000000000b"}'), 'T | B',
  'CA-23 : récompense du foyer B (approbation)');
select is(pg_temp.brute('penalty', '{"rule_id":"f0000000-0000-4000-8000-00000000000b"}'), 'T | B', 'CA-23 : règle du foyer B');
select is(pg_temp.brute('overdue_penalty', '{"penalty_id":"90000000-0000-4000-8000-00000000000b"}'), 'T | B',
  'CA-23 : pénalité du foyer B');
select is(pg_temp.brute('bonus', '{"adjustment_id":"80000000-0000-4000-8000-00000000000b"}'), 'T | B',
  'CA-23 : ajustement du foyer B');
select is(pg_temp.brute('task_assigned',
  jsonb_build_object('task_template_id', '70000000-0000-4000-8000-00000000000b', 'parent_id', pg_temp.uid('a1'))), 'T | B',
  'CA-23 : modèle du foyer B');
select is(pg_temp.brute('task_assigned',
  jsonb_build_object('task_template_id', '70000000-0000-4000-8000-00000000000a', 'parent_id', pg_temp.uid('b1'))), 'T | B',
  'CA-23 : parent_id du foyer B');
select is(pg_temp.brute('task_assigned',
  jsonb_build_object('task_template_id', '70000000-0000-4000-8000-00000000000a', 'parent_id', null)),
  'New task assigned | A parent assigned you the task "Ranger"', 'CA-23 : témoin, parent sans nom');
select is(pg_temp.brute('task_reminder', '{"task_instance_id":"71000000-0000-4000-8000-0000000000ff"}'), 'T | B',
  'CA-23 : objet introuvable, notification inchangée');
select is(pg_temp.brute('task_reminder', '{"task_instance_id":"pas-un-uuid"}'), 'T | B',
  'CA-16 : identifiant illisible, notification inchangée');
select is(pg_temp.brute('info', '{}'), 'T | B', 'CA-23 : type inconnu, notification inchangée');

-- Valeurs de remplacement.
update public.profiles set name = '' where user_id = pg_temp.uid('c1');
select pg_temp.jouer('task_completed');
select is(pg_temp.recu('a1'), 'Task completed | A child completed the task "Ranger"', 'CA-01 : enfant sans nom');
update public.profiles set name = 'Lea' where user_id = pg_temp.uid('c1');
select pg_temp.jouer('overdue_penalty', _titre => null);
select is(pg_temp.recu('c1'), '⚠️ Automatic penalty | You lost 7 points because "Task not done" was marked as not done.',
  'CA-07 : pénalité sans titre');

-- Droits et isolation de la langue.
select pg_temp.langues(null, null, null);
update public.profiles set locale = null where user_id in (pg_temp.uid('b1'), pg_temp.uid('d1'));
select pg_temp.session('c1');
select lives_ok($$select public.set_my_locale('en')$$, 'CA-18 : l''enfant enregistre sa langue sans PIN parental');
reset role;
select is((select string_agg(name || '=' || coalesce(locale, '-'), ',' order by name) from public.profiles
  where user_id in (pg_temp.uid('a1'), pg_temp.uid('a2'), pg_temp.uid('b1'), pg_temp.uid('c1'), pg_temp.uid('d1'))),
  'Alex=-,Bea=-,Lea=en,Sam=-,Tom=-', 'CA-18 : seule sa propre ligne change');

select pg_temp.session('c1');
select throws_ok($$select public.set_my_locale('de')$$, '22023', 'invalid locale', 'CA-19 : langue non prise en charge refusée');
select throws_ok($$select public.set_my_locale(null)$$, '22023', 'invalid locale', 'CA-19 : langue nulle refusée');
reset role;
select is((select locale from public.profiles where user_id = pg_temp.uid('c1')), 'en', 'CA-19 : valeur précédente conservée');

set local role anon; select set_config('request.jwt.claims', '{"role":"anon"}', true);
select throws_ok($$select public.set_my_locale('en')$$, '42501', null, 'CA-20 : un visiteur anonyme est refusé');
reset role;
set local role authenticated; select set_config('request.jwt.claims', '{"role":"authenticated"}', true);
select throws_ok($$select public.set_my_locale('en')$$, '42501', 'forbidden', 'CA-20 : un jeton sans utilisateur est refusé');
reset role;
select ok(not has_function_privilege('anon', 'public.set_my_locale(text)', 'execute'), 'CA-20 : anon sans droit d''exécution');
select ok(not has_function_privilege('authenticated', 'private.notification_locale(uuid)', 'execute')
  and not has_function_privilege('anon', 'private.notification_locale(uuid)', 'execute'), 'CA-20 : notification_locale non appelable');
select ok(not has_function_privilege('authenticated', 'public.localize_notification()', 'execute')
  and not has_function_privilege('anon', 'public.localize_notification()', 'execute'), 'CA-20 : fonction de déclencheur non appelable');

select pg_temp.session('a1');
select throws_ok($$update public.profiles set locale = 'en' where user_id = '00000000-0000-4000-8000-0000000000a1'$$, '42501', null,
  'CA-21 : la colonne ne se modifie pas directement');
select throws_ok($$select locale from public.profiles$$, '42501', null, 'CA-22 : la langue d''un membre n''est pas lisible');
reset role;

-- CA-17 : le push part avec le texte traduit (le déclencheur AFTER INSERT reprend la ligne).
create temp table pushs (corps jsonb);
create or replace function private.invoke_edge_function(_function text, _body jsonb default '{}'::jsonb)
returns bigint language plpgsql security definer set search_path = '' as $f$
begin
  insert into pg_temp.pushs values (_body || jsonb_build_object('function', _function));
  return null;
end $f$;
select pg_temp.langues('en', 'en', 'en');
select pg_temp.jouer('task_assigned');
select is((select corps ->> 'function' || ' : ' || (corps ->> 'title') || ' | ' || (corps ->> 'body') from pushs order by 1 limit 1),
  'send-push : New task assigned | Alex assigned you the task "Ranger"', 'CA-17 : send-push reçoit le texte anglais');

-- CA-16 : une traduction en échec n'annule jamais l'action.
create or replace function private.notification_locale(_user_id uuid)
returns text language plpgsql stable security definer set search_path = public, pg_temp as $f$
begin
  raise exception 'panne simulée';
end $f$;
update public.child_stats set current_points = 20 where child_id = pg_temp.uid('c1');
select lives_ok($$select pg_temp.jouer('add_points', _montant => 10)$$, 'CA-16 : le bonus est enregistré malgré la panne');
reset role;
select is((select current_points from public.child_stats where child_id = pg_temp.uid('c1')), 30, 'CA-16 : le solde augmente de 10');
select is(pg_temp.recu('c1'), 'Bonus ! 🌟 | Tu as reçu un bonus de 10 points. (Aide)', 'CA-16 : la notification reste en français');

select * from finish();
rollback;
