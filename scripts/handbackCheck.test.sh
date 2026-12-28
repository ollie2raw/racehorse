#!/bin/bash
# Synthetic-case tests for scripts/handbackCheck.sh (bash 3.2 compatible).
# Usage: bash scripts/handbackCheck.test.sh   (prints a markdown results table; exit 0 only if every case matches)
# Every report below is invented. None is copied from a real hand-back.
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)" || exit 1
CHECK="$SCRIPT_DIR/handbackCheck.sh"
SHA40=0123456789abcdef0123456789abcdef01234567
SHA40B=fedcba9876543210fedcba9876543210fedcba98
OMIT=""
emit() { [ "$OMIT" = "$1" ] || printf '%s\n' "$2"; }

author() {
  emit PR "PR: 4242"
  emit HEAD "HEAD: $SHA40"
  emit TIER "TIER: A (tooling)"
  emit SCOPE "SCOPE: 2 files, +120 -0"
  emit FAILING-TEST-FIRST "FAILING-TEST-FIRST: suite failed before the script existed"
  emit CHECKS "CHECKS: shellcheck clean, suite green"
  emit BUNDLE "BUNDLE: no client change, +0 B"
  emit "NOT VERIFIED" "NOT VERIFIED: live hook wiring"
  emit WORKTREE "WORKTREE: clean, pushed"
  emit OWNER "OWNER: approve the demo results"
}
reviewer() {
  emit VERDICT "VERDICT: approve with nits"
  emit BLOCKERS "BLOCKERS: none"
  emit MAJORS "MAJORS: none"
  emit NITS "NITS: one naming nit"
  emit "NOT VERIFIED" "NOT VERIFIED: runtime behaviour"
  emit HEAD "HEAD: $SHA40"
}
auditor() {
  emit SECTION "SECTION: 3 docs drift"
  emit TABLE "TABLE: 12 rows, 2 stale"
  emit "OWNER ITEMS" "OWNER ITEMS: pick one wording"
  emit "NOT VERIFIED" "NOT VERIFIED: production state"
  emit SHAs "SHAs: $SHA40 $SHA40B"
  emit CI "CI: green on both heads"
}
# BSD sed has no \r or \n in replacements, so these two transforms use awk.
crlf() { awk '{ printf "%s\r\n", $0 }'; }
multiline_scope() {
  awk '/^SCOPE:/ { print "SCOPE:"; print "- scripts/a.sh +100"; print "- docs/b.md +20"; next } { print }'
}

TOTAL=0; BAD=0
echo "| # | case | kind | expected | actual | result |"
echo "|---|------|------|----------|--------|--------|"
# run_case NAME KIND EXPECTED_EXIT NEEDLE_OR_EMPTY  (report on stdin)
run_case() {
  local name="$1" kind="$2" want="$3" needle="$4" out got res
  TOTAL=$((TOTAL+1))
  out="$(bash "$CHECK" --kind "$kind" 2>&1)"; got=$?
  res=PASS
  [ "$got" = "$want" ] || res=FAIL
  if [ -n "$needle" ]; then case "$out" in *"$needle"*) ;; *) res=FAIL ;; esac; fi
  [ "$res" = PASS ] || BAD=$((BAD+1))
  echo "| $TOTAL | $name | $kind | exit $want${needle:+ naming $needle} | exit $got | $res |"
}

# complete reports
run_case "complete author report" author 0 "" < <(author)
run_case "complete reviewer report" reviewer 0 "" < <(reviewer)
run_case "complete auditor report" auditor 0 "" < <(auditor)

# each single missing header
for h in PR HEAD TIER SCOPE FAILING-TEST-FIRST CHECKS BUNDLE "NOT VERIFIED" WORKTREE OWNER; do
  run_case "author missing $h" author 2 "$h" < <(OMIT="$h"; author)
done
for h in VERDICT BLOCKERS MAJORS NITS "NOT VERIFIED" HEAD; do
  run_case "reviewer missing $h" reviewer 2 "$h" < <(OMIT="$h"; reviewer)
