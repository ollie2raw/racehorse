#!/usr/bin/env bash
# Stops what setup-local-stack.sh started (gateway, PostgREST, Postgres). With --delete, also removes the stack folder (database, logs, secret, key).
set -uo pipefail
STACK="${1:?usage: stop-local-stack.sh <stack-dir> [--delete]}"
PG_BIN="${PG_BIN:-/opt/homebrew/opt/postgresql@16/bin}"
[ -d "$STACK" ] || { echo "no such folder: $STACK" >&2; exit 1; }
STACK="$(cd "$STACK" && pwd)"
for f in gateway postgrest; do
  if [ -f "$STACK/$f.pid" ]; then kill "$(cat "$STACK/$f.pid")" 2>/dev/null || true; rm -f "$STACK/$f.pid"; fi
done
[ -d "$STACK/pgdata" ] && "$PG_BIN/pg_ctl" -D "$STACK/pgdata" -m fast stop >/dev/null 2>&1 || true
if [ "${2:-}" = "--delete" ]; then
  case "$STACK" in /|"$HOME"|"") echo "refusing to delete $STACK" >&2; exit 1;; esac
  [ -f "$STACK/postgrest.conf" ] || { echo "refusing to delete a folder that is not a stack: $STACK" >&2; exit 1; }
  rm -rf "$STACK" && echo "removed $STACK"
else
  echo "stopped (folder kept: $STACK)"
fi
