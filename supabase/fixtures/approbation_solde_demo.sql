-- Pile locale uniquement, jamais appliqué en production : données fictives pour vérifier à l'écran le refus
-- d'approbation d'une récompense quand le solde de l'enfant est insuffisant (WORK-460). Idempotent ; en postgres
-- après `supabase db reset` :
-- psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/approbation_solde_demo.sql
insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-000000000300', 'Foyer Solde Démo', 'sold0001', 'family') on conflict do nothing;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  u.meta::jsonb, now(), now(), '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000301', 'parent.solde.demo@example.test', '{"name":"Parent Solde","role":"parent"}'),
  ('00000000-0000-4000-8000-000000000302', 'enfant.solde.demo@example.test', '{"name":"Noe","role":"child"}')
) u(id, email, meta)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000302')
on conflict do nothing;

-- Rattachement au foyer, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles set family_id = '00000000-0000-4000-8000-000000000300'
where user_id in ('00000000-0000-4000-8000-000000000301', '00000000-0000-4000-8000-000000000302') and family_id is null;

-- Récompense hors de portée du solde de l'enfant, et demande en attente de l'enfant pour cette récompense.
insert into public.rewards (id, family_id, title, cost_points, icon)
values ('00000000-0000-4000-8000-000000000303', '00000000-0000-4000-8000-000000000300', 'Sortie cinéma', 500, '🎬')
on conflict (id) do nothing;

insert into public.reward_redemptions (id, reward_id, child_id, status)
values ('00000000-0000-4000-8000-000000000305', '00000000-0000-4000-8000-000000000303',
  '00000000-0000-4000-8000-000000000302', 'requested')
on conflict (id) do nothing;

-- Solde de l'enfant : 10 points (la ligne child_stats est créée par handle_new_user).
update public.child_stats set current_points = 10 where child_id = '00000000-0000-4000-8000-000000000302';
