-- Pile locale uniquement, jamais appliqué en production : données fictives pour vérifier à l'écran « Rejoindre
-- un foyer » (parent et enfant). Idempotent ; à appliquer en tant que postgres après `supabase db reset` :
-- psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/adhesion_foyer_demo.sql
-- Le parent sans foyer (parent.demo@example.test) vient de supabase/seed.sql, même mot de passe.
insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-0000000000b1', 'Foyer Démo B', 'demob001', 'family') on conflict do nothing;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  u.meta::jsonb, now(), now(), '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000101', 'parent.foyer-b.demo@example.test', '{"name":"Parent Foyer B","role":"parent"}'),
  ('00000000-0000-4000-8000-000000000102', 'enfant.demo@example.test', '{"name":"Enfant Démo","role":"child"}')
) u(id, email, meta)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in ('00000000-0000-4000-8000-000000000101', '00000000-0000-4000-8000-000000000102')
on conflict do nothing;

-- Rattachement du parent de B, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles set family_id = '00000000-0000-4000-8000-0000000000b1'
where user_id = '00000000-0000-4000-8000-000000000101' and family_id is null;
