# Main CI flake audit, 2026-12-24 (Tier A, read-only analysis)

Purpose: the launch gate item "main green x3" (`docs/LAUNCH_V1.md`) needs a main CI that can be trusted. This audit reads the
history of the `CI` workflow on `main` and applies the quarantine rule in `CLAUDE.md` ("Flaky e2e specs": fails on attempt 1 and
passes on retry, or fails with no related change, in at least 2 of the last 20 runs). Nothing was run, re-run or changed for this
audit: only `gh run list`, `gh api .../jobs`, `gh api .../check-runs/<id>/annotations` (the Playwright run summary annotation)
and a handful of job logs were read.

Snapshot time: 2026-12-24 about 15:55 UTC. Counts move as the queue drains.

## 1. Data and method

- Source: the last 100 `CI` runs on `main` (2026-12-22 23:52 UTC onward). Of the 87 that had finished: 22 success, 51 failure,
  14 cancelled. 13 were still queued or running.
- "Last 20" window: the 20 most recent completed runs that were not cancelled (2026-12-24 00:29 to 14:03 UTC). All 20 are success,
  all on `run_attempt` 1 (no re-run was needed), and all four Playwright shards ran in each. Two of the 20 are the same commit
  (`827b7d8`: its push run and the 11:43 nightly), so the window covers 19 distinct commits.
- Flaky = a test the Playwright summary lists under "flaky" (failed attempt 1, passed on the single CI retry; `retries` is 1 in CI,
  0 in the quarantine run, see `client/playwright.config.ts`).
- The older 87-run window is reported next to the last-20 window because the last 20 is all green and says little about the red
  stretch that came before it.

## 2. What happened to main

| Period (UTC) | Completed runs | Result | Verdict |
|---|---|---|---|
| 12-22 23:52 to 12-23 23:55 | 51 | all failure | Real, deterministic failures (see section 3), not flakes. 50 of 51 had hard Playwright failures; the tight-screens geometry spec failed in 45 of them. A docs-only commit inside this stretch was red too because every push to main runs the full suite, so red was inherited from the code underneath. |
| 12-24 00:12 onward | 22 | all success | Green since the first run after the fixes landed; the last hard e2e failure was 12-23 21:04. |
| 12-24 04:41 to 05:34 | 14 | cancelled | Superseded or cancelled while queued or mid-shard. The workflow does not cancel main runs itself (section 6), so these were cancelled from outside it. Who cancelled them: not verified. They carry no verdict and are ignored. |
| 12-24 14:03 to 15:49 | 13 | queued or running | No verdict yet. |

