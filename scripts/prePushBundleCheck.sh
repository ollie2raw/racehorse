#!/usr/bin/env bash
# Runs the CI-equivalent client build and the bundle ratchet before the FIRST push, so a needed BASELINE commit is part of that push
# instead of a second CI round trip.
#
#   scripts/prePushBundleCheck.sh
#
# Build = ci.yml "Client build" (game-core first, VITE_APP_VERSION = HEAD, the inert VITE_LEGAL_* values), then
# `node client/scripts/checkBundleRatchet.mjs` (the CI step "Bundle ratchet"). On growth it prints the measured per-chunk numbers and
#   BASELINE needed: +N B (max 1500)
# where N is the growth of total JS over the committed baseline; fix nothing by hand: run `node client/scripts/checkBundleRatchet.mjs --update`
# in ONE commit labelled `BASELINE:` (CLAUDE.md: never more than 1.5 kB per PR; above that, shrink the change).
# Takes heavy lock v2 in this call and releases it on every exit path. Never steals a lock.
#   PREPUSH_SKIP_BUILD=1   measure an existing client/dist instead of building (only when you just built it with the same HEAD)
#   PREPUSH_TIMEOUT_SEC    build budget, default 900
# Exit: 0 ratchet OK, 1 ratchet failed (BASELINE needed or other growth), 2 usage/low disk/build failure, 124 build timeout.
set -u

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 2
LOCK=/tmp/rh-heavy.lock
BUDGET="${PREPUSH_TIMEOUT_SEC:-900}"

FREE_GIB="$(df -g /System/Volumes/Data 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -n "${FREE_GIB:-}" ] && [ "$FREE_GIB" -lt 6 ] 2>/dev/null; then
  echo "prePushBundleCheck: only ${FREE_GIB} GiB free on /System/Volumes/Data (floor 5.5 GiB for heavy commands); stopping." >&2
  exit 2
fi

echo "prePushBundleCheck: waiting for heavy lock..." >&2
until mkdir "$LOCK" 2>/dev/null; do sleep 10; done
echo "$$ $(date +%s) ${PREPUSH_LANE:-prePushBundleCheck}" > "$LOCK/owner"
release() { rm -f "$LOCK/owner"; rmdir "$LOCK" 2>/dev/null; }
trap release EXIT
trap 'exit 130' INT TERM

# perl alarm wrapper (macOS has no `timeout`); kills only the process group it started.
with_timeout() {
  perl -e '
    setpgrp(0, 0);
    my $budget = shift @ARGV;
    $SIG{ALRM} = sub { local $SIG{TERM} = "IGNORE"; print STDERR "prePushBundleCheck: build timed out\n"; kill "TERM", -$$; exit 124; };
    alarm $budget;
    my $pid = fork();
    if (!$pid) { exec @ARGV or exit 127; }
    waitpid($pid, 0);
    exit($? >> 8);
  ' "$BUDGET" "$@"
}

if [ "${PREPUSH_SKIP_BUILD:-0}" != "1" ]; then
  HEAD_SHA="$(git -C "$ROOT" rev-parse HEAD)" || exit 2
  echo "prePushBundleCheck: CI-equivalent build at $HEAD_SHA" >&2
  with_timeout env \
    VITE_APP_VERSION="$HEAD_SHA" \
    VITE_LEGAL_LEGAL_ENTITY_NAME="CI Validation Only" \
    VITE_LEGAL_SUPPORT_EMAIL="support@ci-validation.invalid" \
    VITE_LEGAL_MINIMUM_AGE=13 \
    VITE_LEGAL_POLICY_EFFECTIVE_DATE=2026-01-01 \
    VITE_LEGAL_POSTHOG_LOCATION=discarded \
    bash -c 'npm run build -w @racehorse/game-core --prefix "$0" && npm run build --prefix "$0/client"' "$ROOT"
  RC=$?
  if [ "$RC" -ne 0 ]; then echo "prePushBundleCheck: build failed (exit $RC)" >&2; exit "$([ "$RC" -eq 124 ] && echo 124 || echo 2)"; fi
fi

node "$ROOT/client/scripts/checkBundleRatchet.mjs"
RATCHET=$?

# Measured numbers against the committed baseline, per chunk, always printed (also when the ratchet passes: the slack is information).
node --input-type=module - "$ROOT" "$RATCHET" <<'NODE'
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
const [root, ratchetExit] = process.argv.slice(2);
const { summarise, findGrowth } = await import(pathToFileURL(join(root, 'client/scripts/checkBundleRatchet.mjs')).href);
const assets = join(root, 'client/dist/assets');
const current = summarise(readdirSync(assets).filter((f) => f.endsWith('.js')).map((file) => ({ file, size: statSync(join(assets, file)).size })));
const baseline = JSON.parse(readFileSync(join(root, 'client/bundle-ratchet-baseline.json'), 'utf8'));
const signed = (n) => `${n >= 0 ? '+' : ''}${n}`;
console.log('\nprePushBundleCheck: measured (bytes)   baseline -> now (delta)');
console.log(`  total JS: ${baseline.total} -> ${current.total} (${signed(current.total - baseline.total)})`);
for (const [stem, size] of Object.entries(current.chunks).sort(([a], [b]) => a.localeCompare(b))) {
  const was = baseline.chunks[stem];
  if (was === undefined) console.log(`  ${stem}: NEW chunk ${size}`);
  else if (size !== was) console.log(`  ${stem}: ${was} -> ${size} (${signed(size - was)})`);
}
const grew = findGrowth(current, baseline).length > 0;
if (ratchetExit !== '0') {
  const n = Math.max(0, current.total - baseline.total);
  console.log(`\nBASELINE needed: +${n} B (max 1500)${n > 1500 ? '  OVER THE CAP: shrink the change, do not raise the baseline by more than 1500' : ''}`);
  if (!grew) console.log('(the ratchet failed on something other than JS growth: see its messages above; a BASELINE commit may not be the fix)');
  console.log('Fix: node client/scripts/checkBundleRatchet.mjs --update, one commit labelled "BASELINE:", numbers before and after in the PR body.');
} else {
  console.log('\nBASELINE not needed.');
}
NODE
exit "$RATCHET"
