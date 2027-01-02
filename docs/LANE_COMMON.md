# Lane rules (author lanes)

The rules every author lane (an agent working one outcome in one worktree and one PR) follows. This file lives in the repo so the
rules are versioned and reviewed like code. Reviewed 2026-12-28 against the 2026-12-25 lane rules plus the owner-approved
additions (visual evidence literals, heavy lock protocol v2, one disk floor).

**Precedence.** `CLAUDE.md` is the owner's file and wins on any conflict, then `AGENTS.md` and `client/CLAUDE.md`, then this file.
This file never loosens them. `docs/LEAD_STATE.md` is written by the coordinator only: lanes read it, never edit it.
Read `docs/LAUNCH_V1.md` before starting: it is the launch gate.

## 1. Tiers (defined here once; `CLAUDE.md` "Merge tiers" is the owner-authoritative copy)

Class every PR before opening it and write the tier in the PR body. The highest tier among the files wins. If this table and
`CLAUDE.md` ever differ, `CLAUDE.md` is right and this table is a bug to fix.

| Tier | Covers | Who merges |
|---|---|---|
| A | docs, tests, CI, tooling, baseline-only commits | the coordinator, once `CI Gate` is green (auto-merge allowed, see below) |
| B | client-only UI, CSS and copy | the coordinator, after an independent review, a full dispatch on the head and the definition of done (auto-merge only if not risky) |
| C | ratings, persistence, game rules and scoring, matchmaking, auth, migrations, the Daily Fritz verifier | the owner only. A lane opens the PR and stops. Never merge it |

Additions that apply on top of `CLAUDE.md`:
- Auto-merge is enabled (owner, 2026-12-28) for Tier A and NON-RISKY Tier B PRs only. Risky paths (`RISKY_PATH_PATTERNS` in
  `client/scripts/ciGate.mjs`) and all Tier C are hand-merged by the coordinator after a full dispatch on the exact head. **A lane NEVER
  arms auto-merge and NEVER merges: the coordinator only.** Nothing is armed after a new push without re-checking.
- A risky Tier B or Tier C PR (rules, persistence, migrations, anything under `packages/`, workflow files) needs a successful
  full-suite dispatch on its head commit before merge. The fast PR gate does not run everything. Say in the PR which run proved it.
- Owner screenshot OK: a Tier B PR with a visible design change stays DRAFT until the owner has seen the screenshots and said OK.
  Other PRs are opened ready, not draft.
- Launch triage (`CLAUDE.md`): P0 blocks v1, P1 only if under a day and in the IN scope, P2 is one roadmap line and is not started.
  Anything noticed outside the brief goes in the hand-back as one line ("P2 noticed: ..."), not into the diff.

## 2. Worktree and environment

- The main checkout is read-only for lanes: only `git -C <main> fetch origin main` and `worktree add`. Never edit, commit,
  check out, switch or reset there.
- Create the worktree: `git -C <main> worktree add <main>/.claude/worktrees/<NAME> -b <BRANCH> origin/main`. Branch prefixes
  `fix/ feat/ docs/ test/ ci/`; NAME is the slug and must not exist yet (`git worktree list`).
- Work only in that worktree with absolute paths, `git -C`, `npm --prefix` and `npx vitest run --root`. Never write
  `cd x && cmd` chains. If a `cd` is unavoidable, write `cd <abs> || exit 1` at the start of its own command.
- **node_modules.** Never run `npm install` or `npm ci` in a worktree. Worktrees live under `<main>/.claude/worktrees/`, and that
  directory holds a `node_modules` link to a shared install (`.claude/worktrees/_shared/node_modules`). Node resolves packages by
  walking up parent directories, so a worktree finds the shared packages through its parent with no per-worktree link. Check with
  `ls -la <main>/.claude/worktrees/node_modules`. If a package is missing, report it; do not install.
- **Node 24 via fnm.** `eval "$(fnm env)"; fnm use 24 || fnm install 24`, then `node -v`. This is the lane's job, not the owner's.
- **macOS has no `timeout`.** Use `perl -e 'alarm N; exec @ARGV' -- <command>`.
- Never `sleep N; cmd`. Run long commands with `run_in_background` in ONE call that acquires the lock, runs, and releases (section 3).
  You are told when it exits; do not poll its output.
- Never kill a process you did not start. Never delete another lane's worktree or files.
- Before finishing: remove `dist`, `test-results` and any symlinks you created, restore rewritten Playwright baselines
  (`git restore`, never commit them), leave the worktree clean and fully pushed.