Besides the Playwright failures, three of the 51 runs also had a failing unit or server test: a server integration test that hit a
503 from a dev dependency (that run also had e2e failures), a client unit test with a 5 s fallback timer (same), and one run
whose only failure was a server test that depended on the wall clock (fixed in #790). One-off each; not enough data to call any a
flake from CI alone.

## 3. Spec table

Columns: "Last 20" is the number of the 20 green runs in which the spec was flaky (passed on retry); "87-run" is failed/flaky
run counts across all 87 completed runs. Owners are proposals; the lead assigns. Owner of fix "client e2e lane" means whichever
lane the lead gives the spec to.

| Spec | Last 20 (flaky) | 87-run (failed / flaky) | Retries-pass | Verdict | Proposed action | Owner of fix |
|---|---|---|---|---|---|---|
| `e2e/routing.spec.ts` "the shared logo returns /X to the current homepage without a reload" (5 routes: /journey, /learn, /multiplayer, /multiplayer/private, /solo/fritz) | 8 | 0 / 10 | yes, every time | flaky (about 1 run in 2.5; touched by #797 and #735 but the flake rate is the same across unrelated commits) | **Quarantine tag now (rule met), fix within 7 days** | client e2e lane (unassigned) |
| `e2e/board-camera.spec.ts:119` "board auto-fits after placement and its pan/zoom controls behave" | 4 | 0 / 4 | yes | flaky (spec and its source unchanged this week) | **Quarantine tag now (rule met), fix within 7 days** | client e2e lane (unassigned) |
| `e2e/web-rack-breakpoint.spec.ts:84` "web 932x430 and 932x500: a fresh 7-tile hand is fully visible" | 2 | 0 / 3 | yes | flaky (2 runs in the window, different commits) | **Quarantine tag (rule met at the minimum), fix within 7 days** | client e2e lane (unassigned) |
| `e2e/compact-touch-targets.spec.ts:225` "every count from 14 downward lays out correctly" | 1 | 0 / 5 | yes | flaky, improving (last seen 12-24 01:44) | none; watch (second hit in the window quarantines it) | none yet |
| `e2e/home-cold-load-requests.spec.ts:10` "cold signed-in Home makes no social requests..." | 1 | 1 / 5 | yes | flaky, improving (last seen 12-24 01:33); one hard failure on 12-23 01:11 | none; watch | none yet |
| `e2e/tight-screens-geometry.spec.ts` (Daily Fritz and Puzzle Rush hubs, guided first card, at 667x375, 844x390, 932x430) | 1 | 45 / 34 | mixed | **real** defects during the red stretch (footer overlap, controls clipped, guided-card timeouts), none hard-failing since 12-23 21:03; the one flaky hit in the window is the 844x390 Daily Fritz hub | none for the fixed defects; watch the 844x390 hub case | none yet |
| `e2e/home-visual-conformance.spec.ts` | 0 | 25 / 0 | n/a | real, fixed (all failures 12-22 23:52 to 12-23 15:34) | none | none |
| `e2e/home-native-first-game-layout.spec.ts` | 0 | 8 / 0 | n/a | real, fixed (12-23 03:36 to 15:34) | none | none |
| `e2e/tournament-bracket-layout.spec.ts:175` (result screen at 1288x800 and 1440x900) | 0 | 2 / 0 | n/a | real (deterministic 36 px offset), fixed after 12-23 21:04 | none | none |
| `e2e/touch-targets-menus.spec.ts` (routes /multiplayer, /multiplayer/private, /social, /daily-fritz, /settings) | 0 | 0 / 10 | yes | flaky on 12-23 only; 0 hits in the last 20 after the 12-24 04:41 de-flake commit (47f1408) | none; the de-flake worked | none |
| `e2e/multiplayer-in-match-reconnect.spec.ts` (A refresh restore; B2 stale-tab race) | 0 | 2 / 7 | yes | flaky, last seen in cancelled runs on 12-24 04:41, none in the last 20 | none; watch | none yet |
| `e2e/failure-states.spec.ts`, `e2e/home-fritz-card-states.spec.ts`, `e2e/no-brainer-lab-play-to-completion.spec.ts` | 0 | 0 / 1 each | yes | one-off | none | none |

Other findings from the same data:

- Slow-test warning: `fritz-play-to-completion.spec.ts` (project `chromium-df-serial`) takes about 5 minutes inside one shard and is
  the longest single spec; the shard it sits in is the critical path of the whole run. Not a flake; noted for the queue section.
- 13 of the last 20 green runs had at least one flaky test in some shard, and 16 of the 80 shard jobs did. A green run is therefore
  often a retry-assisted green. That is how the retry is meant to work, but it is why the three specs above matter.
- The `Playwright Quarantine (non-blocking)` job succeeded in all 79 non-cancelled runs because it is `continue-on-error`, and
  currently has nothing to run: **no spec carries `@quarantine` today** (`grep` of `client/e2e` finds none).

Unverified: the cause of any flake (no traces or logs of the first-attempt failures were read), and whether the flakes correlate
with runner load. The root-cause work is the "fix" in the owner column.

## 4. Quarantine rule evaluation

Specs that meet the rule now (flaky in at least 2 of the last 20 runs):

1. `e2e/routing.spec.ts` shared-logo test (8 of 20).
2. `e2e/board-camera.spec.ts:119` (4 of 20).
3. `e2e/web-rack-breakpoint.spec.ts:84` (2 of 20).

Applying all three makes **three quarantined specs at once, which blocks new feature PRs** (a review rule in `CLAUDE.md`; only
fixes would merge). That is a policy consequence the owner should choose deliberately before the tags go in, so the tags are NOT
in this PR and no second PR was opened. Each would be a one-line tag change (`{ tag: '@quarantine' }` on the test or describe),
one spec per commit, with owner and a 7-day expiry (2026-12-31) in the commit message. Alternatives the owner may prefer: quarantine
only the routing logo test (the worst, 8 of 20) and put the other two on a fix-first list; or fix the three inside the week without
tags (this keeps them blocking, with the retry still masking them).

## 5. "Main green x3", operationalised

Definition: three consecutive completed full main runs, on three different commits, each green on `run_attempt` 1 (no re-run, no
`workflow_dispatch` repeat of the same SHA), where "full" means all four Playwright shards ran (a push to main always runs them
today, so a docs-only commit also counts), ignoring cancelled and superseded runs, and with no newer completed run red. A scheduled
run on a commit that already has a push run does not count as a second run for that commit. A flaky test that passed on the CI
retry does not break a green run, but it is listed in the evidence.

Which runs count right now:

- Most recent completed, non-cancelled, green, attempt 1, three different commits: `67bf4fe` (run 51600501174), `0e67a9d`
  (51599578110), `2b77b6e` (51599564192). Behind them: `b267dfc`, `a66dee9`, `d8cb8b3`, `6ca2a38`, then the 12-24 nightly and
  push on `827b7d8`, `7f42962`, `34ffac1`, `1d66c1b` and so on: 22 green runs in a row (the last 20 are the window) with no failed run in between since
  12-24 00:12 (14 cancelled runs sit between 05:34 and 06:11 and are ignored by definition).
- By the letter of the definition above the gate is met on completed history. The strict reading, that the three newest commits on
  main must be the three green runs, is NOT yet met: 13 newer runs (down to head `8b61167`) are still queued or running, none
  has failed yet, and the gate should be re-read on the run for whichever commit is head when the queue drains.

Earliest possible third green on the strict reading: the queue completed 7 runs between 14:36 and 15:42 UTC, about 10 minutes per
run (unqueued, one run takes 13 to 18 minutes; with the queue backed up it takes 80 to 100). 13 queued runs at about 10 minutes each
from 15:55 UTC gives roughly 18:00 to 18:30 UTC today (2026-12-24) for the third consecutive green on the head commit, only if
no run fails, no new commit lands (each merge adds about 10 minutes), and GitHub starts jobs in creation order. This is an
estimate, not verified.

## 6. Queue behaviour and full-run wall clock

- Unqueued wall clock of a full main run: 13 to 18 minutes (e.g. 1d66c1b 18 min, d49e00a 14 min, the nightly 13 min); 30 jobs.
- Queued wall clock: 36 to 100 minutes (the six commits merged between 13:54 and 13:57 took 42 to 100 minutes each). The nightly
  `schedule` run for 12-24 was created at 11:43 UTC and the 12-23 one at 11:39 UTC although the cron is `23 4 * * *` (04:23
  UTC), so scheduled runs start about 7 hours late; free-plan scheduled workflows are delayed under load.
- A run is 30 jobs; the free plan runs 20 jobs at once, so a burst of merges multiplies. Playwright shards are the critical path
  (about 10 minutes each, 4 per run).
- Cancelled: 14 of 87 completed main runs (16 percent), all on 12-24 between 04:41 and 05:34. `.github/workflows/ci.yml` sets
  `concurrency: group: ci-<sha for push>, cancel-in-progress: true`, so a push to main is grouped by its own SHA and is never
  cancelled by a later commit. Consequence worth knowing: a `workflow_dispatch` or `schedule` run on the same SHA as a run still in
  progress would cancel it.

## 7. Free queue mitigations (recommendations only; no workflow was changed in this PR)

1. Merge one PR at a time and let its main run finish (or reach the e2e shards) before the next merge. This is already in
   `CLAUDE.md` for the merge queue; the 13:54 to 13:57 burst of six merges is the clearest cost (42 to 100 minute runs).
2. Do not dispatch a run on a SHA that already has a main run in progress (same concurrency group cancels the earlier one).
3. Skip Playwright and Server Validation on a docs-only push to main, as the pull request path already does (diff
   `github.event.before..sha`; same deny-by-default allow-list). About 5 of the last 20 green runs were docs-only commits (each is 30
   jobs and 10 to 15 runner minutes). Trade-off: such runs would no longer prove e2e green, so the "main green x3" definition would
   count only runs where all four shards ran. Needs the owner's view because it changes what a main run proves.
4. Make queued, not-yet-started runs of older main commits cancellable by policy: either a manual `gh run cancel` of runs
   with no started jobs when a newer commit has landed, or `group: ci-main` with `cancel-in-progress: true` for pushes. The second loses the per-commit
   verdict that red-main attribution relies on, so prefer the manual route during the launch week.
5. Move the 04:23 UTC nightly run off the busiest minutes (any minute that is not `:00`, `:15`, `:30`, `:45`; it is already
   `:23`, the delay is load, not the minute) or accept the lag; the nightly also runs the non-blocking Tournament E2E job.
6. The existing `e2e-quarantine` job already runs only on pushes to main, not on pull requests (saves one job per PR run). No
   further change needed there.
7. Keep `Rules property (nightly)`, `Perf Budgets` and the smoke workflows as they are; they do not contend with the CI run for
   the same 30 jobs (Perf Budgets runs on every main push, 9 of 9 recent runs green).

## 8. Nightly and non-blocking jobs

| Job | Where | State |
|---|---|---|
| `Tournament E2E journeys (nightly, non-blocking)` | `ci.yml`, schedule and dispatch only | 1 run in the window (nightly 12-24, success); skipped on all 23 push runs by design. The 12-23 nightly (`7cecd9d`) failed overall; this job's own result there was not separately checked. |
| `Playwright Quarantine (non-blocking)` | `ci.yml`, push to main and nightly | success in 79 of 79 non-cancelled runs, but no spec is quarantined, so it runs nothing. |
| `MP Private Authority Soak`, `Mobile Reachability Gate` | `ci.yml`, part of the gate | success in 76 of 76 and 79 of 79 non-cancelled runs. |
| `Rules property (nightly)` | own workflow | 6 of 6 recent scheduled runs success (12-19 to 12-24). |
| `Perf Budgets` | own workflow, push and nightly | recent 6 runs success. |
| `WebKit device-pass preflight` | own workflow | 12-23 and 12-24 scheduled runs success. |
| `Red main alert` | own workflow, on `workflow_run` | working: success on the runs that needed an alert check, skipped otherwise. |
| `Security posture` | own workflow, weekly | the last 6 scheduled runs (since 2026-11-16) are all failure; cause not investigated here. If this check feeds the launch gate, someone should read why. |
| `Daily Fritz Authority Soak` | own workflow, manual | no scheduled runs listed (dispatch-only by design: not verified). |

## 9. Not verified

- Root cause of any flake; whether flake rate depends on runner load; whether the three specs fail the same way each time.
- Who or what cancelled the 14 cancelled runs.
- Whether the 12-23 nightly failure was in the Tournament job or elsewhere.
- The queue estimate in section 5 (GitHub start order and runner supply are not under our control).
- Anything about runs older than 2026-12-22 23:52 UTC, and anything about pull-request runs (this audit covers `main`).
- Playwright summary counts are read from GitHub check-run annotations (the "Playwright Run Summary" notice); jobs with no such
  annotation were treated as having no flaky or failed tests listed.

## 10. Owner decisions

1. Quarantine all three qualifying specs (which blocks feature PRs while they stand), quarantine only the routing logo test, or
   fix first without tags.
2. Whether a docs-only push to main may skip Playwright and Server Validation (and so stop counting toward "main green x3").
3. Whether the "main green x3" gate is read on completed history (met now) or on the three newest commits (earliest estimate
   about 18:00 to 18:30 UTC today).
