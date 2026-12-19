-- Suppression d'un foyer par un parent (WORK-503).
-- Type : expand, aucun DROP de donnée ni de colonne, rétrocompatible avec le code N-1 : la colonne est nullable,
-- la table et les fonctions ajoutées sont ignorées par l'ancien code, les signatures des RPC d'adhésion sont
-- inchangées et les chemins d'envoi existants (task-evidence/<family_id>/…, avatars/<user_id>/…) restent
-- autorisés tant que families.deletion_started_at IS NULL.
-- Retour arrière : recréer les définitions précédentes de join_family_by_invite_code / attach_child_to_family
-- (20261213140000_durcir_family_id_profils.sql) et des politiques storage.objects (20260308094208_… et
-- 20261213130000_bucket_avatars.sql) dans une migration ultérieure ; ne retirer la table et la colonne que dans
-- une migration « contract », après vérification qu'aucun job n'est actif.
-- lock_timeout : échec propre au bout de 5 s plutôt que de mettre l'application en file derrière la migration.

set local lock_timeout = '5s';

-- 1. Marqueur de fermeture du foyer : posé une seule fois, par begin_family_deletion.
alter table public.families add column if not exists deletion_started_at timestamptz;

-- Un client (anon / authenticated) ne pose ni ne retire le marqueur, même s'il peut modifier son foyer (politique
-- « Parents can update their family »). SECURITY INVOKER volontaire : même raisonnement que guard_profiles_family_id,
-- current_user vaut le rôle de la requête PostgREST, et le propriétaire dans une fonction SECURITY DEFINER.
create or replace function public.guard_families_deletion_started_at()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if current_user in ('anon', 'authenticated')
     and ((tg_op = 'INSERT' and new.deletion_started_at is not null)
       or (tg_op = 'UPDATE' and new.deletion_started_at is distinct from old.deletion_started_at)) then
    raise exception 'deletion_marker_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists aa_guard_families_deletion_started_at on public.families;
create trigger aa_guard_families_deletion_started_at
  before insert or update of deletion_started_at on public.families
  for each row execute function public.guard_families_deletion_started_at();

-- 2. Journal privé de suppression : conserve l'initiateur, les membres et le curseur Storage pour reprendre après
-- une panne, même quand la ligne families a déjà disparu. Pas de clé étrangère vers families (le job lui survit) ;
-- la clé vers auth.users efface le job dans la transaction de suppression du demandeur, dernière opération.
create table if not exists public.family_deletion_jobs (
  initiated_by uuid primary key references auth.users(id) on delete cascade,
  family_id uuid not null unique,
  member_ids uuid[] not null,
  phase text not null check (phase in ('prepared', 'storage_clean', 'members_deleted', 'family_deleted')),
  storage_roots text[] not null,
  storage_root_index integer not null default 0,
  storage_stack text[] not null default '{}',
  created_at timestamptz not null default now()
);
alter table public.family_deletion_jobs enable row level security;
revoke all on public.family_deletion_jobs from public, anon, authenticated;
grant select, insert, update, delete on public.family_deletion_jobs to service_role;

-- 3. Démarrage atomique : verrou du foyer, contrôle du demandeur, inventaire des membres, job et marqueur dans la
-- même transaction. Le verrou FOR UPDATE attend tout envoi Storage admis (FOR SHARE, voir plus bas) : après le
-- marqueur, plus aucun objet ne peut apparaître. lock_timeout : 55P03 que l'Edge Function traduit en 503.
create or replace function public.begin_family_deletion(_user_id uuid)
returns public.family_deletion_jobs
language plpgsql
security definer
set search_path = public, pg_temp
set lock_timeout to '5s'
as $$
declare
  _family uuid;
  _started timestamptz;
  _members uuid[];
  _roots text[];
  _job public.family_deletion_jobs;
begin
  select p.family_id into _family from public.profiles p where p.user_id = _user_id;
  if _family is null then
    raise exception 'not_in_family';
  end if;

  select f.deletion_started_at into _started from public.families f where f.id = _family for update;
  if not found then
    raise exception 'not_in_family';
  end if;

  -- Le rôle et l'appartenance sont relus sous verrou : les adhésions et départs concurrents sont sérialisés.
  if not exists (select 1 from public.user_roles r where r.user_id = _user_id and r.role = 'parent')
     or not exists (select 1 from public.profiles p where p.user_id = _user_id and p.family_id = _family) then
    raise exception 'parent_only';
  end if;

  -- Un autre parent a déjà ouvert un job pour ce foyer : lui seul peut le reprendre. Un marqueur sans job (initiateur
  -- supprimé entre-temps) ne bloque pas : le foyer ne doit pas rester fermé sans responsable.
  if exists (select 1 from public.family_deletion_jobs j where j.family_id = _family) then
    raise exception 'deletion_in_progress';
  end if;

  select array_agg(p.user_id order by p.user_id) into _members from public.profiles p where p.family_id = _family;
  _roots := array['task-evidence/' || _family::text]
    || (select coalesce(array_agg('avatars/' || m::text order by m), '{}') from unnest(_members) m);

  insert into public.family_deletion_jobs (initiated_by, family_id, member_ids, phase, storage_roots)
  values (_user_id, _family, _members, 'prepared', _roots)
  returning * into _job;

  update public.families set deletion_started_at = coalesce(_started, now()) where id = _family;
  return _job;
end;
$$;

revoke all on function public.begin_family_deletion(uuid) from public, anon, authenticated;
grant execute on function public.begin_family_deletion(uuid) to service_role;

