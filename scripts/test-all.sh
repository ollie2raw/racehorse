#!/usr/bin/env bash
# One command that runs every unit-test suite from a fresh clone: `bash scripts/test-all.sh` (or `npm run test:all` at the repo root).
#
# What it does, in the order CI does it: install, build the two workspace packages the other suites import (game-core, then review-engine:
# a fresh clone fails the server and client suites without that build), then run game-core, review-engine, match-protocol, server (four shards)
# and client (vitest). It keeps going after a failing suite so one run shows every failure, prints a totals table at the end, and exits 1 if any suite failed.
# Needs Node from .nvmrc. Runtime on a laptop: about 25 to 40 minutes (review-engine alone is about 10). Disk: about 1.5 GiB for node_modules.
# Skip the install with SKIP_INSTALL=1 when node_modules is already current. Run one suite only: ONLY=server (game-core|review-engine|match-protocol|server|client).
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 1
cd "$ROOT" || exit 1
LOGDIR="${TMPDIR:-/tmp}/racehorse-test-all.$$"; mkdir -p "$LOGDIR"
step() { printf '\n== %s\n' "$*"; }
if [ "${SKIP_INSTALL:-0}" != "1" ]; then step "npm ci"; npm ci --no-audit --no-fund || { echo "npm ci failed"; exit 1; }; fi
step "build game-core"; npm run build -w @racehorse/game-core || { echo "game-core build failed"; exit 1; }
step "build review-engine"; npm run build -w @racehorse/review-engine || { echo "review-engine build failed"; exit 1; }
declare -a NAMES=() CODES=() SUMMARY=()
run() { # name dir command...
  local name="$1" dir="$2"; shift 2
  if [ -n "${ONLY:-}" ] && [ "$ONLY" != "$name" ]; then return 0; fi
  step "test $name"
  ( cd "$ROOT/$dir" && "$@" ) 2>&1 | tee "$LOGDIR/$name.log" | grep -aE "Test Files|Tests  |FAIL " | tail -40
  local code="${PIPESTATUS[0]}"
  NAMES+=("$name"); CODES+=("$code")
  SUMMARY+=("$(grep -aE 'Test Files|Tests  ' "$LOGDIR/$name.log" | sed 's/\x1b\[[0-9;]*m//g' | tr -s ' ' | paste -sd'|' -)")
}
run game-core packages/game-core npx vitest run
run review-engine packages/review-engine npx vitest run
run match-protocol packages/match-protocol npx vitest run
run server server npm run test
run client client npx vitest run
printf '\n== TOTALS (logs in %s)\n' "$LOGDIR"
FAILED=0
for i in "${!NAMES[@]}"; do
  status=PASS; [ "${CODES[$i]}" != "0" ] && { status=FAIL; FAILED=1; }
  printf '%-16s %s  %s\n' "${NAMES[$i]}" "$status" "${SUMMARY[$i]}"
done
exit "$FAILED"
