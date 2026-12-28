# CI: the pull-request fast gate (2026-12-22)

**Why:** every pull-request push ran about 30 jobs on a 20-job runner limit (no paid runners), so one PR's CI ran at a time and about 20 PRs queued for hours. A PR now runs a smaller gate; the full suite runs where it is cheap to wait for it (pushes to main, nightly, manual). The single required-check name is still **CI Gate**.

## What a pull request runs now (2026-12-28 ruling: a pull request merges on a FAST CI Gate)
`changes` (decides what the diff needs), Lint & Static Checks (includes the typecheck and the architecture checks), Client Unit Tests plus the 4 client unit shards, Client Build & Audit (build, bundle ratchet; the e2e-sleep ratchet runs in Lint & Static Checks), Server Validation (game-core tests, server typecheck and build) and the 4 server test shards when the diff is not docs-only (server tests import client source, so a client change still runs them), the changed-spec 10x repeat (`Playwright changed specs x10`, only when a spec is new or changed), and CI Gate. Report-only: Diff coverage. **No Playwright shard runs on a pull request.** review-engine tests run when the diff touches `packages/`, the root package files or `.github/`; Migrations Apply Clean when it touches `supabase/`, the migration verifier or `.github/`.

## What no longer runs per pull request, and where it runs instead
| Job | Pull request | Push to main | Nightly (04:23 UTC) | Manual dispatch (any branch) |
|---|---|---|---|---|
| Playwright E2E shards 1 to 4 (and the `Playwright E2E` report join) | no (was one smoke job) | yes | yes | yes |
| review-engine tests (4 shards) | only when `packages/`, root package files or `.github/` change | yes | yes | yes |
| Migrations Apply Clean | only when `supabase/`, the verifier or `.github/` change | yes | yes | yes |
| MP Private Authority Soak | no | yes | yes | yes |
| Mobile Reachability Gate | no | yes | yes | yes |
| Playwright Quarantine (non-blocking) | no | yes | yes | yes |
| Tournament E2E journeys (non-blocking) | no | no | yes | yes |
| Perf Budgets (Tier 1) and Perf Timing (Tier 2) | no | yes | yes | yes |
| WebKit device-pass preflight | no | no | yes | yes |

Everything else (lint, unit shards, server shards, build and audit, changed-spec repeat) runs on every event.

## Concurrency
Pull-request runs are grouped per pull request number and a newer push cancels the superseded run. Pushes to main, the nightly and manual dispatch each have their own group (keyed on the run id) and are never cancelled, not even by another run on the same commit.

## Risky-path full run (mechanical backstop, not a replacement for review)
A pull request whose diff touches a risky path gets no Playwright shards, soak or reachability, so `CI Gate` additionally requires a **`workflow_dispatch` CI run on the same head SHA that finished with conclusion `success`**. The path list is one constant, `RISKY_PATH_PATTERNS` in `client/scripts/ciGate.mjs` (the workflows and `.github/`, `client/scripts/ciGate*`, `packages/`, `supabase/`, the root `package.json` and `package-lock.json`, all of `server/src/`, `server/sql/`, `server/workers/`, `server/scripts/`, `server/package.json`; the list is evaluated by both the head and the base copy of the script, so a PR cannot shrink it for itself); the `changes` job feeds the diff to `node client/scripts/ciGate.mjs --risky`. The gate looks the run up with the job's read-only token (`actions: read`). If none exists the gate fails with: dispatch a full run on this head (`gh workflow run CI --ref <branch>`), wait for it to finish green, then re-run the `CI Gate` job. A new push changes the head, so a new dispatch is needed. The gate script comes from the PR's own checkout, so `.github/CODEOWNERS` lists `.github/` and `client/scripts/ciGate*` for the owner; requiring code-owner review is a repository setting and is not enabled by this change.

