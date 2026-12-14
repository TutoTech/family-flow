#!/usr/bin/env bash
# Test de concurrence réel (CA-20, CA-21, CA-23) : deux sessions psql se disputent la dernière place d'enfant
# d'un foyer, par l'adhésion par code et par attach_child_to_family ; une seule affectation doit réussir.
# Pile Supabase locale uniquement : aucune URL n'est acceptée, l'hôte est validé avant toute connexion (CA-24).
# Usage : bash supabase/scripts/test_concurrence_derniere_place.sh   (sortie TAP, code 0 si tout passe)
set -euo pipefail
cd "$(dirname "$0")/../.."
# Aucune connexion fournie par l'appelant : ni DB_URL, ni variables libpq qui pourraient rediriger psql
# (hôte, adresse, port, fichier de service).
unset DB_URL PGHOST PGHOSTADDR PGPORT PGSERVICE PGSERVICEFILE PGSYSCONFDIR

# 1. Statut de la pile, puis validation de l'hôte : rien n'est lancé ni écrit avant.
if ! statut="$(supabase status -o json 2>/dev/null)"; then
  echo "pile Supabase locale arrêtée" >&2
  exit 2
fi
if ! DB_URL="$(printf '%s' "$statut" | python3 -I supabase/scripts/verifier_hote_local.py)"; then
  exit 2
fi

F=00000000-0000-4000-8000-0000000003f0
PF=00000000-0000-4000-8000-0000000003f1
CX=00000000-0000-4000-8000-0000000003f2
CY=00000000-0000-4000-8000-0000000003f3
SESSIONS="'work36_detenteur', 'work36_attente'"
PIDS=()
TEMPS=()
N=0
ECHECS=0

sql() { timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 "$@"; }
ok() {
  N=$((N + 1))
  if [ "$1" = 0 ]; then echo "ok $N - $2"; else echo "not ok $N - $2"; ECHECS=$((ECHECS + 1)); fi
}
verifier() { if [ "$(sql -c "$2")" = t ]; then ok 0 "$1"; else ok 1 "$1"; fi; }
arreter_sessions() {
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; done
  sql -c "select pg_terminate_backend(pid) from pg_stat_activity
          where application_name in ($SESSIONS) and pid <> pg_backend_pid()" >/dev/null || true
}
# Foyer d'abord (cascades sur les tables par foyer, profils remis à NULL), puis utilisateurs (profils, rôles, stats).
nettoyer() { sql -c "delete from public.families where id = '$F'" -c "delete from auth.users where id in ('$PF', '$CX', '$CY')" >/dev/null; }
preparer() {
  sql >/dev/null <<SQL
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000003' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', 'work36-' || k || '@example.test', json_build_object('name', 'W36 ' || k, 'role', r)
from (values ('f1', 'parent'), ('f2', 'child'), ('f3', 'child')) u(k, r);
insert into public.families (id, name, invite_code, plan) values ('$F', 'Foyer course', 'ffff3333', 'free');
update public.profiles set family_id = '$F' where user_id = '$PF';
SQL
}
fin() { arreter_sessions; nettoyer || true; rm -f "${TEMPS[@]}"; }

# 2. Seulement maintenant : trap, nettoyage d'un éventuel essai interrompu (sessions orphelines comprises), données.
trap fin EXIT
arreter_sessions
nettoyer
preparer

read -r -d '' ATTENDRE_BLOCAGE <<'SQL' || true
do $$ declare _fin timestamptz := clock_timestamp() + interval '15 seconds'; begin
  loop
    perform pg_stat_clear_snapshot(); -- sinon pg_stat_activity reste figé pour toute la transaction
    exit when exists (select 1 from pg_stat_activity
                      where application_name = 'work36_attente' and wait_event_type = 'Lock');
    if clock_timestamp() > _fin then raise exception 'attente_non_bloquee'; end if;
    perform pg_sleep(0.05);
  end loop; end $$;
SQL
ADHESION_CX="set local role authenticated;
select set_config('request.jwt.claims', '{\"sub\":\"$CX\",\"role\":\"authenticated\"}', true);
select joined_family_id from public.join_family_by_invite_code('ffff3333');"

# course <CA> <appel détenteur> <appel en attente> <gagnant> <perdant>
course() {
  local ca=$1 err_d err_a pid_d pid_a rc_d=0 rc_a=0 pret=f i
  err_d=$(mktemp); err_a=$(mktemp); TEMPS+=("$err_d" "$err_a")
  printf '%s\n' "begin;" "$2" "reset role;" "$ATTENDRE_BLOCAGE" "commit;" |
    PGAPPNAME=work36_detenteur timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err_d" &
  pid_d=$!; PIDS+=("$pid_d")
  # L'attente ne démarre que lorsque le détenteur a un xid, attribué dès le FOR UPDATE du foyer.
  for i in $(seq 150); do
    pret=$(sql -c "select coalesce(bool_or(backend_xid is not null), false) from pg_stat_activity
                   where application_name = 'work36_detenteur'")
    [ "$pret" = t ] && break
    sleep 0.1
  done
  if [ "$pret" != t ]; then ok 1 "$ca : le détenteur tient ses verrous en moins de 15 s"; exit 1; fi
  printf '%s\n' "$3" |
    PGAPPNAME=work36_attente timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err_a" &
  pid_a=$!; PIDS+=("$pid_a")
  wait "$pid_d" || rc_d=$?
  wait "$pid_a" || rc_a=$?
  ok "$rc_d" "$ca : le détenteur a vu l'autre session attendre le verrou, puis a commité"
  if [ "$rc_a" != 0 ] && grep -q "Family member limit reached" "$err_a"; then ok 0 "$ca : la seconde affectation est refusée par le quota"
  else ok 1 "$ca : la seconde affectation est refusée par le quota"; fi
  verifier "$ca : F compte exactement 1 enfant" "select count(*) = 1 from public.profiles p
    join public.user_roles r on r.user_id = p.user_id where p.family_id = '$F' and r.role = 'child'"
  verifier "$ca : le gagnant est dans F, le perdant sans foyer" "select
    (select family_id from public.profiles where user_id = '$4') = '$F'
    and (select family_id from public.profiles where user_id = '$5') is null"
}

course CA-20 "$ADHESION_CX" "set lock_timeout = '20s';
set role service_role;
select public.attach_child_to_family('$CY', '$F');" "$CX" "$CY"
nettoyer
preparer
course CA-21 "set local role service_role;
select public.attach_child_to_family('$CY', '$F');" "begin;
set local lock_timeout = '20s';
$ADHESION_CX
commit;" "$CY" "$CX"

nettoyer
verifier "CA-23 : aucune ligne restante (foyer, utilisateurs, profils, rôles, stats, tâches)" "select
  (select count(*) from public.families where id = '$F') + (select count(*) from auth.users where id in ('$PF', '$CX', '$CY'))
  + (select count(*) from public.profiles where user_id in ('$PF', '$CX', '$CY'))
  + (select count(*) from public.user_roles where user_id in ('$PF', '$CX', '$CY'))
  + (select count(*) from public.child_stats where child_id in ('$PF', '$CX', '$CY'))
  + (select count(*) from public.task_templates where family_id = '$F') = 0"
verifier "CA-23 : aucune session work36_* restante" \
  "select count(*) = 0 from pg_stat_activity where application_name in ($SESSIONS)"
echo "1..$N"
[ "$ECHECS" = 0 ]