done
for h in SECTION TABLE "OWNER ITEMS" "NOT VERIFIED" SHAs CI; do
  run_case "auditor missing $h" auditor 2 "$h" < <(OMIT="$h"; auditor)
done

# empty and invalid values
run_case "empty PR value" author 2 "PR" < <(author | sed 's/^PR: 4242$/PR:   /')
run_case "7-char sha in HEAD" author 2 "HEAD" < <(author | sed "s/^HEAD: .*/HEAD: 0123456/")
run_case "41-char sha in HEAD" author 2 "HEAD" < <(author | sed "s/^HEAD: .*/HEAD: ${SHA40}a/")
run_case "TIER D" author 2 "TIER" < <(author | sed 's/^TIER: .*/TIER: D/')
run_case "TIER word not letter" author 2 "TIER" < <(author | sed 's/^TIER: .*/TIER: Another/')
run_case "reviewer 7-char head" reviewer 2 "HEAD" < <(reviewer | sed "s/^HEAD: .*/HEAD: abcdef0/")
run_case "auditor sha 7-char only" auditor 2 "SHAs" < <(auditor | sed "s/^SHAs: .*/SHAs: abcdef0, 1234567/")

# BLOCKED form
run_case "BLOCKED complete (denial)" author 0 "" <<'R'
BLOCKED: a hook denied the push
WHAT BLOCKED: the push of the branch
COMPLETED: tests written and committed locally
R
run_case "BLOCKED complete, no colon on line 1" reviewer 0 "" <<'R'
BLOCKED - disk guard below the floor
What blocked: the vitest run
Completed: read-only review of the diff
R
run_case "BLOCKED with nothing else" author 2 "WHAT BLOCKED" <<'R'
BLOCKED: something went wrong
R
run_case "BLOCKED missing COMPLETED" auditor 2 "COMPLETED" <<'R'
BLOCKED: missing input file
WHAT BLOCKED: the audit table
R
run_case "BLOCKED not on first line is not accepted" author 2 "missing or empty" <<'R'
Summary of my day
BLOCKED: denial
WHAT BLOCKED: push
COMPLETED: tests
R

# prose, extras, formats
run_case "header names quoted in prose only" author 2 "PR" <<R
I will report the PR: number, the HEAD: sha, the TIER: and the SCOPE: of the diff
once I finish. Also FAILING-TEST-FIRST: CHECKS: BUNDLE: NOT VERIFIED: WORKTREE: OWNER:
appear in the instructions I was given, mid-sentence, so none of them is a header.
R
run_case "extra unknown headers pass" author 0 "" < <(author; printf 'EXTRA: hello\nRISKS: none\n')
run_case "lowercase headers pass" author 0 "" < <(author | tr 'A-Z' 'a-z')
run_case "table form with bars passes" author 0 "" < <(author | sed 's/^PR: \(.*\)$/PR | \1 |/')
run_case "bold markdown headers pass" author 0 "" < <(author | sed 's/^\([A-Z -]*\): /**\1**: /')
run_case "multi-line value passes" author 0 "" < <(author | multiline_scope)
run_case "header with empty value then next header fails" author 2 "NOT VERIFIED" < <(author | sed 's/^NOT VERIFIED: .*/NOT VERIFIED:/')
run_case "CRLF line endings pass" author 0 "" < <(author | crlf)
run_case "CRLF with missing header fails" author 2 "OWNER" < <(OMIT=OWNER; author | crlf)
run_case "very long report passes" author 0 "" < <(i=0; while [ $i -lt 5000 ]; do echo "filler line $i of a long investigation log"; i=$((i+1)); done; author)
run_case "very long report missing header fails" author 2 "BUNDLE" < <(i=0; while [ $i -lt 5000 ]; do echo "filler line $i"; i=$((i+1)); done; OMIT=BUNDLE; author)
run_case "text 'RH_HOOKS_OFF' in report does not disable" author 2 "OWNER" < <(OMIT=OWNER; author; echo "RH_HOOKS_OFF=1 is the kill switch"; echo "RH_HOOKS_OFF: 1")
run_case "empty stdin" author 2 "empty" < /dev/null
run_case "whitespace-only stdin" author 2 "empty" <<'R'


