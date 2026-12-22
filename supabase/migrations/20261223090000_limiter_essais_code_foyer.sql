-- Limiter les essais de code du foyer (WORK-539).
-- Les trois points d'entrée qui vérifient un code de foyer (get_child_login_email, join_family_with_code, utilisée
-- aussi par l'ancienne join_family_by_invite_code, et find_family_for_child_signup, appelée par l'Edge Function
-- create-child-account) comptent les essais ratés par
-- appareil (clé dérivée de l'adresse IP). Après 10 échecs en 15 minutes, l'appareil est refusé pendant 15 minutes,
-- même avec un bon code. Le code du foyer ne s'écrit plus que par une fonction serveur.
--
-- Type : expand. Nouvelle table (schéma private, hors API), nouvelles fonctions (dont la RPC d'adhésion
-- join_family_with_code), nouveau déclencheur ; deux fonctions redéfinies avec la même signature. Aucun DROP (hors drop trigger if exists de son propre déclencheur, pour
-- l'idempotence), aucune réécriture de donnée existante.
-- Compatibilité N-1 : l'ancien front affiche le code brut too_many_attempts après 10 échecs. Il appelle encore
-- join_family_by_invite_code, qui rattache toujours avec un bon code mais ne renvoie plus aucune ligne ni aucun refus
-- lié au code : il affiche « Bienvenue » sans nom de foyer puis recharge la page, avec un bon code comme avec un
-- mauvais code ou le code d'un foyer plein (aucun rattachement dans ces deux derniers cas). L'ancienne Edge Function lit families directement et continue de fonctionner, sans limite.
-- Durée / verrous : instantanée ; CREATE TRIGGER prend un verrou SHARE ROW EXCLUSIVE bref sur families.
-- Retour arrière : nouvelle migration qui recrée get_child_login_email (20260319070326_child_login_helper.sql) et
-- join_family_by_invite_code (20261219120000_family_deletion_guard.sql). La garde sur invite_code, la table et
-- join_family_with_code peuvent rester (la table se vide d'elle-même en 30 minutes au plus).
--
-- Pourquoi les échecs ne lèvent pas d'exception : PostgREST annule la transaction sur exception, ce qui annulerait
-- l'incrément du compteur. Seul le refus « bloqué », qui n'écrit rien, lève une exception.
-- Contournements écartés : un appel GET /rpc/... s'exécute en transaction en lecture seule et échoue sur la
-- première écriture du verrou, avant toute lecture du code. L'en-tête « Prefer: tx=rollback » reste refusé tant
-- que le réglage PostgREST db-tx-end garde sa valeur par défaut (commit) : s'il change, un client pourrait annuler
-- son compteur.
-- Forme de la réponse : un client peut demander à PostgREST d'annuler la transaction selon le nombre de lignes
-- renvoyées ou leur contenu (réponse « objet unique », filtres sur le résultat, max-affected). Si une fonction
-- d'ensemble renvoyait 0 ligne pour un code inconnu et 1 pour un bon code, il saurait si un code est bon sans que
-- l'essai raté soit compté. Les points d'entrée appelables par un client ont donc une réponse dont la forme ne
-- dépend pas du code : un scalaire (get_child_login_email, join_family_with_code : toujours une ligne, aucun
-- filtre possible) ou jamais aucune ligne (join_family_by_invite_code, conservée pour le front N-1).
-- lock_timeout : échec propre au bout de 5 s plutôt que de mettre l'application en file derrière la migration.

set local lock_timeout = '5s';

-- 1. Compteurs d'essais ratés de code du foyer, par appareil. Schéma private : hors API, aucun droit client.
-- L'adresse est stockée en clair (un hachage d'IPv4 se renverse trivialement) ; la protection est la conservation
-- courte (15 à 30 minutes après le dernier essai) et l'absence de droits clients.
create table if not exists private.invite_code_attempts (
  client_key text primary key,
  window_started_at timestamptz not null default now(),
  failures integer not null default 0 check (failures >= 0 and failures < 10),
  blocked_until timestamptz,
  expires_at timestamptz not null default now() + interval '15 minutes'
);
create index if not exists invite_code_attempts_expires_at_idx on private.invite_code_attempts (expires_at);
alter table private.invite_code_attempts enable row level security;
revoke all on table private.invite_code_attempts from public, anon, authenticated;

-- 2. Clé client tirée de X-Forwarded-For : l'adresse publique la plus à droite (chaque proxy ajoute à droite
-- l'adresse qu'il voit ; un client ne peut écrire qu'à gauche). Sans adresse publique : la plus à gauche (réseau
-- local, pile de développement). IPv6 regroupée par /64 pour qu'un attaquant ne change pas d'adresse à volonté.
-- Hypothèse : aucun proxy public (CDN) devant l'API ; sinon, adapter cette fonction dans une nouvelle migration.
create or replace function private.invite_attempt_client_key(_forwarded_for text)
returns text
language plpgsql
immutable
set search_path = pg_catalog, pg_temp
as $$
declare
  _parts text[] := string_to_array(coalesce(_forwarded_for, ''), ',');
  _private constant inet[] := array['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16', '127.0.0.0/8',
    '169.254.0.0/16', '100.64.0.0/10', '::1/128', 'fc00::/7', 'fe80::/10']::inet[];
  _ip inet;
  _leftmost inet;
  _chosen inet;
  i integer;
begin
  for i in reverse coalesce(array_length(_parts, 1), 0) .. 1 loop
    begin
      _ip := btrim(_parts[i])::inet;
    exception when others then
      continue;
    end;
    _leftmost := _ip;
    if _chosen is null and not (_ip <<= any (_private)) then
      _chosen := _ip;
    end if;
  end loop;
  _chosen := coalesce(_chosen, _leftmost);
  if _chosen is null then
    return 'inconnue';
  end if;
  if family(_chosen) = 6 and not (_chosen <<= '::ffff:0:0/96'::inet) then
    return host(network(set_masklen(_chosen, 64))) || '/64';
  end if;
  return host(_chosen);
end;
$$;

-- 3. Verrouille la ligne de la clé jusqu'à la fin de la transaction (les requêtes parallèles d'une même adresse
-- passent l'une après l'autre) ; vrai si l'appareil est bloqué. Purge au passage les lignes expirées des autres
-- adresses, pour que la conservation reste bornée même sans nouvel échec.
create or replace function private.invite_attempt_lock(_client_key text)
returns boolean
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  _blocked_until timestamptz;
begin
  delete from private.invite_code_attempts
   where client_key in (select a.client_key from private.invite_code_attempts a
                         where a.expires_at < now() and a.client_key <> _client_key
                           for update skip locked);
  loop
    select a.blocked_until into _blocked_until
      from private.invite_code_attempts a where a.client_key = _client_key for update;
    if found then
      return _blocked_until is not null and _blocked_until > now();
    end if;
    -- Ligne absente (ou supprimée entre-temps par une purge concurrente) : on la crée puis on la verrouille.
    insert into private.invite_code_attempts (client_key) values (_client_key) on conflict (client_key) do nothing;
  end loop;