## 3. Heavy work: lock protocol v2 and the disk floor

Heavy means every Playwright run, vite build or dev server, any vitest over about 10 files, `xcodebuild`, `npm ci`, `git clone`,
`build:ios`, `simctl create` and `cap sync`. Any vitest run uses `--maxWorkers=3` and only the files you touched; CI runs the
full suite (parallel forks once pushed the machine to load 98).

Acquire, record the owner, run and release ALL IN ONE Bash call (or one `run_in_background` call). `$$` is the shell of that
call and exits when it ends, so an owner file written in one call and read in a later one looks like a dead PID (false stale):

    until mkdir /tmp/rh-heavy.lock 2>/dev/null; do sleep 10; done; echo "$$ $(date +%s) <lane>" > /tmp/rh-heavy.lock/owner; <heavy command>; rc=$?; rm -f /tmp/rh-heavy.lock/owner; rmdir /tmp/rh-heavy.lock; exit $rc

- Owner file: one line, `<pid> <epoch-seconds> <lane-name>`.
- A lock is reported STALE when the owner pid is not alive, or there is no owner file, the lock is older than 30 minutes and no
  playwright, vite, vitest, xcodebuild or simctl process is running. The hooks report it; lanes never delete or steal a lock.
  Report a stale one to the coordinator, who alone removes it.
- **One disk floor: 5.5 GiB**, measured on `/System/Volumes/Data` (`df -g /System/Volumes/Data`). Below 6 GiB heavy commands warn;
  below 5.5 GiB they are blocked, and the lane STOPS and reports. Never free space by deleting another lane's files.
- If the one-minute load (`uptime`) is above 12, do read-only work first and defer heavy steps.

## 4. Workflow

1. Failing test first, shown failing on the old code, then the smallest fix. Docs-only PRs write "n/a (docs)".
2. A new or changed Playwright spec passes 10 times in a row (`--repeat-each=10 --retries=0 --workers=1`) under the heavy lock.
   Tests that fake time use far-future dates and do not depend on the wall clock or timezone.
3. Before pushing, for code changes: both lint configs (main `--max-warnings 50`; `.eslintrc.hooks.json --max-warnings 0`),
   stylelint on touched CSS, `npm run check:css-ratchet` and `checkCssRatchet.test.ts`, `tsc -b` in `client` (`-p` checks
   nothing), `npm run check:architecture --prefix client`, and vitest from `client/` or `server/` (never the repo root).
4. Bundle: build with the CI-equivalent environment (the `VITE_LEGAL_*` and `VITE_APP_VERSION` values in the client build step of
   `.github/workflows/ci.yml`), then `node client/scripts/checkBundleRatchet.mjs`. If it fails, ONE commit labelled `BASELINE:`
   raises only what was measured, at most 1.5 kB per PR, with before and after numbers.
5. Behaviour touching rated games, money-like paths or persistence ships behind a kill switch registered in
   `server/src/envSchema.ts`, with a stated rollback. Client features go behind a `VITE_` flag, default off unless the brief says so.
6. Never apply SQL or migrations anywhere. No production data, no credentials. If a token fails, STOP and report.
7. Merge `origin/main` into your branch; never rebase, never force-push, no `git -c` identity overrides, no email address in any
   command or file except the public support mailbox.
8. A hook or permission denial is a rule, not an obstacle: stop that action and report what it blocked.
9. **CI Gate.** `CI Gate` is the one required check and is the FAST pull-request gate (a smaller set of jobs per PR plus the changed-spec
   repeat-10; the full suite runs on pushes to main, nightly and by manual dispatch), described in `docs/ci-fast-gate.md`. No failing
   check is overridden or skipped, and a failed job is re-run at most once.
10. **One owner per screen area.** Two lanes never edit the same screen's files at once. State the area in the PR; the coordinator
    assigns it. If your diff would touch an area another open PR owns, stop and report instead of racing it.
11. **Quarantine.** A Playwright spec that fails on attempt 1 and passes on retry, or fails with no related change, in at least 2
    of the last 20 runs is tagged `{ tag: '@quarantine' }` with an owner and a 7-day expiry, registered in
    `docs/ops/e2e-quarantine-register.md`. Never quarantine a deterministic gate (bundle ratchet, lint budget, type check,
    architecture, unit tests). Rule text: `CLAUDE.md` "Flaky e2e specs".

## 5. Visual evidence literals

