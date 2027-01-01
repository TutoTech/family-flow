-- Pile locale uniquement, jamais appliquée en production : données fictives pour la recette visuelle
-- WORK-648 (contraste des textes destructive/secondary en Maison sombre). Idempotent et rejouable ;
-- en postgres après `supabase db reset` :
--   psql "$DB_URL" -v ON_ERROR_STOP=1 -f supabase/fixtures/contrastes_maison_sombre_demo.sql
--
-- Un seul foyer, un parent et un enfant. L'instance de tâche validée fournit l'activité positive (+12) ;
-- la pénalité fournit l'activité négative (−8) et son écriture du livret. Les identifiants sont fixes et
-- tous les INSERT sont en ON CONFLICT DO NOTHING : une seconde exécution ne recrée rien et ne relance
-- aucun effet de déclencheur (pas de seconde déduction dans child_stats).

insert into public.families (id, name, invite_code, plan)
values ('00000000-0000-4000-8000-000000000648', 'Foyer Contrastes Démo', 'cont648a', 'family')
on conflict (id) do nothing;

insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data,
  raw_user_meta_data, created_at, updated_at, confirmation_token, recovery_token, email_change_token_new, email_change)
select '00000000-0000-0000-0000-000000000000', u.id::uuid, 'authenticated', 'authenticated', u.email,
  extensions.crypt('demo-locale-uniquement', extensions.gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}',
  u.meta::jsonb, now(), now(), '', '', '', ''
from (values
  ('00000000-0000-4000-8000-000000000649', 'parent.contrastes.648@example.test', '{"name":"Parent Contrastes","role":"parent"}'),
  ('00000000-0000-4000-8000-000000000650', 'enfant.contrastes.648@example.test', '{"name":"Noa","role":"child"}')
) u(id, email, meta)
on conflict (id) do nothing;

insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
select u.id, u.id, u.id::text, jsonb_build_object('sub', u.id::text, 'email', u.email, 'email_verified', true), 'email', now(), now(), now()
from auth.users u
where u.id in ('00000000-0000-4000-8000-000000000649', '00000000-0000-4000-8000-000000000650')
on conflict do nothing;

-- Modèle de tâche inséré avant le rattachement : le foyer possède alors un modèle et le déclencheur
-- d'exemples n'en ajoute aucun autre.
insert into public.task_templates (id, family_id, assigned_to_user_id, title, icon, due_time, points_reward,
  requires_photo, created_by_user_id)
values ('00000000-0000-4000-8000-000000000651', '00000000-0000-4000-8000-000000000648',
  '00000000-0000-4000-8000-000000000650', 'Préparer son cartable', '🎒', '18:00', 12, false,
  '00000000-0000-4000-8000-000000000649')
on conflict (id) do nothing;

-- Rattachement au foyer, exécuté en tant que postgres (chemin serveur de confiance).
update public.profiles set family_id = '00000000-0000-4000-8000-000000000648'
where user_id in ('00000000-0000-4000-8000-000000000649', '00000000-0000-4000-8000-000000000650')
  and family_id is null;

-- La création du modèle génère déjà l'instance du jour avec un UUID aléatoire. On lui donne l'UUID de
-- recette avant l'INSERT : celui-ci ne tente donc jamais de créer un doublon modèle + date.
update public.task_instances set id = '00000000-0000-4000-8000-000000000652'
where task_template_id = '00000000-0000-4000-8000-000000000651'
  and scheduled_for_date = current_date
  and id <> '00000000-0000-4000-8000-000000000652';

-- Instance du jour validée par le parent : activité « tâche validée » (+12) pour les deux rôles.
insert into public.task_instances (id, task_template_id, family_id, assigned_to_user_id, scheduled_for_date, due_at)
values ('00000000-0000-4000-8000-000000000652', '00000000-0000-4000-8000-000000000651',
  '00000000-0000-4000-8000-000000000648', '00000000-0000-4000-8000-000000000650',
  current_date, current_date + time '23:59')
on conflict do nothing;

-- Le passage de statut est conditionné afin de ne créditer les points qu'au premier passage de la fixture.
update public.task_instances set status = 'validated', completed_at = coalesce(completed_at, now()),
  validated_at = coalesce(validated_at, now()), validated_by_user_id = '00000000-0000-4000-8000-000000000649'
where id = '00000000-0000-4000-8000-000000000652' and status <> 'validated';

insert into public.house_rules (id, family_id, label, description, icon, points_penalty, wallet_penalty)
values ('00000000-0000-4000-8000-000000000653', '00000000-0000-4000-8000-000000000648', 'Respecter le calme',
  'Baisser la voix après 21 h.', '🤫', 8, 1.25)
on conflict (id) do nothing;

-- Pénalité rattachée à la règle, sans montant explicite : l'écran retombe donc sur les valeurs de la règle
-- (−8 points et −1,25), exactement comme pour une pénalité réelle. Le déclencheur de déduction ne s'exécute
-- qu'à l'INSERT : une seconde exécution (ON CONFLICT) ne retire rien de plus.
insert into public.penalties_log (id, family_id, child_id, rule_id, logged_by_parent_id, comment)
values ('00000000-0000-4000-8000-000000000654', '00000000-0000-4000-8000-000000000648',
  '00000000-0000-4000-8000-000000000650', '00000000-0000-4000-8000-000000000653',
  '00000000-0000-4000-8000-000000000649', 'Bruit après le coucher')
on conflict (id) do nothing;

-- La pénalité fictive ne sert qu'à l'affichage : le livret n'exige qu'une écriture négative, pas un
-- portefeuille négatif que child_stats ne saurait pas représenter.
update public.child_stats set wallet_balance = 5.00
where child_id = '00000000-0000-4000-8000-000000000650';
