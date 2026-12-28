#!/usr/bin/env bash
# Runs exactly CI's "Playwright changed specs x10" gate locally:
#   npx playwright test $SPECS --repeat-each=10 --retries=0 --pass-with-no-tests   (ci.yml job e2e-repeat, working-directory client)
# plus --workers=1 (the gate's 4 CI workers are the thing that hides a shared-state flake; one worker is the stricter local reading) and CI=1,
# which GitHub Actions sets: it selects the CI project list, a fresh dev server (never another lane's :5173) and the CI timeouts.
#
#   scripts/e2eRepeat10.sh e2e/tight-screens-geometry.spec.ts [more specs ...]     (paths relative to client/, or repo-relative client/e2e/...)
#
# Takes heavy lock v2 (/tmp/rh-heavy.lock, owner file "<pid> <epoch> <lane>") in this one call and releases it on every exit path.
# Never removes or steals a lock it does not own. A perl alarm (macOS has no `timeout`) kills the run's own process group.
#   E2E_REPEAT_TIMEOUT_SEC  run budget, default 1800 (the CI job's 30 minutes); the wait for the lock is not counted
#   E2E_REPEAT_LANE         name written in the lock owner file, default "e2eRepeat10"
#   E2E_REPEAT_EXTRA        extra playwright flags, e.g. "--reporter=line" (do not use it to change repeat/retries/workers)
# Exit: playwright's code, 124 on timeout, 2 on bad usage or low disk.
set -u

if [ "$#" -eq 0 ]; then echo "usage: scripts/e2eRepeat10.sh <spec...>   (e.g. e2e/tight-screens-geometry.spec.ts)" >&2; exit 2; fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 2
LOCK=/tmp/rh-heavy.lock
LANE="${E2E_REPEAT_LANE:-e2eRepeat10}"
BUDGET="${E2E_REPEAT_TIMEOUT_SEC:-1800}"

FREE_GIB="$(df -g /System/Volumes/Data 2>/dev/null | awk 'NR==2 {print $4}')"
if [ -n "${FREE_GIB:-}" ] && [ "$FREE_GIB" -lt 6 ] 2>/dev/null; then
  echo "e2eRepeat10: only ${FREE_GIB} GiB free on /System/Volumes/Data (floor 5.5 GiB for heavy commands); stopping." >&2
  exit 2
fi

SPECS=()
for s in "$@"; do SPECS+=("${s#client/}"); done

echo "e2eRepeat10: waiting for heavy lock..." >&2
until mkdir "$LOCK" 2>/dev/null; do sleep 10; done
echo "$$ $(date +%s) $LANE" > "$LOCK/owner"
release() { rm -f "$LOCK/owner"; rmdir "$LOCK" 2>/dev/null; }
trap release EXIT
trap 'exit 130' INT TERM

echo "e2eRepeat10: running ${SPECS[*]} x10, retries 0, workers 1, CI=1, budget ${BUDGET}s" >&2
export CI=1
cd "$ROOT/client" || exit 2
# shellcheck disable=SC2086
perl -e '
  setpgrp(0, 0);
  my $budget = shift @ARGV;
  $SIG{ALRM} = sub { local $SIG{TERM} = "IGNORE"; print STDERR "e2eRepeat10: timed out, stopping the run\n"; kill "TERM", -$$; exit 124; };
  alarm $budget;
  my $pid = fork();
  if (!$pid) { exec @ARGV or exit 127; }
  waitpid($pid, 0);
  exit($? >> 8);
' "$BUDGET" npx playwright test "${SPECS[@]}" --repeat-each=10 --retries=0 --workers=1 --pass-with-no-tests --reporter=list ${E2E_REPEAT_EXTRA:-}
RC=$?
exit "$RC"
