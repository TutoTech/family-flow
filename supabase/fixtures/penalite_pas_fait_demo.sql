-- Pile locale uniquement, jamais appliqué en production : données fictives pour vérifier à l'écran le bouton
-- « Pas fait = pénalité » (WORK-461). Idempotent et remis à l'état initial à chaque exécution ; en postgres
-- après `supabase db reset` :
-- psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/penalite_pas_fait_demo.sql
insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-000000000500', 'Foyer Pas Fait Démo', 'pasf0001', 'family') on conflict do nothing;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  u.meta::jsonb, now(), now(), '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000501', 'parent.pasfait.demo@example.test', '{"name":"Parent Pas Fait","role":"parent"}'),
  ('00000000-0000-4000-8000-000000000502', 'enfant.pasfait.demo@example.test', '{"name":"Sam","role":"child"}')
) u(id, email, meta)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000502')
on conflict do nothing;

-- Modèle créé avant le rattachement : le déclencheur d'exemples trouve alors un modèle et n'en ajoute aucun.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo,
  overdue_penalty_enabled, overdue_penalty_points, created_by_user_id)
values ('00000000-0000-4000-8000-000000000503', '00000000-0000-4000-8000-000000000500',
  '00000000-0000-4000-8000-000000000502', 'Mettre la table', '23:59', 10, false, true, 6,
  '00000000-0000-4000-8000-000000000501')
on conflict (id) do nothing;

-- Rattachement au foyer, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles set family_id = '00000000-0000-4000-8000-000000000500'
where user_id in ('00000000-0000-4000-8000-000000000501', '00000000-0000-4000-8000-000000000502') and family_id is null;

-- Instance du jour local du foyer (aucun effet si elle existe déjà).
select public.generate_daily_task_instances('00000000-0000-4000-8000-000000000500');

-- Remise à l'état initial : aucune pénalité, tâche à faire, soldes connus (50 points, 5,00 dans la tirelire).
delete from public.penalties_log where child_id = '00000000-0000-4000-8000-000000000502';
update public.task_instances set status = 'pending', completed_at = null, validated_at = null, validated_by_user_id = null
where task_template_id = '00000000-0000-4000-8000-000000000503';
update public.child_stats set current_points = 50, wallet_balance = 5, daily_penalties = 0
where child_id = '00000000-0000-4000-8000-000000000502';
