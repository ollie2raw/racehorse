#!/bin/bash
# handbackCheck.sh: reads a sub-agent hand-back report on stdin and checks that the required
# headers are present and non-empty. Bash 3.2 and BSD awk compatible. DEMONSTRATION ONLY:
# this script is NOT registered as a hook anywhere (see docs/ops/handback-check-demo.md).
#
# Usage:   handbackCheck.sh --kind author|reviewer|auditor < report.txt
# Exit:    0  report complete (or kill switch set)
#          2  report incomplete; ONE line on stderr names the missing or invalid headers
#          1  usage error (unknown or missing --kind); deliberately non-blocking
# Kill switch: RH_HOOKS_OFF=1 in the ENVIRONMENT exits 0 at once. The text of the report is
# never consulted for it, so a report that quotes the name cannot disable the check.
#
# Header rule: a header is a line that starts with the name (case-insensitive, after optional
# markdown decoration such as "**", "-", "#" or a table bar) followed by ":" or "|". A value may
# sit on the same line or on the lines that follow, until the next header-like line or a blank
# line. A name quoted in the middle of a sentence is not a header.
#
# BLOCKED form: when the FIRST line starts with the word BLOCKED, the report only needs that
# line plus "WHAT BLOCKED" (or "WHAT WAS BLOCKED") and "COMPLETED" headers, so a lane that has
# to report a denial, a disk guard or a missing input is never trapped by the full list.

[ "${RH_HOOKS_OFF:-}" = "1" ] && exit 0

kind=""
while [ $# -gt 0 ]; do
  case "$1" in
    --kind) kind="${2:-}"; if [ $# -ge 2 ]; then shift 2; else shift; fi ;;
    --kind=*) kind="${1#--kind=}"; shift ;;
    *) shift ;;
  esac
done

# Spec grammar: NAME[/ALIAS...][=validator] separated by ";". validators: sha (a 40 hex token), tier (A|B|C)
case "$kind" in
  author)   spec="PR;HEAD=sha;TIER=tier;SCOPE;FAILING-TEST-FIRST;CHECKS;BUNDLE;NOT VERIFIED;WORKTREE;OWNER" ;;
  reviewer) spec="VERDICT;BLOCKERS;MAJORS;NITS;NOT VERIFIED;HEAD/REVIEWED HEAD/REVIEWED SHA=sha" ;;
  auditor)  spec="SECTION;TABLE;OWNER ITEMS;NOT VERIFIED;SHAs=sha;CI" ;;
  *) echo "handbackCheck: usage: --kind author|reviewer|auditor" >&2; exit 1 ;;
esac

report="$(cat | tr -d '\r')"

if [ -z "$(printf '%s' "$report" | tr -d ' \t\n')" ]; then
  echo "handbackCheck: empty report; send the required headers (or a BLOCKED report)" >&2
  exit 2
fi

first="$(printf '%s\n' "$report" | head -n 1 | tr 'A-Z' 'a-z' | sed 's/^[ *#_]*//')"
label="$kind"
case "$first" in
  blocked|blocked[!a-z0-9]*)
    spec="WHAT BLOCKED/WHAT WAS BLOCKED;COMPLETED"
    label="BLOCKED"
    ;;
esac

problems="$(printf '%s\n' "$report" | awk -v spec="$spec" '
function trim(s) { sub(/^[ \t]+/, "", s); sub(/[ \t]+$/, "", s); return s }
BEGIN {
  n = split(spec, items, ";")
  for (i = 1; i <= n; i++) {
    split(items[i], p, "=")
    vtype[i] = p[2]
    m = split(p[1], al, "/")
    nal[i] = m
    for (j = 1; j <= m; j++) names[i, j] = tolower(al[j])
    disp[i] = al[1]
  }
  cur = 0
}
{
  s = $0
  sub(/^[ \t*_#>|-]+/, "", s)
  if (trim(s) == "") { cur = 0; next }
  ls = tolower(s)
  hit = 0
  for (i = 1; i <= n && !hit; i++) {
    for (j = 1; j <= nal[i]; j++) {
      nm = names[i, j]; L = length(nm)
      if (substr(ls, 1, L) == nm) {
        r = substr(s, L + 1)
        sub(/^[ \t*_]*/, "", r)
        c = substr(r, 1, 1)
        if (c == ":" || c == "|") { hit = i; val = substr(r, 2); break }
      }
    }
  }
  if (hit) {
    cur = hit; found[hit] = 1
    v = val
    sub(/^[ \t*_]+/, "", v); v = trim(v); sub(/[ \t]*\|$/, "", v); v = trim(v)
    if (v != "") acc[hit] = acc[hit] " " v
    next
  }
  if (s ~ /^[A-Za-z][A-Za-z -]*[*_ ]*[:|]/) { cur = 0; next }
  if (cur) acc[cur] = acc[cur] " " trim(s)
}
END {
  miss = ""; inv = ""
  for (i = 1; i <= n; i++) {
    v = trim(acc[i])
    if (!found[i] || v == "") { miss = miss (miss == "" ? "" : ", ") disp[i]; continue }
    if (vtype[i] == "sha") {
      t = v; gsub(/[^0-9a-fA-F]/, " ", t)
      k = split(t, f, " "); ok = 0
      for (x = 1; x <= k; x++) if (length(f[x]) == 40) ok = 1
      if (!ok) inv = inv (inv == "" ? "" : ", ") disp[i] " (needs a full 40 hex char sha)"
    } else if (vtype[i] == "tier") {
      t = toupper(v)
      if (t !~ /^[ABC]([^A-Z0-9]|$)/) inv = inv (inv == "" ? "" : ", ") disp[i] " (needs A, B or C)"
    }
  }
  out = ""
  if (miss != "") out = "missing or empty: " miss
  if (inv != "") out = out (out == "" ? "" : "; ") "invalid: " inv
  print out
}')"

if [ -n "$problems" ]; then
  echo "handbackCheck: $label report rejected, $problems (a BLOCKED first line allows the short form)" >&2
  exit 2
fi
exit 0
