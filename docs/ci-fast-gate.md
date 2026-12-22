# CI: the pull-request fast gate (2026-12-22)

**Why:** every pull-request push ran about 30 jobs on a 20-job runner limit (no paid runners), so one PR's CI ran at a time and about 20 PRs queued for hours. A PR now runs a smaller gate; the full suite runs where it is cheap to wait for it (pushes to main, nightly, manual). The single required-check name is still **CI Gate**.

## What a pull request runs now (code diff, about 18 jobs; docs-only diffs skip more)
`changes` (decides what the diff needs), Lint & Static Checks (includes the typecheck), Client Unit Tests plus the 4 client unit shards, Client Build & Audit (build, bundle ratchet), Server Validation (game-core tests, server typecheck and build) and the 4 server test shards when the diff is not docs-only (server tests import client source, so a client change still runs them), **one** Playwright shard (shard 1 of 4: a quarter of the specs) plus the changed-spec 10x repeat and the join, and CI Gate. Skipped unless the diff needs them: review-engine tests (only when `packages/`, root package files or workflows change), Migrations Apply Clean (only when `supabase/`, the migration verifier or workflows change).

## What no longer runs per pull request, and where it runs instead
| Job | Now runs on |
|---|---|
| Playwright shards 2, 3, 4 | pushes to main, nightly (04:23 UTC), manual dispatch |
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
