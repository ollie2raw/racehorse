# LEAD STATE (read this first; every lead run updates it before it reports)

Owner actions: see `docs/OWNER_ACTIONS.md` (one page, exact clicks).

Last updated: 2026-12-22 evening (run W: #750 totals live, #753 welcome in CI). **Rule for every future run: read this file first, update the sections below before the final report, merge the update under the docs rule.** Keep it short; history lives in `docs/LAUNCH_STATUS.md`.

## Product in three lines
Racehorse is a premium, competitive dominoes game: race the Fritz bot to 60, ranked multiplayer, a Daily Fritz challenge and Puzzle Rush, free to play (solo needs no account).
Web at playracehorse.com (Vercel), game server on Render, data on Supabase; an iOS app wraps the web client (Capacitor).
Launch gate is `docs/LAUNCH_V1.md`; device pass starts 2027-01-11, code freeze 2027-01-15.

## Production now
| What | Value | Checked |
|---|---|---|
| Server release | `cd020f24` (#750 Today totals, checked again 2026-12-22 evening: liveRooms 0, health 200, daily 401, ghost progress 401; includes #745, #731, #727, #710). `liveRooms` 0, `/healthz` `/ready` `/health` 200, daily endpoint 401; `GET /api/daily-fritz/today-totals` answers 200 with integers only (4 sets finished at 18:21 PST, percent and skunks null under 10 scored sets) | 2026-12-22 18:21 PST |
| Live web client | `cd020f24` (#750) at 18:21 PST; the hub line renders signed out ("Today: 4 sets finished" at 375x667, checked on production). Commit `a3ba4249` (docs #751) hit a Vercel deploy rate limit ("retry in 24 hours"), harmless: docs only | 2026-12-22 18:21 PST |
| `/health` liveRooms | 0 | 2026-12-22 10:24 PST |
| Daily Fritz flag `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` | ON, stays on (rollback does not freeze players: `docs/ops/daily-fritz-transactional-rollback.md`) | owner ruling |

How to check without credentials: `curl https://racehorse.onrender.com/health` (release, liveRooms), `/healthz`, `/ready`, `/api/daily-fritz/today` must answer 401 signed out; the live client embeds its commit hash in `https://playracehorse.com/assets/index-*.js`.

## Open pull requests (WIP limit: 5 after each run)
Update this table from `gh pr list --state open`.
| PR | What | Tier | State |
|---|---|---|---|
| #676 | synthetic production health check | A | HELD until the owner adds the four secrets |

- **#753 merged (2026-12-22):** new-account welcome card (one next step, dismissible once per account, device-local flag; "Not now" is the 44 px default button). One labelled BASELINE commit (+685 B) because CI measured just over tolerance.
- **#755 merged (2026-12-22, `16a49f9b`):** Home fits the viewport without scrolling at 1280x800, 1440x900, 844x390, 667x375, with and without the welcome card; footer removed from signed-in Home only (legal reachable via account menu, Settings, "Legal and support"; signed-out Home and hubs keep it); footer waits for auth to finish loading. Portrait 375x667 and 320x568 still scroll (stacked cards exceed the screen); signed-out landscape hides the sign-in note; landscape welcome card is one row with the kicker visually hidden; daily-card floor 104 px when a welcome or first-game card shows. Lessons: geometry specs must be run under a wide fallback font (CI fonts are wider than local; Verdana reproduces it); gate a footer on auth loading, not just identity; a PR opened before another lands in the same slot needs the other's state in its spec.
- **#745 merged (2026-12-22 17:10 PST, lead-approved Tier C, at liveRooms 0):** Daily Fritz sets count toward the ghost unlock via `GET /api/ghost/unlock-progress`; flag `GHOST_UNLOCK_DAILY_FRITZ` OFF everywhere and stays off until the marker (#747) is applied and a Daily-only ghost device check passes. Rollback: the flag was never on, so merging changed nothing for players; revert #745 if needed.

The merge train #702 merged on 2026-12-22 (commit `37ba1a51`); its 12 constituents (#692 #675 #674 #679 #680 #681 #682 #698 #699 #683 #687 #689) are closed. #708 (Playwright diet) merged.

Closed 2026-12-22, branches kept: #688 (`test/quickmatch-play-moves`), #694 (`ci/loadtest-hosted-target`), #697 (`fix/leaveroom-clip`), #690 (`proposal/guided-board-tile-size`), #695 (`wip/owner-journey-dec11`).

## Parked, with the reason
- Closed, branches kept: #695 (owner's own unreviewed Journey work, not wired into the app), #690 (needs the device pass), #688/#694/#697 (measurement, staging and the Leave Room fix are cut from scope). #676: starts a 15-minute scheduled run that would refill the CI queue; also needs owner secrets. #678: needs the #681 migration applied first (an unapplied function only logs a warning, but the owner asked to wait).
- Polish branches `wip/compact`, `wip/guided`, `wip/leaveroom`, `wip/dispfix2`, `wip/healthfix2`: partial work saved, not scheduled.
- Backups (never delete): `backup/owner-wip-from-main-checkout`, `~/Documents/racehorse-backups/`.

## Owner blockers (date first asked)
Full list with exact steps and what each unblocks: `docs/OWNER_ACTIONS.md` (in dependency order). Open now: Apple enrolment (long pole; verification blocked the evening of 2026-12-22, owner retries 2026-12-23); iOS legal values; Render plan and memory, then the S1 decision; Supabase backups (Pro or `pg_dump`, needs the DB password, owner only); #676 secrets; moderation live check; share-card wording flag; ghost unlock question (do warm-up sets count) and whether to build it before the freeze; backup-table drops (ramp tables now, the #681 table after one deletion check); staging measurement yes/no; native share sheet on the first Xcode build; branch protection (optional); OG art regenerate if Puzzle Rush figures change (the art says 15 puzzles, 2:00).

## Standing rulings (do not re-ask)
- **Ramp takes the migration route before launch** (lead reviews, owner applies, never auto-applied). **Guided-tile backstop merges;** its real cause is checked on the device pass. **Smoke list tuned by the lead from timings** (`client/e2e/pr-smoke.txt`).
- **Merge on substantive green:** if every real job passes and only the join or CI Gate summary job is pending, merge. The em dash in the funnel copy stays. The Daily Puzzles card below the fold at 375x667 is fine for launch. A merge train is the default way to land a reviewed backlog (merge at liveRooms 0 when its CI Gate is green; close constituents with a link).
- Main has no branch protection; merge by hand, never `--auto`. Tier A merges when green; Tier B after a non-author review; Tier C only as approved by the owner in a run prompt. Docs-only and CI-config PRs merge without the full gate. Server merges and deploys only when public `/health` shows `liveRooms` 0.
- No paid runners. Fritz Record stays solo-only. Daily Fritz rollback: no code fix before launch, docs are the fix. Neutral label for a whole match after a profile-lookup failure is accepted for launch (follow-up: retry once mid-match). A blank `HEALTH_PROBE_CACHE_MS` falls back to the default.
- #698/#699 merge without pre-screenshots; the lead verifies live after deploy.
- Never commit in the main checkout (it is only for the owner); never touch `guided-to-second-game` or `~/Documents/racehorse-backups/`. Confirm you are in a worktree before committing (`CLAUDE.md`).

- **Ghost rulings (2026-12-22):** Daily Fritz counts toward the own-ghost unlock (Tier C, design only so far: `docs/audits/ghost-unlock-daily-fritz-design-2026-12-22.md`); it counts, it does not train the ghost; unlocks are grandfathered and never re-lock. Featured ghost row shows the name only (no tier word).
- **Lessons:** (1) #724 dropped the server build from the PR smoke job and broke every PR's e2e for about 20 minutes: that build also produced the review-engine package build (fixed by #728). Before removing a CI step, list everything it produces. (2) A stacked PR conflicts once its base lands as a squash (#730 after #729): merge main into the stacked branch, resolve the baseline file by taking main's and re-measuring. (3) A client test must not import server source: it drags Node types into the client typecheck (#731); pin a shared table on both sides with fixtures.
- **Follow-ups queued (Tier C or later, not started):** flaky `server/src/scheduledTournament/tournamentTurnClock.test.ts` (3 failures in 2 unrelated PRs, 2 different tests; investigate, then quarantine or fix); ranked wait screen clock starts at search start while the server window uses `joinedAtMs` kept across a requeue (cosmetic); ghost screen shows 'Checking your ghost…' forever if the profile never loads; Daily Fritz warm-up sets: owner answers pending in the ghost design doc (do warm-up sets count).

- **Ghost build ruled (2026-12-22):** warm-up sets count toward the own-ghost unlock; build the Daily Fritz count before the freeze, next run, per `docs/audits/ghost-unlock-daily-fritz-design-2026-12-22.md` (Tier C: derived count, flag `GHOST_UNLOCK_DAILY_FRITZ`, owner reads before merge).
- **Share art coupling:** `client/public/dailypuzzleHOMEBG.png` says "15 puzzles. Two minutes. Beat the clock." These are the live Puzzle Rush hub figures (15 puzzles, 120 s base clock, verified 2026-12-22). If either changes, regenerate with `cd client && node scripts/generate-og-images.mjs dailypuzzleHOMEBG.png` (needs network fonts) and update the script string.
- **Lessons (more):** (4) Deleting a stylesheet or module: grep the e2e harnesses and tooling folders too, not just `client/src` (#741: ten harness files imported the deleted pill CSS; the tripwire test now scans them). (5) A geometry check can pass locally and fail on CI because the CI runner's fallback fonts are wider: give text a layout that fits whatever font renders (#737 shortens the copyright under 420 px). (6) Auto-mode refused one baseline commit until the owner authorised editing `bundle-ratchet-baseline.json` explicitly: keep the owner's approval for a baseline in the run prompt.
- **Merged-today note:** 70 PRs merged on 2026-12-22 by GitHub's UTC count (#639 to #740 range), plus #741, #742, #743, #744 after it. Open now: #676 (held) and #745 (Tier C, owner).
- **Turning-point review (2026-12-23 design, `docs/audits/turning-point-review-design-2026-12-23.md`):** Solo already has `pivotalTurnSelector` (costliest decisions); a true swing metric needs a per-ply value series in the review contract (Tier C, not before launch). Daily Fritz needs the hand-records migration `2026-11-02_daily_fritz_hand_records.sql` applied plus `DF_HAND_RECORDS_ENABLED` and `REVIEW_SWEEP_ENABLED` on, then a client-only 'your costliest move' card (Tier B, 1 to 1.5 days). P2 under LAUNCH_V1. Owner questions: are those flags/migration on in production; is 'your costliest move' acceptable wording; wait until after launch.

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
| 2026-12-22, run N (this) | 3 / 4 | #678 (account deletion anonymises old logs), #716 (Profile best finish/margin labels, Puzzle Rush refetch on sign-in) | pending deploy of #716; server `4a998aad` live; gate wall clock this run not measured (runs were queued behind each other) |
| 2026-12-22, run O (this) | 5 / 4 | none new (#710 in CI) | none new. Gate wall clock on the smoke gate: #678 10.9 min, #716 10.7 and 11.4 min, #710 6.2 and 10.9 min; long pole = Playwright smoke job (5 to 6.4 min of run, including npm ci and the game-core and server builds) plus 3 to 5 min of runner queue wait (a run is about 22 jobs on the 20-job limit). Candidate trims (not done): drop the server build from the PR smoke job, cache `node_modules` |
| 2026-12-22, run P (this) | 5 / 2 | #710 (Daily Fritz newcomer ramp, server half; migration applied by the owner earlier) | pending deploy: first three Daily Fritz sets for a new account use Standard Fritz on the same deals, a game-1 skunk no longer ends the set, warm-up sets stay off the ranked board but count for streaks; verify with a fresh account after the deploy |
| 2026-12-22, run Q (this) | 11 / 2 before cancels | #724 (gate trim: no server build and cached node_modules in the PR smoke job), #723 | server `e2f43688` live: first three Daily Fritz sets for a new account use Standard Fritz (verify with a fresh account); gate wall clock before the trim 10.7 to 11.4 min (long pole: the smoke job 5 to 6.4 min plus 3 to 5 min queue); after-trim figure pending the next PR runs |

| 2026-12-22, run R (this) | 0 to 3 queued / 0 to 4 running | #722 (Daily Fritz share preview), #726 (hub skeletons), #727 (hub previews the newcomer tier + warm-up copy), #728 (CI fix for #724), #729 (footers), #730 (About/FAQ on Support), #731 (queue wait screen shows the server's real search windows), #732 (ghost unlock copy, no diagnostics text), #733 (ghost design doc), #734 (ghost label and loading state) | on main: share text preview, skeletons instead of full-screen loaders, honest Daily hub tier before the first set, footer with legal links, About/FAQ, true search-window copy. Gate numbers after the #728 fix: wall clock 6.3 to 11.7 min (outlier 16.3 with a flaky spec of its own), smoke job 4.3 to 7.0 min (before: 10.7 to 11.4 and 5.1 to 6.4); first-job queue 0.3 to 0.8 min |

| 2026-12-22, run S (this) | 0 to 7 queued / 0 to 4 running | #729 (footers), #730 (About and FAQ), #731 (true search windows on the queue wait screen), #732 (ghost unlock copy), #733 (ghost design), #734 (ghost label, loading state), #735 (names, dead cards), #736, #737 (one-line footer), #738 (Soon tab and empty head-to-head gone on web), #739 (copy username, share invite link), #740 (Puzzle Rush share art), #741 (dormant UI deleted, bundle -3.9 kB), #743 (launch-readiness refresh) | live on web: one-line legal footer and About/FAQ, honest ranked wait copy, ghost screen says what counts, Puzzle Rush and The Lab names, no dead-end cards, invite link. Gate numbers after #728: wall clock 6.3 to 11.7 min, smoke job 4.3 to 7.0 min |

| 2026-12-22, run T (this) | 0 to 7 queued / 0 to 4 running | #742 (return to an invited profile after sign-in), #744 | live: #741 and #742 (c3e93ba9). Server `53f499ea`. Ghost-count build open as #745 (Tier C, flag off) |

| 2026-12-22, run U (this) | 0 / 1 | #745 (ghost count, flag off), #746 | nothing visible: the flag is off. #747 migration draft open |

| 2026-12-22, run V (this) | 0 / 1 | #747 (marker migration file, not applied), #749 (Apple retry note) | nothing visible. #750 and #751 in CI |

| 2026-12-22, run W | 0 / 0 to 1 | #750 (Today in Daily Fritz), #751 (turning-point design doc), #752 | live: the Today totals line (rulings: 10-set threshold hides percent and skunks, guests count, hidden in short landscape). #753 in CI |

| 2026-12-22, run X (this) | 0 / 0 to 1 | #753 (welcome card), #755 (Home fits the viewport, no footer on signed-in Home) | live after deploy: new accounts see one next step on Home; Home no longer scrolls on desktop or landscape. Wide-font CI failures fixed once (button rows and streak label wrap) |