A PR that touches client UI (`client/src/**/*.css` or `*.tsx`, excluding `*.test.tsx`, `*.spec.tsx`, `*.behaviorTests.tsx`)
carries, in the PR body, one of these exact literals:

    Visual evidence: <before/after screenshots or crops, viewports named, paths>
    screenshots waived by owner

"screenshots waived by owner" is written only when the owner waived screenshots for THAT PR; a chat waiver is written into the
body. A logic-only TSX change writes `Visual evidence: none, no rendered change (logic only)`. Screenshots are committed only
under `docs/` and only when intended.

## 6. Commits and the PR

- Commits end with the two attribution trailer lines given to the lane in its session (a `Co-Authored-By` line and a
  `Claude-Session` line).
- Open the PR ready, not draft (Tier B visible design: draft until the owner OKs the screenshots; Tier C: open and stop).
  The body states the tier and walks the Definition of done (`CLAUDE.md`) item by item, writing "not verified" for anything not
  done. It ends with the generated-with line and session link given to the lane.
- Public repo: PR text, commits and docs never describe how to exploit a gap, and contain no secrets or personal data.
- Do not merge. Merging is the coordinator's or owner's step, by the tier rules above.

## 7. Hand-back

The lane's last action is a report with these headers, in this order:

    PR | HEAD | TIER | SCOPE | FAILING-TEST-FIRST | CHECKS | BUNDLE | NOT VERIFIED | WORKTREE | OWNER

- PR: number. HEAD: the pushed head SHA. TIER: with the reason (highest file).
- SCOPE: files and +/-. FAILING-TEST-FIRST: the test and its failure on old code, or "n/a (docs)".
- CHECKS: what was run and the results; CI Gate state. BUNDLE: delta or "n/a (docs)".
- NOT VERIFIED: everything not proven. WORKTREE: clean and pushed, or what is left.
- OWNER: at most 3 decisions.

## 8. Cycle rules (owner, 2027-01-01)

1. At most 2 stacked PRs. Independent surfaces are independent PRs, and each merges as it passes.
2. While any PR waits on CI, authors build the next non-overlapping lane. Keep a ready backlog. Every report states the number of
   lanes actually being built (authors working now, not open drafts); 0 without a named hard blocker is a failure.
3. One full dispatch per PR, on the final head only. Before it, run locally: the targeted unit tests, every browser spec that
   touches the changed pages, `check:css-ratchet` on EACH branch of a stack (not only the top), and the wide-text check below at
   667x375, 844x390, 852x393 and 932x430, plus tablet widths and desktop if shared CSS changed. Any fix after a dispatch adds one
   postmortem line to the PR: why the local checks missed it.
4. Review starts at the same time as the dispatch, not after it.
5. The coordinator sequences and merges; authors write, reviewers review.
6. Cycle metrics go in `docs/LEAD_STATE.md` (the coordinator writes them): building time against waiting time, with the target of
   waiting below building.
7. An owner-visible fix is the priority lane. While it waits: no docs merges and no new dispatches.
8. Docs PRs merge in one batch a day.
9. A small CSS-only fix needs the targeted tests x10, review and `CI Gate`. It gets a full dispatch only where the gate rules
   require one, and that dispatch goes ahead of the queue.
10. No lane holds the heavy lock while idle, and no single hold is longer than about 5 minutes: split longer suites and release
    between the parts. A lane waiting more than 15 minutes on a background shell tells the coordinator.

**Wide-text check.** The Linux CI runner draws the same fonts wider than a Mac, so a few pixels of room on the Mac can be none on
CI. `RH_WIDE_TEXT=1 npx playwright test <specs>` (run in `client`, under the heavy lock) adds 0.04em of tracking (about 8%
wider) to all page text, including in browser contexts a spec creates. It is off by default and ignored in CI. It uses its own client port (5255);
a server you start yourself also needs the variable, and the run aborts if it is missing. It does not widen letter-spacing set
in inline styles or text drawn on a canvas, and it is an estimate: a pass does not replace the CI run, and specs that assert an
exact letter-spacing will differ. It can also be stricter than CI: on main (2027-01-01) one spec fails only with it,
`native-guided-signin-landscape` at 667x375. So rerun a failure without the variable, and fix the layout rather than the spec
when the room really is a few pixels. Mechanism: `client/scripts/wideText.mjs`.

**Warning:** a broad local Playwright run rewrites tracked reference screenshots. Restore them (`git restore`) before committing.
