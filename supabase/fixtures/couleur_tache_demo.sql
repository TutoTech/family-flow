-- Pile locale uniquement, jamais appliqué en production : données fictives pour vérifier à l'écran la couleur de
-- tâche choisie par l'enfant (WORK-459). Idempotent ; en postgres après `supabase db reset` :
-- psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/couleur_tache_demo.sql
insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-0000000000c0', 'Foyer Couleur Démo', 'coul0001', 'family') on conflict do nothing;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  u.meta::jsonb, now(), now(), '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000201', 'parent.couleur.demo@example.test', '{"name":"Parent Couleur","role":"parent"}'),
  ('00000000-0000-4000-8000-000000000202', 'enfant.couleur.demo@example.test', '{"name":"Lea","role":"child"}')
) u(id, email, meta)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000202')
on conflict do nothing;

-- Tâche quotidienne de l'enfant, sans couleur parent ni enfant au départ. Insérée avant le rattachement : le foyer a
-- alors déjà un modèle, et le déclencheur d'exemples n'ajoute pas un second « Ranger sa chambre ».
insert into public.task_templates (id, family_id, assigned_to_user_id, title, due_time, points_reward, requires_photo, created_by_user_id)
values ('00000000-0000-4000-8000-000000000203', '00000000-0000-4000-8000-0000000000c0', '00000000-0000-4000-8000-000000000202',
  'Ranger sa chambre', '18:00', 10, false, '00000000-0000-4000-8000-000000000201')
on conflict (id) do nothing;

-- Rattachement au foyer, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles set family_id = '00000000-0000-4000-8000-0000000000c0'
where user_id in ('00000000-0000-4000-8000-000000000201', '00000000-0000-4000-8000-000000000202') and family_id is null;

-- Instance du jour (idempotent depuis WORK-458 : ON CONFLICT DO NOTHING sur modèle + jour).
select public.generate_daily_task_instances('00000000-0000-4000-8000-0000000000c0');
