# Hand-back completeness check: synthetic demonstration

Status: DEMONSTRATION ONLY. NOT INSTALLED, owner approval required after results review.
Nothing under `~/.claude` was edited, no `settings.json` was changed, and no hook is registered anywhere.
The script and its tests live in the repo only.

Files:
- `scripts/handbackCheck.sh`: reads a hand-back report on stdin, `--kind author|reviewer|auditor`.
- `scripts/handbackCheck.test.sh`: 60 synthetic cases, prints the table below, exits 0 only if every case matches.

Motivation (owner audit): 7 of 33 author hand-backs had no diff scope, 3 of 33 had no not-verified list, and only 5 of
12 auditor hand-backs carried a sha.

## Rules the script implements

- Exit 0 when every required header is present and non-empty; exit 2 with ONE stderr line naming the missing or
  invalid headers; exit 1 (non-blocking) for a usage error such as a missing or unknown `--kind`.
- Required headers. Author: PR, HEAD (40 hex chars), TIER (A, B or C), SCOPE, FAILING-TEST-FIRST, CHECKS, BUNDLE,
  NOT VERIFIED, WORKTREE, OWNER. Reviewer: VERDICT, BLOCKERS, MAJORS, NITS, NOT VERIFIED, HEAD (the reviewed sha, 40
  hex). Auditor: SECTION, TABLE, OWNER ITEMS, NOT VERIFIED, SHAs (at least one 40 hex sha), CI.
- A header is a line that starts with the name, case-insensitive, after optional decoration (`**`, `-`, `#`, a table
  bar), followed by `:` or `|`. The value may be on the same line or on the following lines, up to the next
  header-like line or a blank line. A name inside a sentence is not a header.
- BLOCKED form: if the FIRST line starts with the word BLOCKED, only that line, a `WHAT BLOCKED` (or `WHAT WAS
  BLOCKED`) header and a `COMPLETED` header are required.
- Kill switch: `RH_HOOKS_OFF=1` in the environment exits 0. The report text is never consulted for it.

## Results (full output of `bash scripts/handbackCheck.test.sh`, run under macOS system bash 3.2.57)

Test-first evidence: with `scripts/handbackCheck.sh` absent, the same suite reported `TOTAL: 60 cases, 60 mismatches`
(every case exit 127). With the script present, `TOTAL: 60 cases, 0 mismatches`. "naming X" means the stderr line must
contain X. Cases 55 to 60 are invented reports that mimic the audit's measured omissions (no scope, no not-verified
list, no sha); none is copied from a real report.

