# Regression triage, 2026-12-23

Tier A (docs, tests, CI config, tooling). Queue item 12. Read-only use of `gh run list` / `gh run view --log-failed`; no product code, rules, SQL or
credentials touched. Everything below is evidence from CI logs and local runs; where something was not verified it says so.

## 1. Why main was red for more than a day without anyone seeing it

| Fact | Evidence |
|---|---|
| The longest red stretch in the last 120 main runs is **61 consecutive failed runs, 2026-12-22 20:55 UTC to 2026-12-24 00:12 UTC (27 h 17 min)**. The runs before it were green at 20:42 UTC; the first run after it that passed was `012c8629` (#790). | `gh run list --workflow CI --branch main --limit 120` |
| In the 120 runs: 66 failed, 32 passed, 21 were cancelled by the PR concurrency group, 1 was in progress. | same |
| A pull request runs the **fast gate**: one Playwright job (the core-flow smoke list, shard 1 only). Shards 2 to 4, the Mobile Reachability Gate, the MP soak and quarantine run only on a push to main, on the nightly schedule and on manual dispatch (`.github/workflows/ci.yml`, `changes` job: `full=true` only when the event is not a pull request). So every PR in that window was green while main was red, and merges continued. | `ci.yml` lines 5-14, 183-310 |
| The nightly run (`schedule`, 04:23 UTC) is the same workflow. There is exactly one scheduled run on record (51323119309, 2026-12-23 11:39 UTC) and it was red for the same reason as main. Nothing reads or announces a red main or a red nightly. | `gh run list --workflow CI --event schedule` |
| Cause of the long red stretch: a cluster of **real layout regressions** from the Home and hub polish merges (legal footer and welcome card on short landscape screens), caught only by Playwright shards 2 to 4, plus one **time-dependent spec** (section 3, row 5) that went red every evening after 21:00 UTC. Fixed by #762, #786 and #789. | section 3 |

The blind spot is structural, not one bad spec: the PR gate cannot see what shards 2 to 4 see. Follow-ups F1 and F2 below.

## 2. Method and limits

* Window: the 120 most recent main CI runs (2026-12-22 03:47 UTC to 2026-12-24 01:33 UTC). Logs were read for the **43 failed runs** between
  2026-12-22 18:39 UTC and 2026-12-24 00:01 UTC (`--log-failed`, Playwright summary blocks and vitest `FAIL` lines parsed by script). The other 23 failed runs
  are earlier on 12-22 (before 18:39), were not read, and are not in the table. Cancelled runs carry no signal and are excluded.
* "Last 20 runs" for the flaky rule means the 20 most recent main runs that finished green or red (cancelled excluded): 2026-12-23 18:04 UTC to 2026-12-24 00:49 UTC. Because the
  red stretch produced a run every 10 to 30 minutes, that window covers only about 7 hours, so the table also gives counts over the last 40.
* Pass-on-retry = Playwright's "flaky" list (failed attempt 1, passed attempt 2). A hard failure failed both attempts.
* Green runs were not downloaded, so a test that flaked inside a green run (passed on retry) in the last 4 green runs is not counted. Not verified.
* Dates are the run's `createdAt` (UTC). The commit named is the head SHA of the first run in the window that showed the failure; it is the first *seen*, not
  proven first *caused* (runs are not one commit each when several merge close together).

## 3. Failure history

Cause classes: real defect, time-dependent, load-timing, order-dependence, environment, unknown.

| # | Spec or test | Runs: hard fail / flaky | First seen (UTC) and commit | Last seen | Pass on retry | Cause class | Status |
|---|---|---|---|---|---|---|---|
| 1 | `tight-screens-geometry` "Guided game, first card" at 667x375, 844x390, 932x430 | 31 / 0 each | 12-23 04:29, `16a49f9b` (#755 Home fits the viewport) | 12-23 21:03 | no | real defect (guided strip clearance) | fixed by #786 (`2e1bf611`) |
| 2 | `tight-screens-geometry` "Puzzle Rush hub" at 667x375, 844x390, 932x430 | 16-21 / 4-7 | 12-22 21:38, `faf1d581` (#729 quiet footer on the hubs) | 12-23 21:03 | partly | real defect (legal footer takes the room the controls need) | fixed by #786 |
| 3 | `tight-screens-geometry` "Daily Fritz hub" at 667x375, 844x390, 932x430 | 1-16 / 4-15 | 12-23 03:36, `aadb78e9` (#753 welcome card); first flaky 12-23 11:39 (nightly) | 12-23 20:35 | mostly (marginal by a few px) | real defect, marginal | fixed by #786; recurrence after it not verified (green runs not read) |
| 4 | `home-visual-conformance` (Home reachable at 5 sizes, approved Home 844x390 x2) and `home-native-first-game-layout` (12 cases) | 9-12 / 0 | 12-22 21:38 `faf1d581` and 12-23 03:36 `aadb78e9` | 12-23 15:34 | no | real defect: stale expectation after an intended Home layout change | fixed by #762 (`7ab61f3f`, "bring two Home e2e specs up to date") |
| 5 | `tournament-bracket-layout` "result screen at 1288x800" and "at 1440x900" | 6 / 0 | 12-22 20:55, `fc7e7c7d` | 12-23 21:04 | no (the retry runs at the same hour) | **time-dependent**: the harness schedules the next event 3 h after the wall clock, so after 21:00 UTC the value reads "Tomorrow" and wraps | fixed by #789 (clock pinned); the 21:04 UTC failure on 12-23 is the same bug before the merge |
| 6 | `touch-targets-menus` (one route per run: /daily-fritz x2, /multiplayer x2, /multiplayer/private x3 across two viewports, /social, /settings) | 0 / 8 runs (4 of the last 20) | 12-23 15:18, `a93b2204` | 12-23 19:14 | **yes**, always | load-timing: "no listed control was found" because the control had not rendered when the 800 ms fixed sleep ended | rewritten in this PR (waits for a listed control); see section 5 |
| 7 | `home-cold-load-requests` "cold signed-in Home makes no social requests" | 0 / 2 runs | 12-23 04:29, `16a49f9b` | 12-23 15:18 | yes | load-timing: two of the four expected requests (`/api/daily-fritz/today`, `/api/home/daily-summary`) were not issued within the fixed 1.5 s sleep | rewritten in this PR (polls for the expected requests); see section 5 |
| 8 | `web-rack-breakpoint` "native 932x430, 7 tiles: tile width ~102" (row count 2, expected 1) | 0 / 1 run | 12-23 19:10, `99ebe9be` | same | yes | unknown. Same run had the footer regression (rows 1-3) at the same viewport, so a link is plausible, but one occurrence proves nothing | watch; no change |
| 9 | `multiplayer-in-match-reconnect` A "refresh restores the same seated match" | 1 / 1 run | hard fail 12-22 18:39 `bd6fa0b1` (a docs commit); flaky 12-23 19:10 | 12-23 19:10 | once | environment / load-timing: "the multiplayer socket never connected (status still the '0 online' placeholder)" within 60 s | watch: 2 occurrences in 120 runs, 1 in the last 20, below the rule's threshold |
| 10 | `multiplayer-in-match-reconnect` C "both seats disconnect" | 1 / 0 | 12-23 19:10, `99ebe9be` | same | no (both attempts timed out at `helpers/multiplayerMatch.ts:237`) | environment / load-timing, same shard as row 9 | watch |
| 11 | `board-camera-ends` "alternating left and right" (policy B, 844x390) | 1 / 0 | 12-22 19:50, `e2f43688` (#710) | same | no | unknown; the spec already carries a 2026-12-18 quarantine history in its header | no change |
| 12 | server `tournamentTurnClockRaces`, `tournamentTurnClock` (3 tests) | 3 runs / n/a | 12-22 19:41 `ed9dbc11`; 19:54 `404dcfbe`; 12-23 03:36 `aadb78e9` | 12-23 03:43 | server shard retry is not configured | load-timing (real timers against a loaded runner) | fixed by #762 ("de-flake the tournament turn clock tests") |
| 13 | server `gameActionPersistRollback.integration` "mid-hand move" (`expected 7 to be less than or equal to 6`) | 1 | 12-23 19:14, `f126db3` (an unrelated docs/SEO commit) | same | n/a | order-dependence on random input: the deal is unseeded, and the assertion assumes the actor's hand cannot grow after a move (a forced draw can) | P2, see F6; not quarantined (a unit test is a deterministic gate) |
| 14 | server `ghostUnlockMarker` "warns once, at most once per 10 minutes" | 1 | 12-23 23:55, `bda50a08` | same | n/a | time-dependent: a fixed fake date compared with a real-clock module throttle | fixed by #790 |
| 15 | client `GhostSetupScreenUnlock` "a request that never answers falls back after 5 s" | 1 | 12-23 20:18, `f1f278e` | same | n/a | order-dependence on timers: fake-timer test needed `act` | fixed by #795 (`06fc205b`, merged) |
| 16 | nightly `schedule` run 51323119309 | 1 run | 12-23 11:39 | same | n/a | rows 2, 3, 4 above (shards 2, 3, 4) | resolved with them |

Other scheduled workflows (read-only `gh run list`):

* `Security posture` (weekly) has failed every week since 2026-11-16 in the job "Check cascade-delete completeness against prod" (environment: it needs production access). Not investigated further. F5.
* `Perf Budgets` failed once in the last 8 runs (`a0a08ab5`, "Tier 1 budgets", no result file written) and passed on the next push. Log tail only; cause not established. F7.
* `Rules property (nightly)` passed 6 of 6 (12-18 to 12-23). `Production smoke (nightly)` and `Daily Fritz Authority Soak` have no runs on record at all (not investigated: schedule disabled, or never reached). F4.

### Known suspects, answered

| Suspect | Answer |
|---|---|
| touch-targets-menus (different route per run) | row 6: pass-on-retry in 8 runs, load-timing, fixed in place |
| multiplayer-in-match-reconnect A / C | rows 9 and 10: socket-connect timeouts on the MP shard, 2 occurrences in 120 runs, watch |
| web-rack-breakpoint native 932x430 | row 8: 1 occurrence, unknown |
| home-cold-load-requests | row 7: load-timing, fixed in place |
| server gameActionPersistRollback.integration | row 13: 1 occurrence, unseeded random input |
| tight-screens-geometry history | rows 1 to 3: real layout regressions, then fixed; first three tests hard-failed for about 17 hours |
| GhostSetupScreenUnlock fake timers | row 15: #795 |
| #789 (21:00 UTC layout) and #790 (fake date vs real-clock throttle) | rows 5 and 14, both fixed |

## 4. The flaky rule applied

Rule (`CLAUDE.md`): a spec that fails attempt 1 and passes the retry, or fails with no related change, in at least 2 of the last 20 runs is quarantined
(`{ tag: '@quarantine' }`, an owner, a 7-day expiry). A deterministic gate (bundle ratchet, lint budget, type check, architecture, unit tests) is never quarantined.

| Spec | Last 20 | Last 40 | Meets the rule? | Decision |
|---|---|---|---|---|
| `touch-targets-menus` | 4 runs flaky | 8 runs flaky | **yes** | Not quarantined: the cause is understood (measures before the page has rendered a listed control) and fixed in this PR, with a 10x no-retry run (section 5). Quarantine is the fallback if it flakes again: tag `touch-targets-menus.spec.ts`, owner the lead, expiry 7 days from the tagging. The owner may prefer to quarantine first; that is a one-line change. |
| `home-cold-load-requests` | 0 | 2 | no (2 of 40, none in the last 20) | Fixed in place for the same reason (cause understood). |
| `multiplayer-in-match-reconnect` | 1 | 1 (plus 1 hard fail outside the window) | no | Watch. |
| `web-rack-breakpoint` | 1 | 1 | no | Watch. |
| `tight-screens-geometry`, `home-*`, `tournament-bracket-layout` | many | many | not applicable: a related change caused them (rows 1 to 5), so they are real failures and were fixed, not flakes | none |
| server and client unit tests (rows 12 to 15) | n/a | n/a | never quarantined (deterministic gate) | fixed in their own PRs |

No spec is newly quarantined by this PR, and `grep '@quarantine' client/e2e` finds no live tag on main today: the Playwright Quarantine job has nothing to run, and the three specs
whose headers mention an earlier quarantine (`board-camera-ends`, `private-lobby-short-landscape`, `tile-flight`) were rewritten and un-tagged.

## 5. What this PR changes

| Change | Why | Failing first? |
|---|---|---|
| `client/e2e/touch-targets-menus.spec.ts`: wait for a listed control to be visible before measuring | row 6 | The CI failures are the failing runs (51396263332 and others). Locally the spec passes, so the race itself was not reproduced; verified 10x with no retries after the change (section 7). |
| `client/e2e/home-cold-load-requests.spec.ts`: poll for the four expected requests instead of trusting a 1.5 s sleep | row 7 | same: CI failures 51247442953 and 51366826688; 10x after |
| `client/vite.config.ts`: under vitest, `TZ` defaults to UTC and `LC_ALL` to `en_US.UTF-8` (a value the caller exports wins) | scan rows S1 to S3: a unit test must not depend on the machine's zone or language; CI is UTC and en-US already | Yes. `LANG=de_DE.UTF-8 npx vitest run` on the four tournament and lobby files: 9 failed, 49 passed on the old config; 58 passed on the new one. |
| `client/src/home/homeMomentum.test.ts`: instants built from local wall-clock parts | scan row S1 | Yes. `TZ=Pacific/Kiritimati`: 3 failed, 11 passed before; 14 passed after, also at Pacific/Pago_Pago, Pacific/Auckland, America/Los_Angeles and UTC. |
| `client/playwright.config.ts`: default `timezoneId: 'UTC'`, `locale: 'en-US'` (projects that set their own keep it) | scan row S6: browser time zone followed the laptop; CI is UTC and en-US already, so nothing changes there | No failing demonstration (no spec was found that fails only on a laptop zone). Hardening only; says so. |
| (dropped) live-event spec, fake backend, card-layout spec | I had rewritten these for scan rows S4 and S5; while this PR was open #794 (`1288fb1a`, tournament readiness audit) merged the same fixes (a pinned backend clock, three pinned clocks for the card layout, a whole-minute start). The merge kept #794's version of all three files. | n/a |
| `.github/workflows/ci.yml` job `tournament-e2e`; `client/scripts/ciGate.mjs` `NON_BLOCKING_JOBS`; `client/package.json` `e2e:tournament`; `docs/ops/tournament-launch-qa.md` | owner ruling: run the six tournament journeys nightly, not in CI Gate | Yes: `ciGate.test.ts` failed ("lists every other job of ci.yml in the gate's needs", "knows exactly the jobs ci.yml defines") with the job added and passed once it was named non-blocking. |

### The nightly tournament job

* Job `tournament-e2e` ("Tournament E2E journeys (nightly, non-blocking)") in the CI workflow, `if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'`:
  it never runs on a push or a pull request, and `ci-gate` does not list it. The gate test enforces both.
* Steps: checkout, Node 24, `npm ci`, build game-core and review-engine, install Chromium, `npm run e2e:tournament` in `client`. No secrets: the journeys use the fake
  tournament backend (`client/e2e/tournament-backend`, port 3277) and the client dev server on port 5277, no game server and no Supabase.
* A red journey turns this job red on the nightly run and nothing else. Failure artifacts upload for 7 days.
* Locally: `npm run e2e:tournament --prefix client` (45 tests in 6 files); one spec: `npm run e2e:tournament --prefix client -- e2e/tournament-e2e-smoke.spec.ts`.
  See `docs/ops/tournament-launch-qa.md`.
* The changed-spec 10x repeat on a PR runs without `TOURNAMENT_E2E`, so it lists zero tests for these six specs and passes with `--pass-with-no-tests`. These journeys were
  never exercised by any CI job before this PR.
* `actionlint` is not installed here. The workflow parses with js-yaml (job present, `if`, steps), and the gate test reads it. The job has not run on GitHub.

## 6. Wall-clock, time zone, locale and order scan

Method: static grep of client e2e, client vitest, server vitest and packages for `Date.now`, `new Date`, `performance.now`, `toLocale*`, `Intl`, fixed 2026-12-* and
2027-* literals, fake-timer use, hard-coded ports and module state; then a **dynamic sweep** of the 163 client and 237 server test files that touch dates or locales, run (a) on the real clock, (b) with
the clock moved to 2027-07-01 09:59:30 UTC and `TZ=Pacific/Kiritimati` (UTC+14), (c) with the clock at 2027-03-14 01:59:30 UTC, `TZ=Pacific/Pago_Pago` (UTC-11) and `LC_ALL=de_DE.UTF-8`. The moved clock is a
scratch `Date` wrapper that keeps ticking (not committed). `--maxWorkers=3`, touched-file lists only.

Sweep results (client baseline, real clock, UTC: 1830 tests; one file failed, see S8):

| Run | Tests | Failed | Files |
|---|---|---|---|
| (a) real clock, UTC | 1830 | 2 (one file, S8) | `journeyStageCompletionRecords.test.tsx` |
| (b) 2027-07-01, Kiritimati | 1830 | 3 | `homeMomentum.test.ts` |
| (c) 2027-03-14, Pago Pago, de_DE | 1830 | 12 | `homeMomentum.test.ts`, `privateMatchLobbyViewModel.test.ts`, `TournamentHubInfo.test.tsx`, `TournamentHubScreen.test.tsx`, `tournamentHubCopy.test.ts` |
| server (a) real clock, Los Angeles | 2252 | 0 | none |
| server (b) as (b) above | 2252 | 1 | `eventLoopLagMonitor.test.ts` "watchdog thread detects a stall" (S15) |
| server (c) as (c) above | 2252 | 1 | same file |

| Id | file:line | Risk | Fix |
|---|---|---|---|
| S1 | `client/src/home/homeMomentum.test.ts` (fixtures at `2026-07-10T08:00:00Z`, `09:00Z`, `10:00Z` against `NOW` 12:00Z) | Time zone. The code compares the **local** calendar day; at UTC+12 and later, and at UTC-10 and earlier, 08:00Z and 12:00Z are different days, so 3 tests fail on a laptop in Auckland or Honolulu. Passes in CI (UTC). | Fixed: instants from local parts. Demonstrated failing then passing (section 5). |
| S2 | `client/src/multiplayer/privateMatchLobbyViewModel.test.ts` (`1,500`) | Locale. The view model formats with the default locale (correct for a player); the test expects en-US. Fails with a German or French system language. | Fixed by the config default. |
| S3 | `client/src/tournament/TournamentHubInfo.test.tsx`, `TournamentHubScreen.test.tsx`, `tournamentHubCopy.test.ts` (expected "8:00 PM EDT", "5:00 PM PDT") | Locale. 8 tests fail when the default locale uses a 24-hour clock. | Fixed by #794 (`Intl.DateTimeFormat` pinned in `src/test/setup.ts`) and by the config default here. |
| S4 | `client/e2e/tournament-e2e-card-layout.spec.ts` (`startsInMin: 300 / 480` against the real clock) | Wall clock. "Today" versus "Tomorrow" depends on the hour. Same class as #789. | Fixed by #794 (pinned clocks). |
| S5 | `client/e2e/tournament-e2e-live-event.spec.ts:15-28` | Wall clock. Expected time from a second `Date.now()` disagreed with the card when a minute boundary fell between. | Fixed by #794 (whole-minute pinned start). |
| S6 | `client/playwright.config.ts` (no `timezoneId` / `locale`; the default `chromium` project follows the machine) | Time zone and locale on a laptop differ from CI. | Hardened: UTC and en-US defaults. |
| S7 | `client/e2e/tournament-bracket-layout.spec.ts:175-176` (`2026-12-23T12:00:00Z`, `22:30:00Z` with `page.clock.setFixedTime`) | A fixed literal near today, but pinned with `setFixedTime` and a pinned zone, so it never meets the real clock. Left as is: changing the literal would make the changed-spec repeat run every viewport and clock 10x for no gain. | none |
| S8 | `client/src/journey/journeyStageCompletionRecords.test.tsx` | Order or load dependence: failed in the 163-file concurrent sweep on the real clock (2 tests: "the unmodified fixture IS creditable", "a won lesson attempt with no proof") and **passes alone** (32 of 32). It passes in CI. Not reproduced under CI conditions; possibly the shared game-core build in this worktree layout. | Not fixed. F3. |
| S9 | `server/src/multiplayer/gameActionPersistRollback.integration.test.ts:355-361` | Order dependence on random input (CI row 13). | Not fixed. F6. |
| S10 | the 20 test files that fake time with fixed past or near dates (`registerHealthRoutes.test.ts` 2026-12-22, `DailyFritzLeaderboardRoute.test.tsx` 2026-12-05, `dailyFritzHubViewModel.test.ts` 2026-11-01, `useHomeCommandCenter.test.tsx`, `journeyAttempts.test.ts`, the scheduled-tournament files with 2026-05 and 2026-10 dates) | A fixed past date is not a bomb **when the clock is faked** (fake timers or `vi.setSystemTime` pin it): none of these compares against the real clock. The one that looked like a countdown, `registerHealthRoutes.test.ts:59` (`'2027-09-01'`, "healthy: about 1 year out"), is assessed against an injected `getPacificDateKey: () => TODAY`, so it does not drift. | none |
| S11 | literal `2026-12-*` / `2027-*` dates **not** under a fake clock (`dailyFritz*`, `ghostUnlockMarker`, `api.requests`, `dailyStreak`, `dailyFritzNewcomerVerifierReplay` and others) | They are data (run dates, timestamps passed in), not compared with now; the sweep (b) with the clock 6 months ahead confirms it: only `homeMomentum` failed, and that was the zone. | none |
| S12 | `client/e2e/*` loops `while (Date.now() < deadline)` and `performance.now()` stability probes | Relative waits, no calendar dependence. Their risk is load, not time of day. | none |
| S13 | hard-coded ports | Server tests listen on port 0. E2E uses 3001 (game server), 5173 (client dev), 5277 and 3277 (tournament), 5233 and 5244 (reachability, visual); each is owned by one config, and `reuseExistingServer` is off for the tournament, reachability and visual projects. A second local Playwright run on the same port reuses the first (known, in memory). Postgres integration tests use 55432-55449 and are opt-in. | none |
| S14 | module-level state | `useFakeTimers` appears in 145 test files and every one but `journeyRivalRecord.recording.test.ts` also calls `useRealTimers`; that file replaces `Date` itself (`let clock`), reviewed, no leak found. Vitest runs files in isolated workers. The server config runs one fork for all files (`singleFork`), so a leaked fake timer or env var would cross files there; none was found by the sweep, but the audit of env mutation in server tests was not exhaustive. | none |
| S15 | `server/src/platform/health/eventLoopLagMonitor.test.ts` "watchdog thread detects a stall while the main thread is still blocked" | Failed in both moved-clock server runs and passes on the real clock. It compares a timestamp taken on the main thread with one taken by a watchdog **worker thread**; my scratch wrapper moves `Date` on the main thread only, so this is an artifact of the sweep, not a defect (a real clock moves every thread). | none |

## 7. Verification of this PR's own changes

All on the merged tree (this branch plus origin/main at `d49e00a2`), `--maxWorkers=3` or Playwright `--workers=1`, under the shared heavy-run lock.

| Check | Result |
|---|---|
| `touch-targets-menus.spec.ts` 10x, `--retries=0`, after the change | **180 passed**. My first version of the change (wait on the first matching element) failed 20 of 180: two routes (`/social` native, `/daily-fritz/leaderboard` phone) have a hidden element first in DOM order. It was replaced by a wait for any visible listed control before it was committed. |
| `home-cold-load-requests.spec.ts` 10x, `--retries=0` | 10 passed |
| `npm run e2e:tournament` (six specs, `TOURNAMENT_E2E=1`) | 45 passed in 1.7 min, no retries |
| `ciGate.test.ts` | 39 passed (failed first, section 5) |
| Locale and zone sweep after the fixes: `TZ=Pacific/Pago_Pago LANG=de_DE.UTF-8`, clock 2027-03-14 01:59:30 UTC, then `TZ=Pacific/Kiritimati`, clock 2027-07-01; the `src/tournament` folder, `homeMomentum`, `privateMatchLobbyViewModel`, `ciGate` | 333 passed (30 files) |
| `npx tsc -b --noEmit`, `tsc -p tsconfig.e2e.json --noEmit` | clean |
| `eslint` (main config `--max-warnings 50` and `.eslintrc.hooks.json --max-warnings 0`) on `homeMomentum.test.ts` | clean |
| `npm run check:architecture`, `check:css-ratchet`, `check:e2e-sleep-ratchet` | certified locally (INV-06b skipped in a worktree, as documented); css OK; sleeps 123 in 32 files (not raised) |

Not run here: the full client and server suites (CI runs them), the CI-equivalent bundle build (no `src` runtime file changed; `homeMomentum.test.ts` is a test), stylelint (no CSS touched).

## 8. Follow-ups (priority per `docs/LAUNCH_V1.md` triage)

| Id | Item | Class | Why |
|---|---|---|---|
| F1 | Make a red main impossible to miss: a failing push or nightly run on main should notify (Slack, email or a GitHub issue opened by a small job) and `docs/LEAD_STATE.md` should show main's status at the top of every session. | **P1** (under a day, in scope: protects every launch fix) | 27 hours red, 61 runs, merges continued. |
| F2 | Decide whether shards 2 to 4 (or a layout-focused subset: `tight-screens-geometry`, `home-*`) should run on PRs that touch `client/src/**/*.css` or hub screens. Today the PR gate cannot see layout regressions on short landscape screens. | **P1**, owner decision (CI minutes against blind spot) | rows 1 to 4. |
| F3 | `journeyStageCompletionRecords.test.tsx` failed in a concurrent local sweep and passes alone; find whether it depends on test order or on the game-core build. | P2 (does not fail in CI) | S8. |
| F4 | `Production smoke (nightly)` and `Daily Fritz Authority Soak` have no run on record. Confirm whether their schedules are live. | P2 (P1 if the smoke is part of the launch gate) | section 3. |
| F5 | `Security posture` has failed weekly since 2026-11-16 (job needs production access). Either supply what it needs (owner action) or stop it failing a scheduled run. | P2 | section 3. |
| F6 | `gameActionPersistRollback.integration` step 4: seed the deal or assert on the board, not on the actor's hand size. | P2 (1 failure in 120) | S9. |
| F7 | `Perf Budgets` Tier 1 failed once on `a0a08ab5` with no result file; read the log if it recurs. | P2 | section 3. |
| F8 | `multiplayer-in-match-reconnect` A and C: two socket-connect timeouts on the MP shard. If a third appears in the last 20 runs, quarantine per the rule. | P2 (watch) | rows 9, 10. |
| F9 | Read the first nightly `tournament-e2e` run on GitHub; if a journey fails there it is a finding, not a regression of this PR. | P1 follow-up (first nightly after merge) | section 5. |

## 9. Not verified

* The nightly job has not run on GitHub; the workflow was checked by parsing and by the gate test only (no `actionlint` here).
* Green runs' logs were not read, so flakes that passed on retry inside green runs are not counted, and the state of rows 3 and 6 after their fixes is unknown beyond the last four green runs' conclusions.
* The 23 earlier failed runs on 2026-12-22 and anything before 2026-12-22 03:47 UTC.
* The time-zone and locale sweeps covered the files that mention dates or locales (163 client, 237 server), not the whole suites.
* The `playwright.config.ts` zone and locale default has no failing demonstration (no spec was found that fails only on a laptop zone), and the two time-of-day rewrites of `touch-targets-menus` and `home-cold-load-requests` were verified passing 10x but their original race was not reproduced locally (it needs a slow runner).
* Cause of the `web-rack-breakpoint` and `board-camera-ends` single failures, and of the single `Perf Budgets` failure.
