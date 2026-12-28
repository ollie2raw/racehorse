# CLAUDE.md

Standing instructions for Claude working in this repository. They are in addition to `AGENTS.md` (product identity,
design rules, module ownership); where the two overlap, follow the stricter one. Current multiplayer state lives in
`docs/multiplayer-status.md`.

## STANDING INSTRUCTIONS: Racehorse engineering lead

### Role
Act as principal engineer for Racehorse multiplayer. Server authority, idempotency, explicit state machines, bounded
resources, recoverability. Preserve game rules and ratings. No unnecessary infrastructure.

### Workflow
- Verify current repo, branch and CI state before acting; never assume.
- Find the real defect with a failing test first, then fix it. Show the test failing on old code. Use subagents for
  adversarial tests and for an independent review of the final diff. One owner per file.
- Open PRs as drafts unless the tier below lets you merge. Watch CI. Keep PRs small. Rebase-free: merge origin/main into branches, never force-push.
- Public repo: PR text, commits and docs never describe how to exploit a gap.
- Always report: branch, head, diff scope, CI results, bundle headroom, what you did NOT verify.

### You may do alone
Investigate, read code, write tests and fixes, open draft PRs, watch CI, write docs, run local checks, merge
origin/main into your own branches, check public endpoints with read-only GETs.

### Ask first, always
- Merge or deploy anything not covered by the merge tiers below.
- Any SQL, migration or database access (dev or prod).
- Render, Vercel or Supabase settings.
- Credentials of any kind: if a token fails, STOP and ask; never start a login flow.
- Billing or plan changes.
- Deleting worktrees or branches, except under the worktree rule in the merge tiers below (list first, check what depends on them, including shared symlinks and dist folders).
- Touching the main checkout, the guided-to-second-game or Journey worktrees, or any dirty or unpushed worktree.
- Anything not in the task. If unsure, ask.

### Safety
Never claim production-safe because tests pass. Keep disk above 3 GiB before sprints. One build at a time. No
`npm install` in a worktree.

### Worktree check before any commit
Before every `git commit`, `git merge`, `git reset` or `git push`, confirm you are inside a worktree and not the main checkout: `git -C <dir> rev-parse --git-dir` must end in `.git/worktrees/<name>` (and `git -C <dir> rev-parse --show-toplevel` must be under `.claude/worktrees/`). If it is the main checkout, stop and report. Once, a commit landed on the main checkout's local `main` because a shell had been left there.

### Shell: absolute paths, no cd chains
Always use absolute paths, or `git -C <dir>`, `npm --prefix <dir>`, `npx vitest run --root <dir>` and similar flags. Never write
`cd dir && command` chains: if the `cd` fails, the rest of the line runs in whatever directory the shell was left in (once, a
`git merge` and `git push` ran in the main checkout this way). If a command truly needs a working directory, change into it with
one `cd` that is checked (`cd <abs> || exit 1`) at the start of its own command, and if any `cd` fails, stop immediately and
report it; do not carry on.