| # | case | kind | expected | actual | result |
|---|------|------|----------|--------|--------|
| 1 | complete author report | author | exit 0 | exit 0 | PASS |
| 2 | complete reviewer report | reviewer | exit 0 | exit 0 | PASS |
| 3 | complete auditor report | auditor | exit 0 | exit 0 | PASS |
| 4 | author missing PR | author | exit 2 naming PR | exit 2 | PASS |
| 5 | author missing HEAD | author | exit 2 naming HEAD | exit 2 | PASS |
| 6 | author missing TIER | author | exit 2 naming TIER | exit 2 | PASS |
| 7 | author missing SCOPE | author | exit 2 naming SCOPE | exit 2 | PASS |
| 8 | author missing FAILING-TEST-FIRST | author | exit 2 naming FAILING-TEST-FIRST | exit 2 | PASS |
| 9 | author missing CHECKS | author | exit 2 naming CHECKS | exit 2 | PASS |
| 10 | author missing BUNDLE | author | exit 2 naming BUNDLE | exit 2 | PASS |
| 11 | author missing NOT VERIFIED | author | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 12 | author missing WORKTREE | author | exit 2 naming WORKTREE | exit 2 | PASS |
| 13 | author missing OWNER | author | exit 2 naming OWNER | exit 2 | PASS |
| 14 | reviewer missing VERDICT | reviewer | exit 2 naming VERDICT | exit 2 | PASS |
| 15 | reviewer missing BLOCKERS | reviewer | exit 2 naming BLOCKERS | exit 2 | PASS |
| 16 | reviewer missing MAJORS | reviewer | exit 2 naming MAJORS | exit 2 | PASS |
| 17 | reviewer missing NITS | reviewer | exit 2 naming NITS | exit 2 | PASS |
| 18 | reviewer missing NOT VERIFIED | reviewer | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 19 | reviewer missing HEAD | reviewer | exit 2 naming HEAD | exit 2 | PASS |
| 20 | auditor missing SECTION | auditor | exit 2 naming SECTION | exit 2 | PASS |
| 21 | auditor missing TABLE | auditor | exit 2 naming TABLE | exit 2 | PASS |
| 22 | auditor missing OWNER ITEMS | auditor | exit 2 naming OWNER ITEMS | exit 2 | PASS |
| 23 | auditor missing NOT VERIFIED | auditor | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 24 | auditor missing SHAs | auditor | exit 2 naming SHAs | exit 2 | PASS |
| 25 | auditor missing CI | auditor | exit 2 naming CI | exit 2 | PASS |
| 26 | empty PR value | author | exit 2 naming PR | exit 2 | PASS |
| 27 | 7-char sha in HEAD | author | exit 2 naming HEAD | exit 2 | PASS |
| 28 | 41-char sha in HEAD | author | exit 2 naming HEAD | exit 2 | PASS |
| 29 | TIER D | author | exit 2 naming TIER | exit 2 | PASS |
| 30 | TIER word not letter | author | exit 2 naming TIER | exit 2 | PASS |
| 31 | reviewer 7-char head | reviewer | exit 2 naming HEAD | exit 2 | PASS |
| 32 | auditor sha 7-char only | auditor | exit 2 naming SHAs | exit 2 | PASS |
| 33 | BLOCKED complete (denial) | author | exit 0 | exit 0 | PASS |
| 34 | BLOCKED complete, no colon on line 1 | reviewer | exit 0 | exit 0 | PASS |
| 35 | BLOCKED with nothing else | author | exit 2 naming WHAT BLOCKED | exit 2 | PASS |
| 36 | BLOCKED missing COMPLETED | auditor | exit 2 naming COMPLETED | exit 2 | PASS |
| 37 | BLOCKED not on first line is not accepted | author | exit 2 naming missing or empty | exit 2 | PASS |
| 38 | header names quoted in prose only | author | exit 2 naming PR | exit 2 | PASS |
| 39 | extra unknown headers pass | author | exit 0 | exit 0 | PASS |
| 40 | lowercase headers pass | author | exit 0 | exit 0 | PASS |
| 41 | table form with bars passes | author | exit 0 | exit 0 | PASS |
| 42 | bold markdown headers pass | author | exit 0 | exit 0 | PASS |
| 43 | multi-line value passes | author | exit 0 | exit 0 | PASS |
| 44 | header with empty value then next header fails | author | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 45 | CRLF line endings pass | author | exit 0 | exit 0 | PASS |
| 46 | CRLF with missing header fails | author | exit 2 naming OWNER | exit 2 | PASS |
| 47 | very long report passes | author | exit 0 | exit 0 | PASS |
| 48 | very long report missing header fails | author | exit 2 naming BUNDLE | exit 2 | PASS |
| 49 | text 'RH_HOOKS_OFF' in report does not disable | author | exit 2 naming OWNER | exit 2 | PASS |
| 50 | empty stdin | author | exit 2 naming empty | exit 2 | PASS |
| 51 | whitespace-only stdin | author | exit 2 naming empty | exit 2 | PASS |
| 52 | kill switch RH_HOOKS_OFF=1 with empty stdin | author | exit 0 | exit 0 | PASS |
| 53 | unknown --kind is a usage error (non-blocking exit 1) | bogus | exit 1 | exit 1 | PASS |
| 54 | missing --kind is a usage error (non-blocking exit 1) | none | exit 1 | exit 1 | PASS |
| 55 | AUDIT-1 author: scope only inside summary prose | author | exit 2 naming SCOPE | exit 2 | PASS |
| 56 | AUDIT-2 author: SCOPE header present but empty | author | exit 2 naming SCOPE | exit 2 | PASS |
| 57 | AUDIT-3 author: caveats under a different name | author | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 58 | AUDIT-4 author: NOT VERIFIED empty | author | exit 2 naming NOT VERIFIED | exit 2 | PASS |
| 59 | AUDIT-5 auditor: SHAs present but short only | auditor | exit 2 naming SHAs | exit 2 | PASS |
| 60 | AUDIT-6 auditor: SHAs only mentioned in prose | auditor | exit 2 naming SHAs | exit 2 | PASS |

`TOTAL: 60 cases, 0 mismatches`

## How the hook WOULD be wired (NOT INSTALLED, owner approval required after results review)