## Failure surface for the full run
The `Full run report` job runs after every non-pull-request run and writes the names of failed or cancelled jobs (blocking and non-blocking) into the run summary. It sends nothing outward. It cannot see the Playwright Quarantine job's failures (that job's test step is continue-on-error, so the job always reads as passed); those are in the quarantine job's own run summary. A red `CI Gate` on a main run is stop-the-line.

## How the gate reads this
`client/scripts/ciGate.mjs` decides from the outputs of `changes`: `full` (true on main, nightly, manual), `review_engine_required` and `migrations_required` (path-triggered on a pull request, always true on a full run), `risky`, `server_required`, `e2e_required`. A job the diff did not need, and the Playwright shards on any pull request, must be `skipped`; a job it needed must be `success`; on a full run every job must be `success`. A job that runs when it should have been skipped also fails the gate, so the meaning cannot drift silently. Tests: `client/scripts/ciGate.test.ts` (fast gate and full suite cases).

## What this costs (read it)
A pull request can merge with a failure that only shows in the Playwright shards, review-engine tests, migrations apply, the soak, reachability or the perf budgets. Those now fail on **main** (or the nightly) after the merge, so check the main run of CI after a batch of merges, and treat a red main as stop-the-line. A CI-config or docs change is merged without the full gate by owner ruling. A risky Tier B or Tier C PR (rules, persistence, migrations, `packages/`) should have the full suite dispatched on its branch before merge.

Run the full suite on a branch on demand: GitHub, Actions, CI, Run workflow, pick the branch.

## Timings and timeouts (2026-12-22, train run `51130682339`)
Longest job on the PR path was Playwright E2E shard 1 at 11.4 min (the changed-spec repeat 6.5 min, review-engine shard 4 8.0 min, everything else under 4.1 min); the run took 18.6 min from creation to the last job, of which about 4.8 min was queue wait behind other runs. The smoke list replaces the quarter shard to bring the PR critical path under about 10 min when the runners are free. Playwright browsers were already cached (`actions/cache` keyed on the Playwright version). Timeouts: PR Playwright job 15 min (45 on main), client unit shards 15 (were 30), server shards 20 (were 40), changed-spec repeat 30 (was 60).

## Gate trim (2026-12-22, second pass)
The PR Playwright smoke job no longer runs `npm run build --prefix server` (it only fed the socket-smoke and rematch specs, which are in the full suite; nothing in the smoke list or the e2e server startup reads `server/dist`: the e2e server runs from `src` through `npm run dev`), and `npm ci` is skipped when `node_modules` is restored from a cache keyed on the lockfile (`actions/cache`, key `nm-<os>-node24-<lockfile hash>`). Expected saving about 1 to 1.5 minutes per PR run; the runner queue wait (3 to 5 minutes, a run is about 22 jobs on a 20-job limit) is unchanged. The full suite on main, nightly and manual runs still builds the server. Measured before: Playwright smoke job 5.1 to 6.4 min, wall clock 10.7 to 11.4 min (#678, #716).

## Fast gate v2 (2026-12-28)
The single Playwright smoke job was removed from the pull-request path (table above). review-engine and Migrations Apply Clean still run on a pull request when the diff touches their paths. Measured over the last 15 completed pull-request runs before this change: see the PR body for the timing table. The `client/e2e/pr-smoke.txt` list is no longer read by a pull request; it is kept for a later re-add.

## Auto-merge (owner-authorized 2026-12-28)
`allow_auto_merge` is on and the ruleset "main protection" requires `CI Gate` (no bypass, 0 approvals, code-owner review off), so an armed PR waits for the fast gate. Only the coordinator arms it, and only for Tier A and non-risky Tier B PRs. A Tier B PR needs a successful full dispatch on its exact head first, because the pull-request run no longer runs the Playwright shards. Risky-path PRs (`RISKY_PATH_PATTERNS` in `client/scripts/ciGate.mjs`) and all Tier C PRs are hand-merged after a successful full dispatch on the same head. A new push disarms nothing by itself: re-check before leaving anything armed. Policy text: `CLAUDE.md`, Merge tiers.
