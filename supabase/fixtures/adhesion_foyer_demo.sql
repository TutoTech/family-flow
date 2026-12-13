-- Pile locale uniquement, jamais appliqué en production : données fictives pour vérifier à l'écran
-- le dialogue « Rejoindre un foyer » (parent et enfant). À appliquer en tant que postgres après
-- `supabase db reset` (psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/adhesion_foyer_demo.sql).
-- Idempotent. Le parent sans foyer (parent.demo@example.test) vient de supabase/seed.sql.

insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-0000000000b1', 'Foyer Démo B', 'demob001', 'family')
on conflict do nothing;

insert into auth.users (
  instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
  raw_app_meta_data, raw_user_meta_data, created_at, updated_at,
  confirmation_token, recovery_token, email_change_token_new, email_change
) values
(
  '00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-000000000101',
  'authenticated', 'authenticated', 'parent.foyer-b.demo@example.test',
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"name":"Parent Foyer B","role":"parent"}',
  now(), now(), '', '', '', ''
),
(
  '00000000-0000-0000-0000-000000000000', '00000000-0000-4000-8000-000000000102',
  'authenticated', 'authenticated', 'enfant.demo@example.test',
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(),
  '{"provider":"email","providers":["email"]}', '{"name":"Enfant Démo","role":"child"}',
  now(), now(), '', '', '', ''
) on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
values
(
  '00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000101',
  '00000000-0000-4000-8000-000000000101',
  '{"sub":"00000000-0000-4000-8000-000000000101","email":"parent.foyer-b.demo@example.test","email_verified":true}',
  'email', now(), now(), now()
),
(
  '00000000-0000-4000-8000-000000000102', '00000000-0000-4000-8000-000000000102',
  '00000000-0000-4000-8000-000000000102',
  '{"sub":"00000000-0000-4000-8000-000000000102","email":"enfant.demo@example.test","email_verified":true}',
  'email', now(), now(), now()
) on conflict do nothing;

-- Rattachement du parent de B, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles
set family_id = '00000000-0000-4000-8000-0000000000b1'
where user_id = '00000000-0000-4000-8000-000000000101' and family_id is null;
