#!/usr/bin/env bash
# Builds the OWNED, DISPOSABLE local stack the load tests and the restart-chaos script run against, from nothing:
#   scratch Postgres 16 (loopback, this folder) built from the repository's real migrations -> synthetic users -> PostgREST with a freshly
#   generated JWT secret and service-role key -> the counting gateway (also the stand-in for Supabase Auth).
# Nothing here touches a hosted service. The generated secret and key live ONLY in the stack folder (mode 600), never in the repository: the
# script refuses a stack folder inside the repository.
#
#   server/scripts/loadtest/setup-local-stack.sh <stack-dir>            # <stack-dir> must not exist or must be empty
#   server/scripts/loadtest/stop-local-stack.sh <stack-dir> [--delete]
#
# Then (from server/):  . <stack-dir>/env.sh   and see the commands the script prints.
#
# Needs: PostgreSQL 16 (default /opt/homebrew/opt/postgresql@16/bin, override PG_BIN), `postgrest` on PATH (macOS: brew install postgrest),
# node, openssl, 3 GiB of free disk. Ports (override with env): LT_PG_PORT 55471, LT_PGRST_PORT 55472, LT_GW_PORT 55473. LT_USERS (default 1700)
# synthetic accounts. LT_SKIP_SERVICES=1 builds the database and files only. LT_FULL_SCHEMA=1 builds the FULL real schema (needed by the Daily Fritz
# and Quick Match harnesses, dfSpike.ts / quickMatchLoad.ts); the default schema is unchanged.
set -euo pipefail

STACK="${1:?usage: setup-local-stack.sh <stack-dir>}"
HERE="$(cd "$(dirname "$0")" && pwd)"
SERVER_DIR="$(cd "$HERE/../.." && pwd)"
REPO="$(cd "$SERVER_DIR/.." && pwd)"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
PG_PORT="${LT_PG_PORT:-55471}"
PGRST_PORT="${LT_PGRST_PORT:-55472}"
GW_PORT="${LT_GW_PORT:-55473}"
USERS="${LT_USERS:-1700}"
DB=racehorse_cap

die() { echo "setup-local-stack: $*" >&2; exit 1; }
need() { command -v "$1" >/dev/null 2>&1 || die "missing $1 ($2)"; }

[ -x "$PG_BIN/initdb" ] || die "PostgreSQL 16 not found at $PG_BIN (set PG_BIN; macOS: brew install postgresql@16)"
need postgrest "macOS: brew install postgrest"
need node "install Node"
need openssl "install openssl"
case "$USERS" in ''|*[!0-9]*) die "LT_USERS must be a number";; esac

