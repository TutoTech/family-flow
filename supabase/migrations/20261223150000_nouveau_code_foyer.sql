-- Renouvellement du code du foyer par un parent, avec son code PIN (WORK-583).
-- Le code du foyer (families.invite_code) sert à rejoindre le foyer et à la connexion des enfants. Un parent du
-- foyer peut désormais le remplacer par un nouveau code de 12 caractères, à condition d'avoir une preuve PIN récente
-- de sa session (WORK-490). L'ancien code cesse aussitôt de fonctionner ; aucune session ouverte n'est touchée.
--
-- Type : expand. Deux nouvelles fonctions, aucune table ni colonne, aucune donnée réécrite, aucun DROP.
-- Compatibilité N-1 : l'ancien front n'appelle pas la RPC et ne voit aucune différence. Le nouveau front face à une
-- base sans cette migration reçoit PGRST202 et affiche un message d'erreur générique, sans rien modifier.
-- Durée / verrous : CREATE OR REPLACE FUNCTION, REVOKE et GRANT sont instantanés, sans verrou sur les tables.
-- Rejouable : create or replace, revoke et grant peuvent être relancés sans erreur.
-- Retour arrière : redéployer le front précédent suffit (il n'appelle pas la RPC). Pour fermer aussi la base,
-- nouvelle migration avec
--   revoke execute on function public.regenerate_family_invite_code() from authenticated;
-- Les codes déjà renouvelés restent des codes normaux et valides.
-- lock_timeout : échec propre au bout de 5 s plutôt que de mettre l'application en file derrière la migration.

set local lock_timeout = '5s';

-- Tirage d'un code : 6 octets aléatoires cryptographiques = 12 caractères hexadécimaux minuscules, même format que la
-- valeur par défaut de families.invite_code (20261221120000). Fonction séparée pour que les tests puissent simuler
-- une collision en la remplaçant dans leur transaction.
create or replace function private.new_family_invite_code()
returns text
language sql
volatile
set search_path = pg_catalog, pg_temp
as $$
  select encode(extensions.gen_random_bytes(6), 'hex')
$$;
revoke all on function private.new_family_invite_code() from public, anon, authenticated;

-- Renouvellement du code du foyer de l'appelant (jamais un foyer venu du client). Parent du foyer avec preuve PIN
-- récente de la session (WORK-490), ce qui exclut aussi le mode enfant. SECURITY DEFINER : l'écriture passe la garde
-- aa_guard_families_invite_code (WORK-539), qui ne vise que les rôles anon / authenticated.
create or replace function public.regenerate_family_invite_code()
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  _uid uuid := auth.uid();
  _family uuid;
  _closed timestamptz;
  _code text;
  _try integer;
begin
  if _uid is null or not public.has_role(_uid, 'parent') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  _family := public.get_user_family_id(_uid);
  if _family is null then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  if not public.has_recent_parent_pin(_uid) then
    raise exception 'pin_proof_required' using errcode = '42501';
  end if;

  -- Verrou sur le foyer : deux renouvellements simultanés s'exécutent l'un après l'autre, et un foyer en cours de
  -- suppression ne change plus de code.
  select f.deletion_started_at into _closed from public.families f where f.id = _family for update;
  if _closed is not null then
    raise exception 'deletion_in_progress';
  end if;

  for _try in 1..5 loop
    _code := private.new_family_invite_code();
    begin
      update public.families set invite_code = _code where id = _family;
      return _code;
    exception when unique_violation then
      -- Code déjà pris par un autre foyer (probabilité négligeable) : nouveau tirage, au plus 5.
      null;
    end;
  end loop;
  raise exception 'invite_code_generation_failed';
end;
$$;

revoke all on function public.regenerate_family_invite_code() from public, anon;
grant execute on function public.regenerate_family_invite_code() to authenticated;