end;
$$;

-- 4. Compte un essai raté (normalement après invite_attempt_lock, dans la même transaction ; correcte seule aussi).
-- Au 10e échec de la fenêtre : blocage de 15 minutes, non prolongé ensuite. Un succès ne remet rien à zéro.
create or replace function private.invite_attempt_fail(_client_key text)
returns void
language plpgsql
volatile
set search_path = pg_catalog, pg_temp
as $$
declare
  _window timestamptz;
  _failures integer;
begin
  perform private.invite_attempt_lock(_client_key);
  select a.window_started_at, a.failures into _window, _failures
    from private.invite_code_attempts a where a.client_key = _client_key;
  if _failures = 0 or _window <= now() - interval '15 minutes' then
    _window := now();
    _failures := 0;
  end if;
  _failures := _failures + 1;
  if _failures >= 10 then
    update private.invite_code_attempts
       set window_started_at = now(), failures = 0,
           blocked_until = now() + interval '15 minutes', expires_at = now() + interval '15 minutes'
     where client_key = _client_key;
  else
    update private.invite_code_attempts
       set window_started_at = _window, failures = _failures, expires_at = _window + interval '15 minutes'
     where client_key = _client_key;
  end if;
end;
$$;

revoke all on function private.invite_attempt_client_key(text) from public, anon, authenticated;
revoke all on function private.invite_attempt_lock(text) from public, anon, authenticated;
revoke all on function private.invite_attempt_fail(text) from public, anon, authenticated;

