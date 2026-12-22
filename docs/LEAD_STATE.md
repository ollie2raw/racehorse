# LEAD STATE (read this first; every lead run updates it before it reports)

Owner actions: see `docs/OWNER_ACTIONS.md` (one page, exact clicks).

Last updated: 2026-12-22 (run L: funnel and analysis/guided merged; ramp implemented as a draft; #716 open). **Rule for every future run: read this file first, update the sections below before the final report, merge the update under the docs rule.** Keep it short; history lives in `docs/LAUNCH_STATUS.md`.

## Product in three lines
Racehorse is a premium, competitive dominoes game: race the Fritz bot to 60, ranked multiplayer, a Daily Fritz challenge and Puzzle Rush, free to play (solo needs no account).
Web at playracehorse.com (Vercel), game server on Render, data on Supabase; an iOS app wraps the web client (Capacitor).
Launch gate is `docs/LAUNCH_V1.md`; device pass starts 2027-01-11, code freeze 2027-01-15.

## Production now
| What | Value | Checked |
|---|---|---|
| Server release | `37ba1a51` (the merge train; Render deployed it, uptime 138 s at 10:24 PST) | 2026-12-22 |
| Live web client | `0e6a9132` at 10:57 PST (the funnel `259ab9bd` and analysis/guided `f6a08ef3` merged ~10:56; their Vercel deploy had not landed: re-check the bundle hash) | 2026-12-22 |
| `/health` liveRooms | 0 | 2026-12-22 10:24 PST |
| Daily Fritz flag `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` | ON, stays on (rollback does not freeze players: `docs/ops/daily-fritz-transactional-rollback.md`) | owner ruling |

How to check without credentials: `curl https://racehorse.onrender.com/health` (release, liveRooms), `/healthz`, `/ready`, `/api/daily-fritz/today` must answer 401 signed out; the live client embeds its commit hash in `https://playracehorse.com/assets/index-*.js`.

## Open pull requests (WIP limit: 5 after each run)
Update this table from `gh pr list --state open`.
| PR | What | Tier | State |
|---|---|---|---|
| #676 | synthetic production health check | A | HELD until the Actions queue clears and the owner adds the secrets |
| #678 | account deletion calls the anonymise function (before and after the auth delete) | C | UNBLOCKED: the owner applied the #681 migration on 2026-12-22 (backup table `room_match_logs_backup_pre681`, 124 rows; backfill 8 then 0). Branch needs main merged and a fresh CI run; merge when substantively green at liveRooms 0, then verify production |
| branch `fix/profile-daily-best-rush-refetch` (no PR yet: WIP is at 5) | (1) Profile Daily Fritz Best finish now = today's placement from the same read as the Home card (keeps the better of it and an earlier value), Best margin = best over ANY completed set (a lost set gives a negative number, not a dash); (2) Puzzle Rush hub re-reads its stats when the auth user changes (sign-in), no reload | B | tests failing first, passing (identity + puzzleRush: 36 files, 227 tests; `tsc -b` clean); open the PR when #706 or #711 merges; needs a non-author review; found by the lead's live verification 2026-12-22 |
| #710 (draft) | Daily Fritz newcomer ramp, MIGRATION ROUTE, implemented (head `5e4d7b15`): migration + rollback (file only), start route decides once and pins a Standard variant challenge, skunk exception in the SQL finalize guard and server resolution, leaderboard excludes warm-up sets, flag read with fallback if the migration is missing, verifier replay test (verifier untouched) | C | lead-reviewed (no blockers); DRAFT; owner steps in `docs/ops/daily-fritz-newcomer-ramp-owner-steps.md`: backup, BEFORE query, apply migration, AFTER query, then merge the server at liveRooms 0, confirm flag, verify with a fresh account; the lead merges only after the owner has applied the migration | **MIGRATION APPLIED 2026-12-22 by the owner** (backups 750/750 and 145/145; AFTER row identical on counts): the server half (#710) is the next merge, at liveRooms 0, then verify with a fresh account.
| #716 | Profile Daily Fritz Best finish (today's placement) and Best margin (any completed set); Puzzle Rush hub re-reads stats on sign-in | B | opened; independent review requested; merge when substantively green |

The merge train #702 merged on 2026-12-22 (commit `37ba1a51`); its 12 constituents (#692 #675 #674 #679 #680 #681 #682 #698 #699 #683 #687 #689) are closed. #708 (Playwright diet) merged.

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
| ~~Apply the #681 migration~~ DONE 2026-12-22 (owner) | 2026-12-22 |
| Synthetic check: create the test account, add four secrets (`docs/ops/synthetic-health-check-owner-steps.md`) | 2026-12-22 |
| Share-card wording A/B/C and when to turn the flag on | 2026-12-22 |
| Staging measurement: do it or not (`docs/ops/staging-measurement-plan.md`) | 2026-12-22 |
| #695 (Dec 11 Journey work): keep, finish or drop | 2026-12-22 |
| The 14 px rule gap on the lobby "You" marker (11 px, zoomed scene) | 2026-12-22 |

## Standing rulings (do not re-ask)
- **Ramp takes the migration route before launch** (lead reviews, owner applies, never auto-applied). **Guided-tile backstop merges;** its real cause is checked on the device pass. **Smoke list tuned by the lead from timings** (`client/e2e/pr-smoke.txt`).
- **Merge on substantive green:** if every real job passes and only the join or CI Gate summary job is pending, merge. The em dash in the funnel copy stays. The Daily Puzzles card below the fold at 375x667 is fine for launch. A merge train is the default way to land a reviewed backlog (merge at liveRooms 0 when its CI Gate is green; close constituents with a link).
- Main has no branch protection; merge by hand, never `--auto`. Tier A merges when green; Tier B after a non-author review; Tier C only as approved by the owner in a run prompt. Docs-only and CI-config PRs merge without the full gate. Server merges and deploys only when public `/health` shows `liveRooms` 0.
- No paid runners. Fritz Record stays solo-only. Daily Fritz rollback: no code fix before launch, docs are the fix. Neutral label for a whole match after a profile-lookup failure is accepted for launch (follow-up: retry once mid-match). A blank `HEALTH_PROBE_CACHE_MS` falls back to the default.
- #698/#699 merge without pre-screenshots; the lead verifies live after deploy.
- Never commit in the main checkout (it is only for the owner); never touch `guided-to-second-game` or `~/Documents/racehorse-backups/`. Confirm you are in a worktree before committing (`CLAUDE.md`).

## Workflow rules (permanent)
60 to 90 minute runs with one outcome; at most one subagent; no polling, monitors or waits over 10 minutes (park the item, list it as pending); report pending instead of waiting; worktrees only; WIP limit 5 open PRs after a run; one merge train instead of many small CI runs; failing test first; independent non-author review for Tier B and C; docs move with the code; update this file in the same run.

## CI at a glance
Pull requests run the **fast gate** (`docs/ci-fast-gate.md`: lint and typecheck, client and server unit tests, build, a Playwright core-flow smoke list from `client/e2e/pr-smoke.txt`, changed-spec repeat; the e2e join job is no longer a gate input). The full suite (all shards, soak, mobile reachability, migrations, review-engine, quarantine, perf) runs on main, nightly (04:23 UTC) and manual dispatch: **a red main run is stop-the-line.** WebKit preflight is nightly and manual. A push to a PR branch cancels that branch's older CI run.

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
| 2026-12-22, run H (this) | 6 / 4 | #702 (train: 12 PRs), #708 (Playwright diet), #707; closed the 12 constituents | rating unified everywhere, Puzzle Rush rules and goal copy, tournament cards at 977 px plus time zones, display names from the verified profile, leaderboard names for 350+ finishers, server hardening (server live at `37ba1a51`; the web client deploy was still pending). Gate wall clock before the diet: 18.6 min (4.8 min queued; Playwright shard 1 longest at 11.4 min); after-diet figure pending the first PR run |
| 2026-12-22, run I (this) | 13 queued / 4 running at the start | none merged yet (funnel #706 and #711 in CI) | confirmed live: the train (rating, Puzzle Rush copy, tournament cards and zones, display names, leaderboard fix); gate timing on the smoke gate: pending a PR run that started after #708 |
| 2026-12-22, run J (this) | 4 / 1 after cancelling stale runs | #713 (owner actions page), #712; #706 and #711 re-running after CI fixes (one flaky repeat; one bundle baseline) | nothing new on main; live client confirmed at the train; smoke-gate wall clock: pending the #706/#711 runs (created 18:37 and 18:38 UTC) |
| 2026-12-22, run K (this) | 4 / 1 | none (CI-bound: #706 and #711 re-running, only Playwright shard 1 pending at 10:46 PST) | pending: two bugs found by the lead's live check, fixed on branch `fix/profile-daily-best-rush-refetch` (Profile Daily Fritz best finish and best margin; Puzzle Rush hub refetch on sign-in) |
| 2026-12-22, run L (this) | 4 / 1 | #706 (funnel), #711 (analysis never stalls; guided tile backstop + reason line) | pending deploy: signed-out homepage hero and permanent guided-match entry, honest Daily Puzzles label, review card no longer stalls on 'paused while games are live', Play Move always explains itself. Smoke-gate wall clock measured: #711 8.7 min, #706 10.5 min (its run included a 90-run repeat of its own new spec); long pole = the Playwright smoke job (5 to 6 min) plus 2 to 3 min of queue wait |
| 2026-12-22, run M (this) | | owner applied the #681 migration in production (8 deleted accounts anonymised) | database change, not a code deploy: old match logs of deleted players now read 'Deleted player'; the account-deletion route (#678) still to merge |
| 2026-12-22, run N | 5 / 2 | owner applied the ramp migration in production | database only; no player-visible change until the #710 server code deploys |