R

# kill switch and usage (environment based)
TOTAL=$((TOTAL+1))
got=0; RH_HOOKS_OFF=1 bash "$CHECK" --kind author </dev/null >/dev/null 2>&1 || got=$?
res=PASS; [ "$got" = 0 ] || { res=FAIL; BAD=$((BAD+1)); }
echo "| $TOTAL | kill switch RH_HOOKS_OFF=1 with empty stdin | author | exit 0 | exit $got | $res |"
TOTAL=$((TOTAL+1))
got=0; printf 'junk\n' | bash "$CHECK" --kind bogus >/dev/null 2>&1 || got=$?
res=PASS; [ "$got" = 1 ] || { res=FAIL; BAD=$((BAD+1)); }
echo "| $TOTAL | unknown --kind is a usage error (non-blocking exit 1) | bogus | exit 1 | exit $got | $res |"
TOTAL=$((TOTAL+1))
got=0; printf 'junk\n' | bash "$CHECK" >/dev/null 2>&1 || got=$?
res=PASS; [ "$got" = 1 ] || { res=FAIL; BAD=$((BAD+1)); }
echo "| $TOTAL | missing --kind is a usage error (non-blocking exit 1) | none | exit 1 | exit $got | $res |"

# Synthetic reconstructions of the omissions measured in the audit (7 of 33 author hand-backs
# without a diff scope, 3 of 33 without a not-verified list, 7 of 12 auditor hand-backs without
# a sha). Invented text, same shape of omission.
run_case "AUDIT-1 author: scope only inside summary prose" author 2 "SCOPE" <<R
PR: 101
HEAD: $SHA40
TIER: B
Summary: touched a stylesheet and one component, small diff.
FAILING-TEST-FIRST: spec failed on old code
CHECKS: lint, tsc, spec green
BUNDLE: +40 B
NOT VERIFIED: real phone
WORKTREE: clean, pushed
OWNER: none
R
run_case "AUDIT-2 author: SCOPE header present but empty" author 2 "SCOPE" <<R
PR: 102
HEAD: $SHA40
TIER: A
SCOPE:
FAILING-TEST-FIRST: n/a, docs
CHECKS: docs lint green
BUNDLE: none
NOT VERIFIED: rendering
WORKTREE: clean, pushed
OWNER: none
R
run_case "AUDIT-3 author: caveats under a different name" author 2 "NOT VERIFIED" <<R
PR: 103
HEAD: $SHA40
TIER: A
SCOPE: 1 file +9 -2
FAILING-TEST-FIRST: shown failing
CHECKS: green
BUNDLE: none
Caveats: did not run the browser suite
WORKTREE: clean, pushed
OWNER: none
R
run_case "AUDIT-4 author: NOT VERIFIED empty" author 2 "NOT VERIFIED" <<R
PR: 104
HEAD: $SHA40
TIER: C
SCOPE: 3 files +60 -10
FAILING-TEST-FIRST: shown failing
CHECKS: green
BUNDLE: +0
NOT VERIFIED:
WORKTREE: clean, pushed
OWNER: review the PR
R
run_case "AUDIT-5 auditor: SHAs present but short only" auditor 2 "SHAs" <<R
SECTION: 5 launch checklist
TABLE: 8 rows
OWNER ITEMS: two
NOT VERIFIED: store state
SHAs: checked at abc1234 and later
CI: green
R
run_case "AUDIT-6 auditor: SHAs only mentioned in prose" auditor 2 "SHAs" <<R
SECTION: 6 docs drift
TABLE: 4 rows
OWNER ITEMS: none
NOT VERIFIED: nothing external
I audited the tip of main as of this morning, see the commit list above.
CI: green
R

echo
echo "TOTAL: $TOTAL cases, $BAD mismatches"
[ "$BAD" = 0 ]