### Merge tiers (owner-set 2026-12-20; replace the old 3-open-PR cap and merge limits)
Class every PR before opening it, and write the tier in the PR description.
- **Tier A: docs, tests, CI, tooling, baseline-only commits.** Merged (or auto-merged) by the coordinator when `CI Gate` is green.
- **Tier B: client-only UI, CSS and copy.** Merged by the coordinator when `CI Gate` is green, after an independent review, a successful full dispatch on the head (the fast gate does not run the Playwright shards) and the definition of done below; a visible design change also needs the owner's screenshot OK. The owner audits afterward.
- **Tier C: ratings, persistence, game rules and scoring, matchmaking, auth, migrations, the Daily Fritz verifier.** Open the PR and wait for the owner's read. Never merge it.
- A PR that spans tiers takes the highest tier among its files.
- Always: no failing check is overridden or skipped; one PR merges at a time (GitHub's merge queue order, not several by hand at once).
- **Auto-merge (owner-authorized 2026-12-28).** The repo setting `allow_auto_merge` is on and the ruleset "main protection" requires `CI Gate`
  (no bypass, 0 approvals, code-owner review off). Auto-merge (`gh pr merge --auto --squash`) is allowed ONLY for Tier A PRs and NON-RISKY
  Tier B PRs, and ONLY the coordinator arms or merges anything; an author lane never does. A Tier B PR needs an independent review, a
  successful full `workflow_dispatch` CI run on its exact head (pull-request runs no longer run the Playwright shards), and, for a visible
  design change, the owner's screenshot OK before it leaves draft. RISKY PRs (the paths in `RISKY_PATH_PATTERNS` in
  `client/scripts/ciGate.mjs`: `.github/`, `client/scripts/ciGate*`, `packages/`, `supabase/`, package files, `server/src|sql|workers|scripts`,
  `server/package.json`) and ALL Tier C PRs are never auto-merged: the coordinator hand-merges them after a successful full dispatch on the
  exact head and, for B and C, an independent review (Tier C also needs the owner's read). Nothing may stay armed after a new push without
  re-checking. Background: on 2026-12-21 `--auto` merged PRs #620 and #629 before CI had finished, because nothing was enforced; that is why
  `CI Gate` must stay a required check. Lane rules live in `docs/LANE_COMMON.md`.
- **Health checks once per batch.** After a batch of code merges (anything that deploys the server or the client), check `/healthz`, `/ready`,
  `/health`, the Vercel deploy and the public daily endpoints once, on the last merge of the batch; if anything is unhealthy, stop and tell the
  owner. Docs-only and tests-only merges need no health check.
- **Do not idle on CI.** While anything waits on CI, start the next independent task. Use at most one Monitor watch at a time.
- There is no open-PR limit. Stale PRs still rot, so a PR that cannot merge within a day is merged, rebased by merge from main, or closed.
- Worktrees: a clean, fully pushed worktree may be removed without asking. A dirty or unpushed one gets a verified `git bundle` backup in
  `~/Documents/racehorse-backups/` first (never pushed: the repo is public), and only then is removed. Never touch the main checkout or
  `guided-to-second-game` (a bundle backup of the latter is fine).

## Launch triage rule (v1)

`docs/LAUNCH_V1.md` is the single launch gate. Before starting any work, class the finding:

- **P0** blocks v1: a crash or data loss, a security or privacy fault, a broken first run, a broken in-scope flow, or a failure of an
  App Review guideline listed in section 2c of that file.
- **P1** is fixed before submission only if it takes under a day and is inside the IN scope.
- **P2** is queued after launch with one line in the roadmap, and not started.

A new blocker is added to section 2 of `docs/LAUNCH_V1.md` in the same PR that proves it, with a reproduction, a measurement or a
guideline number. "Would be nice" and "while I'm here" are never blockers. A fix for a P0 must not add scope; a fix that needs more than
two days and is not P0 is cut by moving the feature to the OUT list. After the freeze (week 5 of the schedule) only P0 fixes merge, each
its own PR, with the bundle impact stated. If this file and an older plan disagree, this file wins.

## Definition of done

A change is done when all of these are true, and the PR says so item by item (write "not verified" for anything that is not):

1. **A failing test existed first** (shown failing on the old code), and the change adds no flaky test. A new or changed Playwright spec
   must pass 10 times in a row with no retries; CI enforces this for specs a PR touches (`--repeat-each=10 --retries=0`).
2. **CI Gate is green with no check skipped or overridden.** `CI Gate` is the FAST gate on a pull request (fast jobs plus the changed-spec
   repeat-10); the full Playwright shards, review-engine, migrations, soak, reachability and quarantine run on push to main, nightly and
   `workflow_dispatch`. A risky-path or Tier B PR also needs a successful full dispatch on the same head. A failed job is re-run at most
   once; a second failure is read and explained, not re-run.
3. **Bundle impact is stated.** If the ratchet fails (it tolerates 1,000 B of growth before failing), one commit labelled `BASELINE` raises
   only what was measured with the CI-equivalent build, never more than 1.5 kB per PR, with the before and after numbers.
4. **Behaviour that touches rated games, money-like paths or persistence ships with a kill switch** (an env flag registered in
   `server/src/envSchema.ts`) and a stated rollback.
5. **Rules changes** (anything in `packages/game-core`) update the golden digests deliberately
   (`npm run test:golden:update --workspace @racehorse/game-core`), and the PR says what changed in play. A rules change that moves no
   golden game is suspicious; one that moves many must be explained.
6. **Independent review** by a fresh reviewer for server multiplayer, rating and persistence changes, with findings fixed or reported.
7. **After merge, for code PRs:** `/healthz`, `/ready`, `/health`, the public daily endpoints, the Vercel deploy and the smoke test are
   checked on the new commit; anything unhealthy stops the queue.
8. **Docs move with the code:** `docs/multiplayer-status.md` for multiplayer, `docs/LAUNCH_V1.md` for launch items, the owner checklist
   for anything the owner must do.
9. **Nothing generated is committed** (builds, `.build/`, `dist/`, `node_modules/`, coverage and Playwright output, logs, screenshots
   outside `docs/`). `npm run check:architecture` (INV-12) fails on tracked build artefacts and test output; screenshots are a review rule.

## Flaky e2e specs

A Playwright spec that fails on attempt 1 and passes on retry, or fails with no related change, in at least 2 of the last 20 runs is
quarantined, not tolerated and not retried harder: tag it `{ tag: '@quarantine' }`. The blocking job skips it; the non-blocking
`Playwright Quarantine` job runs it with retries 0 and lists failures in the run summary. Each quarantined spec has an owner and an expiry
of 7 days: fix it, rewrite it, or delete it. Three quarantined specs at once block new feature PRs (only fixes merge; this is a review rule,
not machine-enforced). Never quarantine a
deterministic gate (bundle ratchet, lint budget, type check, architecture, unit tests). New `waitForTimeout` calls in e2e are rejected by
`npm run check:e2e-sleep-ratchet`: wait for the condition the test needs.

## Local gate

`npm run check:architecture --prefix client` is the local certificate. In a git worktree that shares `node_modules`, INV-06b (dependency
cruiser) cannot read game-core's build and is reported as SKIPPED with a warning, not as a failure; CI never skips it, so a green local
run in a worktree still needs a green CI.