mkdir -p "$STACK"
STACK="$(cd "$STACK" && pwd)"
case "$STACK" in "$REPO"|"$REPO"/*) die "the stack folder must be OUTSIDE the repository (it holds a generated secret): $STACK";; esac
[ -z "$(ls -A "$STACK")" ] || die "$STACK is not empty (use a new folder, or stop-local-stack.sh $STACK --delete first)"
FREE_KB="$(df -k "$STACK" | awk 'NR==2{print $4}')"
[ "$FREE_KB" -gt $((3 * 1024 * 1024)) ] || die "less than 3 GiB free on the stack volume"
for p in "$PG_PORT" "$PGRST_PORT" "$GW_PORT"; do
  if (exec 3<>"/dev/tcp/127.0.0.1/$p") 2>/dev/null; then die "port $p is already in use (set LT_PG_PORT / LT_PGRST_PORT / LT_GW_PORT)"; fi
done

echo "1/6 initdb in $STACK/pgdata"
"$PG_BIN/initdb" -D "$STACK/pgdata" -U postgres --auth=trust -E UTF8 >/dev/null
"$PG_BIN/pg_ctl" -D "$STACK/pgdata" -l "$STACK/pg.log" -w \
  -o "-p $PG_PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories='' -c shared_preload_libraries=pg_stat_statements -c max_connections=200" start >/dev/null

export PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=postgres PATH="$PG_BIN:$PATH" PGOPTIONS="-c client_min_messages=warning"

if [ "${LT_FULL_SCHEMA:-0}" = 1 ]; then
  # FULL schema (Daily Fritz, matchmaking, friends, ... : every supabase/*.sql and migration), built by the same script the identity RLS suite uses.
  echo "2/6 FULL schema from every supabase/*.sql and migration (setupIdentityAuditDb.sh, LT_FULL_SCHEMA=1)"
  bash "$SERVER_DIR/scripts/setupIdentityAuditDb.sh" "$DB" >/dev/null || die "full schema build failed"
else
  echo "2/6 schema from the repository's migrations (setupTerminalCompletionTestDb.sh + the three game-record/progress migrations)"
  ( cd "$SERVER_DIR" && TERMINAL_TEST_SCHEMA=pre-contract bash scripts/setupTerminalCompletionTestDb.sh "$DB" >/dev/null )
  for f in 2026-11-01_game_records.sql 2026-11-02_game_records_multiplayer.sql 2026-11-02_player_progress.sql; do
    psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -f "$REPO/supabase/migrations/$f" >/dev/null 2>&1 || die "migration $f failed"
  done
fi
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -c "create extension if not exists pg_stat_statements" >/dev/null

echo "3/6 $USERS synthetic users (ids 00000000-0000-4000-8000-<12 digits>)"
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -c "insert into auth.users (id) select ('00000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid from generate_series(1, $USERS) g" >/dev/null
psql -X -q -v ON_ERROR_STOP=1 -d "$DB" -c "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'local_authenticator') then create role local_authenticator noinherit login; end if; end \$\$; grant anon, authenticated, service_role to local_authenticator;" >/dev/null

echo "4/6 fresh JWT secret and service-role key (files are mode 600, outside the repository)"
umask 077
SECRET="$(openssl rand -hex 32)"
cat > "$STACK/postgrest.conf" <<CONF
db-uri = "postgres://local_authenticator@127.0.0.1:$PG_PORT/$DB"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$SECRET"
server-host = "127.0.0.1"
server-port = $PGRST_PORT
db-pool = 20
CONF
JWT_SECRET="$SECRET" node -e '
const c = require("node:crypto"); const b = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
const head = b({ alg: "HS256", typ: "JWT" }); const body = b({ role: "service_role", iss: "local-loadtest", iat: Math.floor(Date.now() / 1000) });
const sig = c.createHmac("sha256", process.env.JWT_SECRET).update(head + "." + body).digest("base64url");
process.stdout.write(head + "." + body + "." + sig);' > "$STACK/key.txt"
cat > "$STACK/env.sh" <<ENV
# source this from server/ :  . $STACK/env.sh
export LT_STACK_DIR="$STACK" LT_PG_PORT="$PG_PORT" LT_GW_PORT="$GW_PORT" LT_SEED="\${LT_SEED:-1}"
export PGHOST=127.0.0.1 PGPORT="$PG_PORT" PGUSER=postgres PATH="$PG_BIN:\$PATH"
# for rankedRestartChaos.ts (the gateway stands in for Supabase Auth and REST; this key is the local service key):
export SUPABASE_URL="http://127.0.0.1:$GW_PORT" SUPABASE_SERVICE_KEY="\$(cat "$STACK/key.txt")" VITE_SUPABASE_ANON_KEY="\$(cat "$STACK/key.txt")"
ENV

if [ "${LT_SKIP_SERVICES:-0}" = 1 ]; then echo "services skipped (LT_SKIP_SERVICES=1)"; exit 0; fi

echo "5/6 PostgREST on 127.0.0.1:$PGRST_PORT"
# exec: the saved pid is PostgREST itself, and its output goes to its own log (not to this script's stdout, which would keep a calling pipe open).
# The ABSOLUTE config path matters: runner.ts finds PostgREST (and Postgres, by its data dir) by "<stack>/postgrest.conf" in the process list.
( cd "$STACK" && exec nohup postgrest "$STACK/postgrest.conf" > "$STACK/postgrest.log" 2>&1 < /dev/null ) &
echo $! > "$STACK/postgrest.pid"
for _ in $(seq 1 40); do curl -s -o /dev/null -m 2 "http://127.0.0.1:$PGRST_PORT/" && break; sleep 0.5; done
curl -s -o /dev/null -m 5 -w '' -H "Authorization: Bearer $(cat "$STACK/key.txt")" "http://127.0.0.1:$PGRST_PORT/room_live_sessions?limit=1" || die "PostgREST did not answer"

echo "6/6 gateway on 127.0.0.1:$GW_PORT"
( cd "$SERVER_DIR" && exec nohup node --import tsx scripts/loadtest/gateway.ts "$GW_PORT" "http://127.0.0.1:$PGRST_PORT" "postgresql://postgres@127.0.0.1:$PG_PORT/$DB" > "$STACK/gateway.log" 2>&1 < /dev/null ) &
echo $! > "$STACK/gateway.pid"
for _ in $(seq 1 40); do grep -q "gateway listening" "$STACK/gateway.log" 2>/dev/null && break; sleep 0.5; done
CODE="$(curl -s -o /dev/null -m 5 -w '%{http_code}' -H "Authorization: Bearer $(cat "$STACK/key.txt")" "http://127.0.0.1:$GW_PORT/room_live_sessions?limit=1")"
[ "$CODE" = 200 ] || die "gateway answered $CODE with the service key"

cat <<DONE

Stack is up (everything is on 127.0.0.1; folder: $STACK).
From $SERVER_DIR :
  . $STACK/env.sh
  node --import tsx scripts/loadtest/runner.ts --players 200 --seconds 300 --restart sigterm --out $STACK/runs/p200      # S1 off
  LIVE_SESSION_LOG_ENTRIES=true node --import tsx scripts/loadtest/runner.ts --players 200 --seconds 300 --restart sigterm --out $STACK/runs/p200-s1
  node --import tsx scripts/rankedRestartChaos.ts                                                                         # restart recovery
Stop and remove:  $HERE/stop-local-stack.sh $STACK --delete
DONE