Document only. Nothing below has been applied, and the hook payload field names are not verified against the current
hooks reference: confirm them before any install.

A SubagentStop hook receives a JSON payload on stdin, not the plain report. A thin wrapper would extract the sub-agent's
final message, pick the kind, and call the check:

```bash
#!/bin/bash
# ~/.claude/hooks/rh-handback-check.sh   (NOT INSTALLED)
payload="$(cat)"
# Loop guard: if the harness says we already blocked once, let the agent stop.
[ "$(printf '%s' "$payload" | jq -r '.stop_hook_active // false')" = "true" ] && exit 0
msg="$(printf '%s' "$payload" | jq -r '.last_assistant_message // empty')"   # field name to verify
kind="$(printf '%s' "$msg" | scripts/handbackCheck.kind.sh)"                  # hypothetical: choose by agent type
[ -z "$kind" ] && exit 0                                                       # unknown agent type: never block
printf '%s' "$msg" | /Users/olivermorid/racehorse-dominoes/scripts/handbackCheck.sh --kind "$kind"
```

Registration (in the owner's user settings, NOT written by this lane):

```json
{ "hooks": { "SubagentStop": [ { "hooks": [ { "type": "command",
  "command": "/Users/olivermorid/.claude/hooks/rh-handback-check.sh" } ] } ] } }
```

Exit 2 from a stop-type hook returns the stderr line to the agent and keeps it running so it can fix the report.

## False positives and false negatives

False positives (a good report rejected):
- A header written under another name (for example "Caveats" instead of NOT VERIFIED). Intended: the format is the
  contract, and case 57 shows this is exactly the audit's omission. Aliases can be added to the spec string if the owner
  wants them.
- A value that continues on a line which itself looks like a header ("Note this: ..."): the continuation ends the value,
  so a header whose only content is such a line is read as empty. Rare; the reporter can put text on the header line.
- HEAD or SHAs written as a 40 char value inside a code span with other hex-looking text is fine (any 40 hex token
  passes), but a sha split across lines or wrapped in a URL path longer than 40 hex chars is rejected.
- Reviewer reports that name the reviewed sha under a name other than HEAD, REVIEWED HEAD or REVIEWED SHA are rejected.

False negatives (a bad report accepted):
- The check is shape only. `SCOPE: x`, `NOT VERIFIED: none` or a 40 hex string that is not the real head all pass.
  It does not check that the sha exists, that the PR number is real, or that the claims are true.
- Any one 40 hex token satisfies HEAD and SHAs; a wrong but well-formed sha passes.
- Prose that happens to begin a line with a header name and a colon counts as that header.
- A report starting with BLOCKED passes with minimal content even when the work was in fact finished. This is the price of
  never trapping a lane (see risks).

## Risks and how the BLOCKED form addresses them

1. Trapping a lane. A strict check on a lane that cannot produce the full list (a hook denial, a disk guard, a missing
   input) would force it to invent content. The BLOCKED form (first line starts with BLOCKED, plus WHAT BLOCKED and
   COMPLETED) is accepted as complete, tested in cases 33 and 34. `RH_HOOKS_OFF=1` is the owner's emergency override.
2. Loops. Exit 2 from a stop hook keeps the agent running, and a persistent mismatch would repeat. The wiring above exits 0
   when `stop_hook_active` is true, so a lane is blocked at most once per stop, and the usage error path exits 1
   (non-blocking). Both are unverified until installed.
3. A strict hook blocking an error report. An agent that crashed or was denied is the case most likely to produce a short
   message. The BLOCKED form is the sanctioned shape for it; the one-line rejection message names the short form so the
   agent learns it from the first rejection. An unknown agent type, or an empty report, should not be assumed to be
   safe: empty stdin is rejected by design (case 50), so the wrapper must skip kinds it cannot classify.
4. Kill switch spoofing. A report that contains the text `RH_HOOKS_OFF` cannot disable the check; only the environment
   can (case 49).
5. Public-repo hygiene. The script holds no secrets and no exploit detail; synthetic reports use invented values only.

## Not verified

- Behaviour as a real SubagentStop hook, including payload field names, how the agent type maps to `--kind`, and loop
  handling.
- Behaviour under GNU awk or other bash versions (tested under macOS system bash 3.2.57 and its awk only). shellcheck is
  not installed on this machine, so the script was not linted.
- Real hand-back text: the six audit-shaped cases are invented reconstructions of the omission types, not replays.
