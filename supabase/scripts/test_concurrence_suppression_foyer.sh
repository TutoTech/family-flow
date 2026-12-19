#!/usr/bin/env bash
# Test de concurrence réel de la suppression d'un foyer (WORK-503, CA-08a, CA-08b, CA-08c) : deux sessions psql
# vérifient que begin_family_deletion (FOR UPDATE) attend un envoi Storage déjà admis (FOR SHARE), qu'il échoue
# proprement (55P03) si l'envoi dure plus de 5 s, et qu'un envoi en attente derrière le marqueur est refusé.
# Pile Supabase locale uniquement : aucune URL n'est acceptée, l'hôte est validé avant toute connexion.
# Usage : bash supabase/scripts/test_concurrence_suppression_foyer.sh   (sortie TAP, code 0 si tout passe)
set -euo pipefail
cd "$(dirname "$0")/../.."
unset DB_URL PGHOST PGHOSTADDR PGPORT PGSERVICE PGSERVICEFILE PGSYSCONFDIR

if ! statut="$(supabase status -o json 2>/dev/null)"; then
  echo "pile Supabase locale arrêtée" >&2
  exit 2
fi
if ! DB_URL="$(printf '%s' "$statut" | python3 -I supabase/scripts/verifier_hote_local.py)"; then
  exit 2
fi

F=00000000-0000-4000-8000-0000000004f0
PF=00000000-0000-4000-8000-0000000004f1
SESSIONS="'work503_detenteur', 'work503_attente'"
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
# Objets Storage d'abord (la suppression directe exige le réglage explicite), puis foyer, puis utilisateur (le job suit).
nettoyer() {
  sql >/dev/null <<SQL
begin;
set local storage.allow_delete_query = 'true';
delete from storage.objects where name like '$F/%' or name like '$PF/%';
commit;
delete from public.families where id = '$F';
delete from auth.users where id = '$PF';
SQL
}
preparer() {
  sql >/dev/null <<SQL
insert into auth.users (id, instance_id, aud, role, email, raw_user_meta_data)
values ('$PF', '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', 'work503-f1@example.test',
  json_build_object('name', 'W503 parent', 'role', 'parent'));
insert into public.families (id, name, invite_code, plan) values ('$F', 'Foyer course 503', 'ffff5030', 'free');
update public.profiles set family_id = '$F' where user_id = '$PF';
SQL
}
fin() { arreter_sessions; nettoyer || true; rm -f "${TEMPS[@]}"; }

trap fin EXIT
arreter_sessions
nettoyer
preparer

# Attend que la session « attente » soit bloquée sur un verrou (ou, pour la reprise, qu'elle attende encore).
read -r -d '' ATTENDRE_BLOCAGE <<'SQL' || true
do $$ declare _fin timestamptz := clock_timestamp() + interval '15 seconds'; begin
  loop
    perform pg_stat_clear_snapshot(); -- sinon pg_stat_activity reste figé pour toute la transaction
    exit when exists (select 1 from pg_stat_activity
                      where application_name = 'work503_attente' and wait_event_type = 'Lock');
    if clock_timestamp() > _fin then raise exception 'attente_non_bloquee'; end if;
    perform pg_sleep(0.05);
  end loop; end $$;
SQL
CLAIMS="select set_config('request.jwt.claims', '{\"sub\":\"$PF\",\"role\":\"authenticated\"}', true);"
ENVOI_PREUVE="set local role authenticated; $CLAIMS
insert into storage.objects (bucket_id, name) values ('task-evidence', '$F/tache/en-vol.jpg');"
ENVOI_AVATAR="set local role authenticated; $CLAIMS
insert into storage.objects (bucket_id, name) values ('avatars', '$PF/avatar');"
DEMARRER="set role service_role; select public.begin_family_deletion('$PF');"