-- 4. Adhésions fermées pendant la suppression. Les deux RPC verrouillent déjà la ligne families avant d'associer
-- un profil : elles voient donc le marqueur commité par begin_family_deletion, ou bien attendent son commit.
create or replace function public.join_family_by_invite_code(_code text)
returns table (joined_family_id uuid, joined_family_name text)
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout to '60s'
as $$
declare
  _uid uuid := auth.uid();
  _norm text := lower(trim(coalesce(_code, '')));
  _family uuid;
  _family_name text;
  _closed timestamptz;
  _current uuid;
begin
  if _uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if _norm = '' or length(_norm) > 64 then
    raise exception 'invalid_invite_code';
  end if;

  -- Le verrou sur le foyer sérialise les adhésions concurrentes : le comptage des quotas reste juste.
  select f.id, f.name, f.deletion_started_at into _family, _family_name, _closed
    from public.families f where f.invite_code = _norm for update;
  -- Un foyer en cours de suppression est indistinguable d'un code inconnu : on ne révèle rien de plus.
  if _family is null or _closed is not null then
    raise exception 'invalid_invite_code';
  end if;

  select p.family_id into _current from public.profiles p where p.user_id = _uid for update;
  if not found then
    raise exception 'profile_not_found';
  end if;
  if _current is not null then
    raise exception 'already_in_family';
  end if;

  -- Les quotas du plan restent appliqués par les triggers existants sur profiles.
  update public.profiles p set family_id = _family where p.user_id = _uid;
  return query select _family, _family_name;
end;
$$;

revoke all on function public.join_family_by_invite_code(text) from public, anon;
grant execute on function public.join_family_by_invite_code(text) to authenticated;

create or replace function public.attach_child_to_family(_user_id uuid, _family_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout to '60s'
as $$
declare
  _closed timestamptz;
begin
  select f.deletion_started_at into _closed from public.families f where f.id = _family_id for update;
  if not found then
    raise exception 'family_not_found';
  end if;
  if _closed is not null then
    raise exception 'family_deleting';
  end if;
  perform 1 from public.profiles p where p.user_id = _user_id for update;
  if not found then
    raise exception 'profile_not_found';
  end if;
  update public.profiles p set family_id = _family_id where p.user_id = _user_id;
end;
$$;

revoke all on function public.attach_child_to_family(uuid, uuid) from public, anon, authenticated;
grant execute on function public.attach_child_to_family(uuid, uuid) to service_role;

-- 5. Barrière entre envois Storage et démarrage de la suppression. Une lecture simple de deletion_started_at ne
-- sérialise rien en MVCC : un envoi déjà autorisé pourrait devenir visible après le passage du curseur de nettoyage.
-- La politique WITH CHECK prend donc un verrou FOR SHARE sur la ligne du foyer, conservé jusqu'au commit/rollback
-- de l'envoi ; begin_family_deletion (FOR UPDATE) l'attend. Les envois d'un même foyer restent parallèles entre eux.
-- Le foyer ne vient jamais du client : il est déduit de la session. VOLATILE (le verrou est un effet de bord).
create or replace function public.can_upload_to_active_family_storage(_bucket_id text, _object_name text)
returns boolean
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _family uuid;
  _started timestamptz;
begin
  if _uid is null or _object_name is null or _object_name ~ '(^|/)\.\.(/|$)' then
    return false;
  end if;
  _family := public.get_user_family_id(_uid);

  if _bucket_id = 'task-evidence' then
    -- Aligné sur src/hooks/useTasks.ts : <family_id>/<task_instance_id>/<horodatage>.jpg
    if _family is null or (storage.foldername(_object_name))[1] is distinct from _family::text then
      return false;
    end if;
  elsif _bucket_id = 'avatars' then
    -- Aligné sur AvatarEditorDialog : <user_id>/avatar ; un utilisateur en onboarding n'a pas encore de foyer.
    if (storage.foldername(_object_name))[1] is distinct from _uid::text then
      return false;
    end if;
    if _family is null then
      return true;
    end if;
  else
    return false;
  end if;

  select f.deletion_started_at into _started from public.families f where f.id = _family for share;
  return found and _started is null;
end;
$$;

revoke all on function public.can_upload_to_active_family_storage(text, text) from public, anon;
grant execute on function public.can_upload_to_active_family_storage(text, text) to authenticated;

-- task-evidence : l'ancienne politique n'imposait que le bucket (n'importe quel chemin, n'importe quel foyer).
drop policy if exists "Authenticated users can upload evidence" on storage.objects;
drop policy if exists "Family members can upload own evidence" on storage.objects;
create policy "Family members can upload own evidence"
on storage.objects for insert to authenticated
with check (bucket_id = 'task-evidence' and public.can_upload_to_active_family_storage(bucket_id, name));

-- avatars : mêmes gardes de chemin qu'avant (<user_id>/), plus la fermeture pendant la suppression. L'USING de
-- l'UPDATE reste celui de la politique précédente : upsert: true remplace l'objet de son propre dossier.
drop policy if exists "Avatars : envoi dans son dossier" on storage.objects;
create policy "Avatars : envoi dans son dossier"
on storage.objects for insert to authenticated
with check (bucket_id = 'avatars' and public.can_upload_to_active_family_storage(bucket_id, name));

drop policy if exists "Avatars : remplacement dans son dossier" on storage.objects;
create policy "Avatars : remplacement dans son dossier"
on storage.objects for update to authenticated
using (bucket_id = 'avatars' and (storage.foldername(name))[1] = auth.uid()::text)
with check (bucket_id = 'avatars' and public.can_upload_to_active_family_storage(bucket_id, name));