-- 5. Connexion enfant (anonyme) : même signature, droits anon / authenticated conservés.
create or replace function public.get_child_login_email(_child_name text, _invite_code text)
returns text
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  _client text := private.invite_attempt_client_key(
    nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for');
  _family_id uuid;
  _user_id uuid;
  _email text;
begin
  -- Pendant le blocage, aucun code n'est vérifié, même un bon : sinon l'oracle subsisterait.
  if private.invite_attempt_lock(_client) then
    raise exception 'too_many_attempts';
  end if;

  select f.id into _family_id from public.families f where f.invite_code = lower(trim(_invite_code));
  if _family_id is not null then
    select p.user_id into _user_id
      from public.profiles p
      join public.user_roles ur on ur.user_id = p.user_id
     where p.family_id = _family_id
       and ur.role = 'child'
       and lower(trim(p.name)) = lower(trim(_child_name));
  end if;

  -- Code inconnu ou prénom absent du foyer : même réponse, essai compté (NULL, pas d'exception).
  if _user_id is null then
    perform private.invite_attempt_fail(_client);
    return null;
  end if;

  select u.email into _email from auth.users u where u.id = _user_id;
  return _email;
end;
$$;

-- 6. Adhésion d'un parent par code. Réponse scalaire (jsonb), donc toujours une seule ligne : sa forme ne dépend pas
-- du code. NULL pour un code vide, inconnu ou d'un foyer en cours de suppression (essai compté, sans exception) ;
-- sinon l'identifiant et le nom du foyer rejoint.
create or replace function public.join_family_with_code(_code text)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
set statement_timeout to '60s'
as $$
declare
  _uid uuid := auth.uid();
  _norm text := lower(trim(coalesce(_code, '')));
  _client text;
  _family uuid;
  _family_name text;
  _closed timestamptz;
  _current uuid;
begin
  if _uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;

  -- Avant toute lecture du code : un compte déjà rattaché reçoit la même réponse quel que soit le code (pas d'oracle).
  select p.family_id into _current from public.profiles p where p.user_id = _uid;
  if not found then
    raise exception 'profile_not_found';
  end if;
  if _current is not null then
    raise exception 'already_in_family';
  end if;

  _client := private.invite_attempt_client_key(
    nullif(current_setting('request.headers', true), '')::json ->> 'x-forwarded-for');
  if private.invite_attempt_lock(_client) then
    raise exception 'too_many_attempts';
  end if;

  if _norm <> '' and length(_norm) <= 64 then
    -- Le verrou sur le foyer sérialise les adhésions concurrentes : le comptage des quotas reste juste.
    select f.id, f.name, f.deletion_started_at into _family, _family_name, _closed
      from public.families f where f.invite_code = _norm for update;
  end if;
  -- Code vide, inconnu ou foyer en cours de suppression : NULL et essai compté. Pas d'exception, sinon PostgREST
  -- annulerait l'incrément du compteur.
  if _family is null or _closed is not null then
    perform private.invite_attempt_fail(_client);
    return null;
  end if;

  -- Relecture verrouillée : deux adhésions simultanées du même compte ne passent pas toutes les deux.
  select p.family_id into _current from public.profiles p where p.user_id = _uid for update;
  if _current is not null then
    raise exception 'already_in_family';
  end if;

  -- Les quotas du plan restent appliqués par les triggers existants sur profiles.
  update public.profiles p set family_id = _family where p.user_id = _uid;
  return jsonb_build_object('joined_family_id', _family, 'joined_family_name', _family_name);
end;
$$;

revoke all on function public.join_family_with_code(text) from public, anon;
grant execute on function public.join_family_with_code(text) to authenticated;

-- Ancienne RPC d'adhésion, conservée pour le front N-1 (même signature). Elle rattache comme join_family_with_code
-- mais sa réponse ne dépend jamais du code : aucune ligne, et aucun refus lié au code. Un code inconnu renvoie
-- 0 ligne : avec une réponse « objet unique », PostgREST annule alors la transaction et l'essai raté n'est pas
-- compté. Un refus propre à un bon code (foyer plein, rattachement concurrent) servirait donc d'oracle sans limite.
-- Seuls les refus levés avant toute lecture du code sont relancés. À supprimer dans une migration « contract »
-- une fois le front N-1 retiré.
create or replace function public.join_family_by_invite_code(_code text)
returns table (joined_family_id uuid, joined_family_name text)
language plpgsql
security definer
set search_path = public, pg_temp
set statement_timeout to '60s'
as $$
declare
  _uid uuid := auth.uid();
  _current uuid;
begin
  -- Refus indépendants du code, vérifiés ici pour ne pas les confondre avec les mêmes messages levés plus loin.
  if _uid is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select p.family_id into _current from public.profiles p where p.user_id = _uid;
  if not found then
    raise exception 'profile_not_found';
  end if;
  if _current is not null then
    raise exception 'already_in_family';
  end if;

  begin
    perform public.join_family_with_code(_code);
  exception when others then
    -- Le blocage est vérifié avant toute lecture du code : même réponse pour tous les codes.
    if sqlerrm = 'too_many_attempts' then
      raise;
    end if;
    -- Tout autre refus vient après la lecture d'un bon code (quotas du plan, rattachement concurrent) : on le tait.
    -- Le bloc annule ses propres écritures ; rien n'a été compté pour ce code, qui n'est pas un essai raté.
  end;
end;
$$;

revoke all on function public.join_family_by_invite_code(text) from public, anon;
grant execute on function public.join_family_by_invite_code(text) to authenticated;

-- 7. Inscription d'un enfant (réservée à service_role, appelée par l'Edge Function create-child-account). L'adresse
-- est passée en paramètre : l'Edge Function appelle PostgREST avec ses propres en-têtes et transmet donc
-- l'en-tête x-forwarded-for de la requête qu'elle a reçue.
create or replace function public.find_family_for_child_signup(_invite_code text, _forwarded_for text)
returns table (found_family_id uuid, found_family_name text, found_family_plan text)
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  _client text := private.invite_attempt_client_key(_forwarded_for);
  _norm text := lower(trim(coalesce(_invite_code, '')));
begin
  if private.invite_attempt_lock(_client) then
    raise exception 'too_many_attempts';
  end if;
  -- Un foyer en cours de suppression est traité comme un code inconnu, comme pour l'adhésion d'un parent.
  return query
    select f.id, f.name, f.plan
      from public.families f
     where _norm <> '' and f.invite_code = _norm and f.deletion_started_at is null;
  if not found then
    perform private.invite_attempt_fail(_client);
  end if;
end;
$$;

revoke all on function public.find_family_for_child_signup(text, text) from public, anon, authenticated;
grant execute on function public.find_family_for_child_signup(text, text) to service_role;

-- 8. Le code du foyer ne change que par une fonction serveur (SECURITY DEFINER, exécutée en tant que propriétaire).
-- SECURITY INVOKER volontaire, sur le modèle de guard_families_plan : current_user vaut 'anon' / 'authenticated'
-- pour une requête PostgREST directe. Déclencheur BEFORE : il passe avant le contrôle d'unicité, donc proposer le
-- code d'un autre foyer renvoie 42501 et non 23505 (plus d'oracle d'existence).
create or replace function public.guard_families_invite_code()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if current_user in ('anon', 'authenticated') and new.invite_code is distinct from old.invite_code then
    raise exception 'invite_code_forbidden' using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists aa_guard_families_invite_code on public.families;
create trigger aa_guard_families_invite_code
  before update of invite_code on public.families
  for each row execute function public.guard_families_invite_code();
