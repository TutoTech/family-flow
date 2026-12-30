-- WORK-489 : les photos de preuve de tâche (bucket « task-evidence ») restent dans le dossier
-- <family_id>/<task_instance_id>/ d'une tâche du foyer de l'appelant, images seulement, taille bornée,
-- et les objets orphelins (sans ligne task_evidence_photos) sont proposés à la purge.
--
-- Étends la garde posée par 20261219120000_family_deletion_guard.sql (WORK-503) sans la réécrire : la
-- fonction can_upload_to_active_family_storage vérifie déjà le préfixe de foyer en [1], refuse « .. » et
-- le bucket inconnu. Il manquait (1) la vérification de la tâche en [2], (2) les limites du bucket, (3) une
-- façon de lister les orphelins pour cleanup-evidence-photos. Migration de type expand : aucun DROP de
-- données, limites seulement resserrées (le front écrit toujours <family_id>/<instance_id>/<ts>.jpg).
set lock_timeout = '5s';

-- 1. Limites du bucket : 5 Mio, mêmes types image que le bucket avatars.
do $$
begin
  update storage.buckets
     set file_size_limit = 5242880,
         allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'image/gif']
   where id = 'task-evidence';
  if not found then
    -- Correctif qui ne doit pas masquer un schéma incohérent : le bucket existe depuis 20260308094208.
    raise exception 'bucket task-evidence introuvable : schéma incohérent, migration avortée';
  end if;
end;
$$;

-- 2. Politique INSERT resserrée : la tâche en [2] doit être une instance du foyer de l'appelant.
--    ti.id::text = foldername(...)[2] compare en texte : un [2] non-UUID échoue à la sous-requête (pas de
--    cast ::uuid qui lèverait 22P02). Une tâche inexistante ou d'un autre foyer ne trouve aucune ligne.
--    can_upload_… conserve le verrou de suppression du foyer (WORK-503).
drop policy if exists "Family members can upload own evidence" on storage.objects;
create policy "Family members can upload own evidence"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'task-evidence'
  and public.can_upload_to_active_family_storage(bucket_id, name)
  and exists (
    select 1
      from public.task_instances ti
     where ti.id::text = (storage.foldername(objects.name))[2]
       and ti.family_id = public.get_user_family_id(auth.uid())
  )
);

-- 3. Liste des orphelins pour cleanup-evidence-photos : objets du gabarit <uuid foyer>/<uuid tâche>/<fichier>
--    créés il y a plus de 24 h et sans aucune ligne task_evidence_photos. La regex d'UUID exclut tout
--    chemin hors gabarit (anciens avatars « avatars/… », chemins courts, chemins forgés) : jamais proposés.
--    Réservée à service_role (Edge Function), exécutée par le serveur, search_path figé.
create or replace function public.list_orphan_evidence_objects(_limit int default 500)
returns table (name text)
language sql
security definer
set search_path = public, storage, pg_temp
as $$
  select o.name
    from storage.objects o
   where o.bucket_id = 'task-evidence'
     and o.created_at < now() - interval '24 hours'
     and o.name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[^/]+$'
     and not exists (
       select 1 from public.task_evidence_photos p where p.storage_key = o.name
     )
   order by o.created_at
   limit greatest(_limit, 0)
$$;

revoke all on function public.list_orphan_evidence_objects(int) from public, anon, authenticated;
grant execute on function public.list_orphan_evidence_objects(int) to service_role;
