-- Suppression d'un compte enfant (WORK-502).
-- Type : expand, aucun DROP, rétrocompatible avec le code N-1 (il insère toujours des child_id issus de
-- auth.users et n'appelle ni pin_verification_attempts ni verify_parent_pin_attempt).
-- Retour arrière : ALTER TABLE ... DROP CONSTRAINT IF EXISTS child_badges_child_id_fkey / savings_goals_child_id_fkey ;
-- la table et la fonction ajoutées restent sans effet sur le code N-1.
--
-- child_badges.child_id et savings_goals.child_id n'avaient aucune clé étrangère : supprimer l'utilisateur auth
-- d'un enfant laissait ces lignes orphelines. Les clés sont ajoutées en NOT VALID (métadonnées seules, aucun
-- balayage sous verrou) : d'éventuelles orphelines historiques sont tolérées, toute nouvelle orpheline est refusée.
-- lock_timeout : échec propre au bout de 5 s plutôt que de mettre l'application en file derrière la migration.

set local lock_timeout = '5s';

alter table public.child_badges add constraint child_badges_child_id_fkey
  foreign key (child_id) references auth.users(id) on delete cascade not valid;

alter table public.savings_goals add constraint savings_goals_child_id_fkey
  foreign key (child_id) references auth.users(id) on delete cascade not valid;

-- Compteur de tentatives de PIN parental : état persistant, partagé entre instances de l'Edge Function.
-- RLS activée sans politique : seuls service_role et la fonction SECURITY DEFINER y accèdent.
create table public.pin_verification_attempts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  failed_count integer not null default 0,
  window_started_at timestamptz not null default now(),
  locked_until timestamptz
);
alter table public.pin_verification_attempts enable row level security;
revoke all on public.pin_verification_attempts from anon, authenticated;

-- Vérifie le PIN du parent côté serveur : 5 échecs maximum par fenêtre de 15 minutes, puis blocage de 15 minutes.
-- Le verrou FOR UPDATE sérialise les appels concurrents. Retourne 'no_pin', 'ok', 'invalid_pin' ou 'rate_limited'.
create or replace function public.verify_parent_pin_attempt(_user_id uuid, _pin_hash text)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  stored_hash text;
  attempts record;
  diff integer := 0;
  i integer;
  stored_bytes bytea;
  given_bytes bytea;
  matches boolean := false;
begin
  select pin_code_hash into stored_hash from public.profiles where user_id = _user_id;
  if stored_hash is null or stored_hash = '' then
    return 'no_pin';
  end if;

  insert into public.pin_verification_attempts (user_id) values (_user_id) on conflict do nothing;
  select failed_count, window_started_at, locked_until into attempts
    from public.pin_verification_attempts where user_id = _user_id for update;

  if attempts.locked_until is not null and attempts.locked_until > now() then
    return 'rate_limited';
  end if;

  if attempts.locked_until is not null or attempts.window_started_at + interval '15 minutes' <= now() then
    update public.pin_verification_attempts
      set failed_count = 0, window_started_at = now(), locked_until = null where user_id = _user_id;
    attempts.failed_count := 0;
  end if;

  -- Comparaison en temps constant (OU exclusif cumulé sur tous les octets, à longueur égale).
  if _pin_hash is not null then
    stored_bytes := convert_to(stored_hash, 'UTF8');
    given_bytes := convert_to(_pin_hash, 'UTF8');
    if length(stored_bytes) = length(given_bytes) then
      for i in 0 .. length(stored_bytes) - 1 loop
        diff := diff | (get_byte(stored_bytes, i) # get_byte(given_bytes, i));
      end loop;
      matches := diff = 0;
    end if;
  end if;

  if matches then
    update public.pin_verification_attempts
      set failed_count = 0, window_started_at = now(), locked_until = null where user_id = _user_id;
    return 'ok';
  end if;

  if attempts.failed_count + 1 >= 5 then
    update public.pin_verification_attempts
      set failed_count = attempts.failed_count + 1, locked_until = now() + interval '15 minutes'
      where user_id = _user_id;
    return 'rate_limited';
  end if;

  update public.pin_verification_attempts
    set failed_count = attempts.failed_count + 1 where user_id = _user_id;
  return 'invalid_pin';
end;
$$;

revoke all on function public.verify_parent_pin_attempt(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_parent_pin_attempt(uuid, text) to service_role;
