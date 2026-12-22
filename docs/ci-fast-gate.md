# CI: the pull-request fast gate (2026-12-22)

**Why:** every pull-request push ran about 30 jobs on a 20-job runner limit (no paid runners), so one PR's CI ran at a time and about 20 PRs queued for hours. A PR now runs a smaller gate; the full suite runs where it is cheap to wait for it (pushes to main, nightly, manual). The single required-check name is still **CI Gate**.

## What a pull request runs now (code diff, about 18 jobs; docs-only diffs skip more)
`changes` (decides what the diff needs), Lint & Static Checks (includes the typecheck), Client Unit Tests plus the 4 client unit shards, Client Build & Audit (build, bundle ratchet), Server Validation (game-core tests, server typecheck and build) and the 4 server test shards when the diff is not docs-only (server tests import client source, so a client change still runs them), **one** Playwright smoke job (the core-flow list in `client/e2e/pr-smoke.txt`, not a shard) plus the changed-spec 10x repeat, and CI Gate. The `Playwright E2E` join job still merges the reports but is no longer a gate input (the gate reads the shard and repeat jobs directly). Skipped unless the diff needs them: review-engine tests (only when `packages/`, root package files or workflows change), Migrations Apply Clean (only when `supabase/`, the migration verifier or workflows change).

## What no longer runs per pull request, and where it runs instead
| Job | Now runs on |
|---|---|
| Playwright shards 1 to 4 (a PR runs only the smoke list) | pushes to main, nightly (04:23 UTC), manual dispatch |
| MP Private Authority Soak | same |
| Mobile Reachability Gate | same |
| review-engine tests (when `packages/` is untouched) | same |
| Migrations Apply Clean (when `supabase/` is untouched) | same |
| Playwright Quarantine (non-blocking) | pushes to main |
| Perf Budgets (Tier 1) and Perf Timing (Tier 2) | pushes to main, nightly, manual (no longer on pull requests) |
| WebKit device-pass preflight | nightly, manual (since #696) |

## How the gate reads this
`client/scripts/ciGate.mjs` decides from the outputs of `changes`: `full` (true on main, nightly, manual), `review_engine_required`, `migrations_required`, `server_required`, `e2e_required`. A job the diff did not need must be `skipped`; a job it needed must be `success`; on a full run every job must be `success`. A job that runs when it should have been skipped also fails the gate, so the meaning cannot drift silently. Tests: `client/scripts/ciGate.test.ts` (fast gate and full suite cases).

## What this costs (read it)
A pull request can merge with a failure that only shows on the other three Playwright shards, the soak, reachability or the perf budgets. Those now fail on **main** (or the nightly) after the merge, so check the main run of CI after a batch of merges, and treat a red main as stop-the-line. A CI-config or docs change is merged without the full gate by owner ruling.

Run the full suite on a branch on demand: GitHub, Actions, CI, Run workflow, pick the branch.

## Timings and timeouts (2026-12-22, train run `51130682339`)
Longest job on the PR path was Playwright E2E shard 1 at 11.4 min (the changed-spec repeat 6.5 min, review-engine shard 4 8.0 min, everything else under 4.1 min); the run took 18.6 min from creation to the last job, of which about 4.8 min was queue wait behind other runs. The smoke list replaces the quarter shard to bring the PR critical path under about 10 min when the runners are free. Playwright browsers were already cached (`actions/cache` keyed on the Playwright version). Timeouts: PR Playwright job 15 min (45 on main), client unit shards 15 (were 30), server shards 20 (were 40), changed-spec repeat 30 (was 60).

## Gate trim (2026-12-22, second pass)
The PR Playwright smoke job no longer runs `npm run build --prefix server` (it only fed the socket-smoke and rematch specs, which are in the full suite; nothing in the smoke list or the e2e server startup reads `server/dist`: the e2e server runs from `src` through `npm run dev`), and `npm ci` is skipped when `node_modules` is restored from a cache keyed on the lockfile (`actions/cache`, key `nm-<os>-node24-<lockfile hash>`). Expected saving about 1 to 1.5 minutes per PR run; the runner queue wait (3 to 5 minutes, a run is about 22 jobs on a 20-job limit) is unchanged. The full suite on main, nightly and manual runs still builds the server. Measured before: Playwright smoke job 5.1 to 6.4 min, wall clock 10.7 to 11.4 min (#678, #716).
