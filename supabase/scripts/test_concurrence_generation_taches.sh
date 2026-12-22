#!/usr/bin/env bash
# Test de concurrence réel (WORK-458, CA-05) : 8 sessions psql (4 en tant que parent, 4 en tant qu'enfant) appellent
# en même temps public.generate_daily_task_instances sur un foyer de 16 modèles quotidiens, sur 3 tours ; le foyer
# doit compter exactement une instance par modèle et par jour.
# Pile Supabase locale uniquement : aucune URL n'est acceptée, l'hôte est validé avant toute connexion.
# Usage : bash supabase/scripts/test_concurrence_generation_taches.sh   (sortie TAP, code 0 si tout passe)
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

F=00000000-0000-4000-8000-0000000004f0
PF=00000000-0000-4000-8000-0000000004f1
CF=00000000-0000-4000-8000-0000000004f2
CLE=458458
APPELS=8
TOURS=3
MODELES=16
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
          where application_name like 'work458\_%' and pid <> pg_backend_pid()" >/dev/null || true
}
# Foyer d'abord (cascades sur les tables par foyer, profils remis à NULL), puis utilisateurs (profils, rôles, stats).
nettoyer() { sql -c "delete from public.families where id = '$F'" -c "delete from auth.users where id in ('$PF', '$CF')" >/dev/null; }
preparer() {
  sql >/dev/null <<SQL
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
select ('00000000-0000-4000-8000-0000000004' || k)::uuid, '00000000-0000-0000-0000-000000000000', 'authenticated',
  'authenticated', 'work458-' || k || '@example.test', json_build_object('name', 'W458 ' || k, 'role', r)
from (values ('f1', 'parent'), ('f2', 'child')) u(k, r);
insert into public.families (id, name, invite_code, plan) values ('$F', 'Foyer génération', 'ffff4580', 'free');
update public.profiles set family_id = '$F' where user_id in ('$PF', '$CF');
-- Les modèles d'exemple éventuels sont retirés : le foyer compte exactement $MODELES modèles quotidiens.
delete from public.task_templates where family_id = '$F';
insert into public.task_templates (family_id, assigned_to_user_id, title, recurrence_type, due_time, created_by_user_id)
select '$F', '$CF', 'Modèle ' || g, 'daily', '18:00', '$PF' from generate_series(1, $MODELES) g;
SQL
}
fin() { arreter_sessions; nettoyer || true; rm -f "${TEMPS[@]}"; }

# 2. Seulement maintenant : trap, nettoyage d'un éventuel essai interrompu (sessions orphelines comprises), données.
trap fin EXIT
arreter_sessions
nettoyer
preparer

# La barrière tient le verrou consultatif exclusif tant que les $APPELS sessions ne l'attendent pas toutes, puis le
# libère : elles partent ensemble.
read -r -d '' BARRIERE <<SQL || true
select pg_advisory_lock($CLE);
do \$\$ declare _fin timestamptz := clock_timestamp() + interval '15 seconds'; begin
  loop
    perform pg_stat_clear_snapshot(); -- sinon pg_stat_activity reste figé pour toute la transaction
    exit when (select count(*) from pg_stat_activity
               where application_name like 'work458\_appel\_%' and wait_event_type = 'Lock') = $APPELS;
    if clock_timestamp() > _fin then raise exception 'appels_non_bloques'; end if;
    perform pg_sleep(0.05);
  end loop; end \$\$;
select pg_advisory_unlock($CLE);
SQL

tour() {
  local t=$1 i sub err pid_b rc_b=0 pret=f rc
  local pids_appels=()
  sql -c "delete from public.task_instances where family_id = '$F'" >/dev/null
  err=$(mktemp); TEMPS+=("$err")
  printf '%s\n' "$BARRIERE" | PGAPPNAME=work458_barriere timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err" &
  pid_b=$!; PIDS+=("$pid_b")
  for i in $(seq 150); do
    pret=$(sql -c "select exists (select 1 from pg_locks l join pg_stat_activity a on a.pid = l.pid
                   where a.application_name = 'work458_barriere' and l.locktype = 'advisory' and l.granted)")
    [ "$pret" = t ] && break
    sleep 0.1
  done
  if [ "$pret" != t ]; then ok 1 "tour $t : la barrière tient le verrou en moins de 15 s"; exit 1; fi
  for i in $(seq "$APPELS"); do
    if [ $((i % 2)) = 1 ]; then sub=$PF; else sub=$CF; fi
    err=$(mktemp); TEMPS+=("$err")
    printf '%s\n' "set role authenticated;" \
      "select set_config('request.jwt.claims', '{\"sub\":\"$sub\",\"role\":\"authenticated\"}', false);" \
      "select pg_advisory_lock_shared($CLE); select pg_advisory_unlock_shared($CLE);" \
      "select public.generate_daily_task_instances('$F');" |
      PGAPPNAME="work458_appel_$i" timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err" &
    pids_appels+=("$!"); PIDS+=("$!")
  done
  wait "$pid_b" || rc_b=$?
  ok "$rc_b" "tour $t : les $APPELS appels attendaient la barrière, libérés ensemble"
  for i in $(seq "$APPELS"); do
    rc=0
    wait "${pids_appels[$((i - 1))]}" || rc=$?
    ok "$rc" "tour $t : l'appel $i ($([ $((i % 2)) = 1 ] && echo parent || echo enfant)) sort en code 0"
  done
  verifier "tour $t : F compte exactement $MODELES instances pour $MODELES modèles distincts" "select
    count(*) = $MODELES and count(distinct task_template_id) = $MODELES from public.task_instances where family_id = '$F'"
  verifier "tour $t : aucun couple (modèle, date) en double dans F" "select not exists (
    select 1 from public.task_instances where family_id = '$F'
    group by task_template_id, scheduled_for_date having count(*) > 1)"
}

for t in $(seq "$TOURS"); do tour "$t"; done

nettoyer
verifier "fin : aucune ligne restante (foyer, utilisateurs, profils, rôles, stats, modèles, instances)" "select
  (select count(*) from public.families where id = '$F') + (select count(*) from auth.users where id in ('$PF', '$CF'))
  + (select count(*) from public.profiles where user_id in ('$PF', '$CF'))
  + (select count(*) from public.user_roles where user_id in ('$PF', '$CF'))
  + (select count(*) from public.child_stats where child_id in ('$PF', '$CF'))
  + (select count(*) from public.task_templates where family_id = '$F')
  + (select count(*) from public.task_instances where family_id = '$F') = 0"
verifier "fin : aucune session work458_* restante" \
  "select count(*) = 0 from pg_stat_activity where application_name like 'work458\_%' and pid <> pg_backend_pid()"
echo "1..$N"
[ "$ECHECS" = 0 ]
