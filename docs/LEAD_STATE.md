# LEAD STATE (read this first; every lead run updates it before it reports)

Last updated: 2026-12-22 (run G: funnel PR opened, train still waiting on its last jobs). **Rule for every future run: read this file first, update the sections below before the final report, merge the update under the docs rule.** Keep it short; history lives in `docs/LAUNCH_STATUS.md`.

## Product in three lines
Racehorse is a premium, competitive dominoes game: race the Fritz bot to 60, ranked multiplayer, a Daily Fritz challenge and Puzzle Rush, free to play (solo needs no account).
Web at playracehorse.com (Vercel), game server on Render, data on Supabase; an iOS app wraps the web client (Capacitor).
Launch gate is `docs/LAUNCH_V1.md`; device pass starts 2027-01-11, code freeze 2027-01-15.

## Production now
| What | Value | Checked |
|---|---|---|
| Server release | `d53413d7` (main's commit #684; the last code change in it is a load-test script, the last behaviour change is `3f8b0251`) | 2026-12-22 10:16 PST |
| Live web client | `5987f34a` (docs-only commits after it do not change the bundle) | 2026-12-22 |
| `/health` liveRooms | 0 | 2026-12-22 10:16 PST |
| Daily Fritz flag `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` | ON, stays on (rollback does not freeze players: `docs/ops/daily-fritz-transactional-rollback.md`) | owner ruling |

How to check without credentials: `curl https://racehorse.onrender.com/health` (release, liveRooms), `/healthz`, `/ready`, `/api/daily-fritz/today` must answer 401 signed out; the live client embeds its commit hash in `https://playracehorse.com/assets/index-*.js`.

## Open pull requests (WIP limit: 5 after each run)
Update this table from `gh pr list --state open`.
| PR | What | Tier | State |
|---|---|---|---|
| #702 | the merge train: 12 reviewed PRs (#692 #675 #674 #679 #680 #681 #682 #698 #699 #683 #687 #689) + one BASELINE commit | C | fast-gate CI: 23 of 24 jobs done, none failed; last read only the Playwright E2E join was pending, CI Gate not yet reported. Merge at liveRooms 0 when CI Gate is green, then close the 12 constituents |
| #706 | signed-out homepage funnel | B | CI pending (8 jobs listed at last read); merge when green |
| #676 | synthetic production health check | A | HELD until the Actions queue clears and the owner adds the secrets |
| #678 | account deletion calls the anonymise function | C | open until the owner applies the #681 migration |
| the 12 constituents | superseded by #702 | | open until #702 merges (their CI was cancelled on purpose) |

PR #706 (`feat/home-funnel`, head `5e4443ff`, Tier B, reviewed by the lead, CI pending; owner pre-approved merge when green): signed-out homepage funnel (hero line, permanent "New here? Play the guided match" entry, Daily Puzzles says "Sign in to play" signed out); tests, 90/90 e2e repeats, +0.4 kB JS; PR body draft in `docs/polish-audit/fixes/home-funnel/PR_BODY.md`. Merge when its CI Gate is green (client only, no liveRooms check).

Closed 2026-12-22, branches kept: #688 (`test/quickmatch-play-moves`), #694 (`ci/loadtest-hosted-target`), #697 (`fix/leaveroom-clip`), #690 (`proposal/guided-board-tile-size`), #695 (`wip/owner-journey-dec11`).

## Parked, with the reason
- Closed, branches kept: #695 (owner's own unreviewed Journey work, not wired into the app), #690 (needs the device pass), #688/#694/#697 (measurement, staging and the Leave Room fix are cut from scope). #676: starts a 15-minute scheduled run that would refill the CI queue; also needs owner secrets. #678: needs the #681 migration applied first (an unapplied function only logs a warning, but the owner asked to wait).
- Polish branches `wip/compact`, `wip/guided`, `wip/leaveroom`, `wip/dispfix2`, `wip/healthfix2`: partial work saved, not scheduled.
- Backups (never delete): `backup/owner-wip-from-main-checkout`, `~/Documents/racehorse-backups/`.

## Owner blockers (date first asked)
| Ask | First asked |
|---|---|
| Apple Developer enrolment started (long pole for the iOS build) | 2026-12-21 |
| GitHub branch protection requiring CI Gate + allow auto-merge (owner ruled to merge by hand instead; still off) | 2026-12-21 |
| Render plan and memory (the 800-player test peaked at 625 MiB resident; read the plan's limit) | 2026-12-21 / 2026-12-22 |
| S1 (`LIVE_SESSION_LOG_ENTRIES`) enable decision | 2026-12-21 |
| Moderation live check with two test accounts; iOS legal values (`client/.env.ios`) | 2026-12-21 |
| Apply the #681 migration (read-only before query, batch SQL, after query, undo in `docs/ops/anonymise-deleted-player-owner-steps.md`); then #678 can merge | 2026-12-22 |
| Synthetic check: create the test account, add four secrets (`docs/ops/synthetic-health-check-owner-steps.md`) | 2026-12-22 |
| Share-card wording A/B/C and when to turn the flag on | 2026-12-22 |
| Staging measurement: do it or not (`docs/ops/staging-measurement-plan.md`) | 2026-12-22 |
| #695 (Dec 11 Journey work): keep, finish or drop | 2026-12-22 |
| The 14 px rule gap on the lobby "You" marker (11 px, zoomed scene) | 2026-12-22 |

## Standing rulings (do not re-ask)
- Main has no branch protection; merge by hand, never `--auto`. Tier A merges when green; Tier B after a non-author review; Tier C only as approved by the owner in a run prompt. Docs-only and CI-config PRs merge without the full gate. Server merges and deploys only when public `/health` shows `liveRooms` 0.
- No paid runners. Fritz Record stays solo-only. Daily Fritz rollback: no code fix before launch, docs are the fix. Neutral label for a whole match after a profile-lookup failure is accepted for launch (follow-up: retry once mid-match). A blank `HEALTH_PROBE_CACHE_MS` falls back to the default.
- #698/#699 merge without pre-screenshots; the lead verifies live after deploy.
- Never commit in the main checkout (it is only for the owner); never touch `guided-to-second-game` or `~/Documents/racehorse-backups/`. Confirm you are in a worktree before committing (`CLAUDE.md`).

## Workflow rules (permanent)
60 to 90 minute runs with one outcome; at most one subagent; no polling, monitors or waits over 10 minutes (park the item, list it as pending); report pending instead of waiting; worktrees only; WIP limit 5 open PRs after a run; one merge train instead of many small CI runs; failing test first; independent non-author review for Tier B and C; docs move with the code; update this file in the same run.

## CI at a glance
Pull requests run the **fast gate** (`docs/ci-fast-gate.md`: lint and typecheck, client and server unit tests, build, one Playwright shard, changed-spec repeat). The full suite (all shards, soak, mobile reachability, migrations, review-engine, quarantine, perf) runs on main, nightly (04:23 UTC) and manual dispatch: **a red main run is stop-the-line.** WebKit preflight is nightly and manual. A push to a PR branch cancels that branch's older CI run.

## Metrics
| Date | Actions queue (queued / running) | PRs merged | Player-visible shipped |
|---|---|---|---|
| 2026-12-22, run A | 80 / 3 at peak | #663 #664 #669 to #673 #665 #686 #691 #685 | polish of copy under the mascots (#665); how-to-play text size (#666, earlier) |
| 2026-12-22, run B | 55 / 2 | #677 | none (server hardening) |
| 2026-12-22, run C | 52 to 38 / 1 to 5 | #696 #700 #684 #693 | none (CI and docs) |
| 2026-12-22, run D (this) | 28 / 5 after cancels | #701 (fast gate), the train (pending) | pending: the train carries the rating, Puzzle Rush copy and tournament time-zone fixes |
| 2026-12-22, run E (this) | 17 / 1 | #703; closed #688 #694 #697 | pending in #702 (not yet on main): one rating everywhere (header, profile, history), Puzzle Rush rules and goal copy, tournament cards at 977 px and time zones on event times, display names from the verified profile, Daily Fritz leaderboard names for 350+ finishers, and the server hardening PRs |
| 2026-12-22, run F (this) | 16 / 2 before, 0 / 1 after the priority lane | #704 docs; closed #690 #695 | pending in #702 (train CI nearly done): rating unified, Puzzle Rush copy, tournament cards and time zones, display names, Daily Fritz leaderboard for 350+ finishers; ready on branch `feat/home-funnel`: signed-out homepage funnel |
| 2026-12-22, run G (this) | 3 / 1 | docs only (#706 opened; train pending) | pending: everything in #702 and the funnel (#706) |