# lancer_detenteur <script détenteur> : session qui tient un verrou sur le foyer, jusqu'à ce que l'autre attende.
lancer_detenteur() {
  local err pret=f i
  err=$(mktemp); TEMPS+=("$err"); ERR_D=$err
  printf '%s\n' "begin;" "$1" "reset role;" "$2" "commit;" |
    PGAPPNAME=work503_detenteur timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err" &
  PID_D=$!; PIDS+=("$PID_D")
  for i in $(seq 150); do
    pret=$(sql -c "select coalesce(bool_or(backend_xid is not null), false) from pg_stat_activity
                   where application_name = 'work503_detenteur'")
    [ "$pret" = t ] && break
    sleep 0.1
  done
  if [ "$pret" != t ]; then ok 1 "le détenteur tient ses verrous en moins de 15 s"; exit 1; fi
}
lancer_attente() {
  local err; err=$(mktemp); TEMPS+=("$err"); ERR_A=$err
  printf '%s\n' "$1" |
    PGAPPNAME=work503_attente timeout 60 psql "$DB_URL" -X -q -At -v ON_ERROR_STOP=1 >/dev/null 2>"$err" &
  PID_A=$!; PIDS+=("$PID_A")
}
rearmer() { nettoyer; preparer; }

# CA-08a (preuves) : l'envoi admis (FOR SHARE) bloque le démarrage ; après son commit, le démarrage réussit et
# l'objet en vol est bien présent, donc visible du nettoyage Storage qui suit.
lancer_detenteur "$ENVOI_PREUVE" "$ATTENDRE_BLOCAGE"
lancer_attente "$DEMARRER"
rc_d=0; rc_a=0; wait "$PID_D" || rc_d=$?; wait "$PID_A" || rc_a=$?
ok "$rc_d" "CA-08a : le démarrage de la suppression a attendu l'envoi de preuve admis (verrou FOR SHARE)"
ok "$rc_a" "CA-08a : le démarrage réussit une fois l'envoi commité"
verifier "CA-08a : l'objet en vol est présent et le marqueur posé après lui" "select
  exists (select 1 from storage.objects where bucket_id = 'task-evidence' and name = '$F/tache/en-vol.jpg')
  and (select deletion_started_at from public.families where id = '$F') is not null
  and (select count(*) from public.family_deletion_jobs where family_id = '$F') = 1"

# CA-08a (avatars) : même barrière pour le second bucket.
rearmer
lancer_detenteur "$ENVOI_AVATAR" "$ATTENDRE_BLOCAGE"
lancer_attente "$DEMARRER"
rc_d=0; rc_a=0; wait "$PID_D" || rc_d=$?; wait "$PID_A" || rc_a=$?
ok "$rc_d" "CA-08a : le démarrage a attendu l'envoi d'avatar admis"
ok "$rc_a" "CA-08a : le démarrage réussit une fois l'avatar commité"
verifier "CA-08a : l'avatar en vol est présent avant le marqueur" "select
  exists (select 1 from storage.objects where bucket_id = 'avatars' and name = '$PF/avatar')
  and (select deletion_started_at from public.families where id = '$F') is not null"

# CA-08c : un envoi qui dépasse lock_timeout (5 s) fait échouer proprement le démarrage (55P03), sans job ni marqueur.
rearmer
lancer_detenteur "$ENVOI_PREUVE" "select pg_sleep(7);"
lancer_attente "$DEMARRER"
rc_d=0; rc_a=0; wait "$PID_D" || rc_d=$?; wait "$PID_A" || rc_a=$?
ok "$rc_d" "CA-08c : l'envoi lent a pu commiter"
if [ "$rc_a" != 0 ] && grep -qi "lock timeout" "$ERR_A"; then ok 0 "CA-08c : le démarrage échoue sur lock_timeout"
else ok 1 "CA-08c : le démarrage échoue sur lock_timeout"; fi
verifier "CA-08c : aucun job ni marqueur après l'échec" "select
  (select count(*) from public.family_deletion_jobs where family_id = '$F') = 0
  and (select deletion_started_at from public.families where id = '$F') is null"

# CA-08b (réciproque) : un envoi qui attend derrière begin_family_deletion relit le marqueur commité et est refusé.
rearmer
lancer_detenteur "$DEMARRER" "$ATTENDRE_BLOCAGE"
lancer_attente "begin;
set local lock_timeout = '20s';
$ENVOI_PREUVE
commit;"
rc_d=0; rc_a=0; wait "$PID_D" || rc_d=$?; wait "$PID_A" || rc_a=$?
ok "$rc_d" "CA-08b : le démarrage a vu l'envoi attendre son verrou, puis a commité"
if [ "$rc_a" != 0 ] && grep -qi "row-level security" "$ERR_A"; then ok 0 "CA-08b : l'envoi en attente est refusé après le marqueur"
else ok 1 "CA-08b : l'envoi en attente est refusé après le marqueur"; fi
verifier "CA-08b : aucun objet inséré après le marqueur" "select count(*) = 0 from storage.objects where name = '$F/tache/en-vol.jpg'"

nettoyer
verifier "aucune ligne restante (foyer, utilisateur, profil, job, objets)" "select
  (select count(*) from public.families where id = '$F') + (select count(*) from auth.users where id = '$PF')
  + (select count(*) from public.profiles where user_id = '$PF') + (select count(*) from public.family_deletion_jobs where family_id = '$F')
  + (select count(*) from storage.objects where name like '$F/%' or name like '$PF/%') = 0"
verifier "aucune session work503_* restante" \
  "select count(*) = 0 from pg_stat_activity where application_name in ($SESSIONS)"
echo "1..$N"
[ "$ECHECS" = 0 ]
