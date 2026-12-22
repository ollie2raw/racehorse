# Launch-day runbook (owner edition)

Written 2026-12-21 for the owner. Plain language. Every claim cites a file in this repo. Anything I could not check is marked
**UNVERIFIED** (not checked against the live dashboards) or **UNMEASURED** (no measurement exists). Steps only you can do are marked **OWNER**.
Nothing in this file changes a setting. Tier A, docs only.

Rule of thumb: if a row says "restarts the service", every live game is interrupted for a few seconds (section 2).

## 1. Every switch, in one table

How to flip, by place:
- **Render** (server): Render dashboard, click the service (racehorse), left menu **Environment**, add or edit the variable, **Save**.
  **Saving restarts the service** (`docs/S1_ENABLE_AND_ROLLBACK.md`, Enable step 1). To turn off: delete the variable or set `false`.
  Exact menu labels are **UNVERIFIED** (I cannot see your dashboard).
- **Vercel** (website): Vercel, the project, **Settings**, **Environment Variables**, set it for **Production**, then **Redeploy**. The variable is
  baked in at build time (`docs/ops/flag-runbook-and-b1-two-device-test.md` section 3). To turn off: delete it, redeploy.
- **iOS app**: values live in `client/.env.ios` (not in git); changing one needs a new app build and a new App Store build
  (`client/.env.ios.example`).
- **Spelling matters**: some switches turn on only for the exact text `true`; some turn off only for the exact text `false`. `TOURNAMENTS_ENABLED=1`
  is quietly OFF; `IDLE_FORFEIT_ENABLED=0` is quietly still ON (`server/src/envSchema.ts` header). Always type `true` or `false`.

"Default" means the value when nothing is set. Prod state is **UNVERIFIED** unless a row says otherwise: only the owner can read Render.
Public `/health` shows a few of them (`reviewSweep`, `reviewBoundedExact`, `reviewCutHonesty`, `liveSessionLogEntries`;
`server/src/platform/health/registerHealthRoutes.ts` lines 128-146).

| Area | Switch (where) | What it does | Safe default | Watch after flipping | Rollback | Source |
|---|---|---|---|---|---|---|
| Live matches | `LIVE_SESSION_LOG_ENTRIES` (Render) | S1: saves each move as a small entry instead of the whole room row. Database bytes fell 82-83% in local tests | off (prod `/health` showed `false` on 2026-12-21) | Render memory (+300 MiB at 1,600 simulated players), errors named in section 3 of `docs/S1_ENABLE_AND_ROLLBACK.md`, Supabase request size and CPU | Section 3, row S1 | envSchema.ts; S1_ENABLE_AND_ROLLBACK.md |
| Live matches | `MP_HAND_BOUNDARY_FAST` (Render) | Faster start of the next hand in private rooms | off | Players stuck between hands; a `hand:ready` resend | Unset, save | envSchema.ts |
| Live matches | `IDLE_FORFEIT_ENABLED` (Render) | Quick Match: warn at 2:00, forfeit at 3:00 of no move | ON unless exactly `false` | Forfeit complaints | Not needed; `false` turns it OFF at once (kill switch) | envSchema.ts |
| Live matches | `ROOM_RETENTION_REAPER_ENABLED`, `TERMINAL_COMPLETION_RECOVERY_ENABLED`, `GHOST_DEFERRED_DRAIN_ENABLED` (Render) | Background cleanup and recovery jobs | ON unless exactly `false`. Do not touch on launch day | Warnings in Render logs | `false` turns one off. Last one needs `2026-10-15_ghost_precontract_deferral.sql` | envSchema.ts; server-feature-flags.md |
| Live matches | `COMMAND_MATCH_ID_REQUIRED` (Render) | Game commands must carry a match id | off. Prod state **UNVERIFIED** | Rejected actions | Unset | envSchema.ts |
| Live matches | `MP_RECORDS_ENABLED` (Render) | Saves finished multiplayer games to both players' Games list. Needs `2026-11-02_game_records_multiplayer.sql` first | off; prod **UNVERIFIED** (not on `/health`) | Games list fills; no persistence warnings | Unset, save | envSchema.ts; LAUNCH_STATUS.md row O12 |
| Live matches | `ENABLE_SPECTATOR_MODE` (Render), `VITE_ENABLE_SPECTATOR_MODE` (Vercel) | Spectating. Feature unfinished | off. Keep off | none | Unset | server-feature-flags.md; client/src/config/spectatorModeFeature.ts |
| Live matches | `PROTOCOL_VERSION_MODE` (Render) | Old-client check at connect: `report` (count only), `enforce` (refuse old clients), `off` | `report`. Never `enforce` on launch day | Players refused at connect | Set `report` | envSchema.ts |
| Live matches | `REQUEST_VALIDATION_MODE` (Render) | Request body checks: `shadow`, `enforce`, `off` | `shadow` | Rejected requests | Set `shadow` | envSchema.ts |
| Live matches | `ENV_VALIDATION_MODE` (Render) | Boot check of settings: `warn`, `enforce` (refuse to boot on a bad value), `off` | `warn`. `enforce` can stop the server starting | Boot log warnings | Set `warn` | envSchema.ts |
| Live matches | `LIMIT_*_MAX`, `LIMIT_FAILED_ROOM_LOOKUPS_*`, `AUTH_UPSTREAM_*`, `ROOM_CLEANUP_GRACE_MS`, `EVENT_LOOP_*_MS` (Render) | Per-minute rate limits, login-check limits, loop-lag thresholds | Code defaults. Do not change at launch | `rate_limited` acks; loop-lag alerts | Delete the variable | envSchema.ts |
| Live matches | `SOFT_GAME_INVARIANTS` (Render) | Logs game-state corruption instead of blocking | off. The post-deploy smoke test fails if it is `true` | n/a | Unset | server-feature-flags.md; smoke-test.yml |
| Live matches | `VITE_ENABLE_HAND_READY_RETRY` (Vercel, iOS) | Client resends a refused `hand:ready` with backoff | off. Not yet run on two devices | Players stuck between hands | Delete, redeploy (iOS: rebuild) | flag-runbook-and-b1-two-device-test.md; client/src/config/handReadyRetryFeature.ts |
| Live matches | `VITE_BOARD_CAMERA_POLICY` (Vercel) | Board camera experiment (`comfort`) | unset (`full`) | Board looks wrong | Delete, redeploy | client/src/config/boardCameraPolicy.ts |
| Daily Fritz | `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` (Render) | Daily Fritz saves through the verified transaction path | **ON in prod** (owner confirmed; LAUNCH_STATUS.md). Leave on | `/ready` shows the authority check; Daily Fritz leaderboard | **Rehearsed 2026-12-22 (`docs/ops/daily-fritz-transactional-rollback.md`): turning it OFF does NOT freeze players.** Players mid-attempt finish on the old write path (they are not refused); finished players are unchanged; the leaderboard is ranked with version 1 until the flag is back on, so the order can change while it is off. Use only by the rule in that document, and set it back to `true` as soon as the cause is fixed | envSchema.ts; server-feature-flags.md; LAUNCH_STATUS.md |
| Daily Fritz | `DF_HAND_RECORDS_ENABLED` (Render) | Keeps each verified hand so a finished game can be reviewed. Needs `2026-11-02_daily_fritz_hand_records.sql` first | off; prod **UNVERIFIED** | Writes are logged at most once a minute if they fail | Unset, save (failures never reach the player) | envSchema.ts; docs/daily-fritz-review-design.md |
| Daily Fritz | `ENABLE_STARTUP_FRITZ_WARMUP` (Render) | Warms the engine at boot | off | Boot CPU | Unset | server-feature-flags.md |
| Daily Fritz | `ENABLE_REQUEST_PUZZLE_GENERATION` (Render) | Lets a request generate puzzles (expensive) | off. Keep off | CPU | Unset | server-feature-flags.md |
| Daily Fritz | `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` (Vercel, iOS) | Quick Match "Play Fritz instead (unrated)" offer; can never write a rating | off. Wait for the 2027-01-11 phone pass | Offer shown after 8 to 20 s | Delete, redeploy | client/.env.ios.example; OWNER_CHECKLIST_2026-12-21.md |
| Daily Fritz | `VITE_FRITZ_NODE_BUDGET` (Vercel) | Fritz searches by node count (`1`) instead of time. Out of v1 | unset | Fritz strength | Delete, redeploy | client/src/modules/fritz/searchBudget.ts; LAUNCH_V1.md OUT list |
| Review | `REVIEW_SWEEP_ENABLED` (Render) | The review job. **The kill switch** from the September outages. Off: players see "Review unavailable" | **ON in prod** (`/health` `reviewSweep:true`, 2026-12-21) | `/health` `reviewSweepStatus`, CPU, loop lag | Set `false`, save | envSchema.ts; registerHealthRoutes.ts; LAUNCH_STATUS.md |
| Review | `REVIEW_BOUNDED_EXACT_ENABLED` (Render) | Faster bounded review search | **ON in prod** (`reviewBoundedExact:true`) | Review times | Set `false` | envSchema.ts; LAUNCH_STATUS.md |
| Review | `REVIEW_CUT_HONESTY_ENABLED` (Render) | Honest labels on a cut-short review | off; `/health` `reviewCutHonesty` | Review labels | Unset | envSchema.ts; registerHealthRoutes.ts |
| Review | `REVIEW_YIELD_TO_LIVE_PLAY_ENABLED` (Render) | Review pauses while games are live | ON unless exactly `false`. Keep on | `/health` `reviewYield` | `false` turns OFF | envSchema.ts |
| Review | `REVIEW_YIELD_FIXES_ENABLED` (Render) | Two fixes to that pause | off; only on a quiet evening | `/health` `reviewYield.starvationSlices`, log `review decision held for live play` | Unset, save | flag-runbook-and-b1-two-device-test.md |
| Review | `REVIEW_CPU_BENCHMARK_ENABLED` (Render) | Boot CPU test of the review worker (diagnostic) | off | Boot CPU | Unset | envSchema.ts |
| Review | `REVIEW_WORKER_MAX_OLD_GEN_MB`, `REVIEW_COMPLETION_STORE`, `REVIEW_COMPLETION_REQUIRE_DURABLE`, `POST_GAME_REVIEW_COHORT_USER_IDS` (Render) | Worker memory ceiling (default 256), job store, staged cohort list | Defaults. `memory` store is for tests only | Review memory | Delete | envSchema.ts |
| Review | `VITE_ENABLE_REVIEW` (iOS build) | Shows Review and My games in the iOS app. Website unaffected | off until review is checked on a phone against production | App Review notes | Rebuild without it | client/.env.ios.example; client/src/config/reviewSurface.ts; LAUNCH_V1.md D3 |
| Tournaments | `TOURNAMENTS_ENABLED` (Render) | Tournaments on the server. Needs the migrations in the README | off | `docs/ops/tournament-launch/monitor-one-result.sql` before, during, after each event | Section 3, row Tournaments | envSchema.ts; tournament-launch/README.md |
| Tournaments | `VITE_ENABLE_TOURNAMENTS` (Vercel, iOS) | Shows the Tournament tab. Always false for iOS v1 | off | Tab visible; `/api/tournaments/upcoming` | Delete, redeploy | client/.env.ios.example; tournamentsFeature.ts |
| Tournaments | `FRITZ_CUP_ENABLED` (Render) | Fritz Cup card. Only after about 24 h of clean monitoring | off | Same | Unset | envSchema.ts; tournament-launch/launch-day-checklist.md section E |
| Tournaments | `TOURNAMENT_SCHEDULER_ENABLED` (Render) | Scheduler tick on this process. One instance only | ON (default). Keep instance count at 1 | Exactly one `lease acquired` log line | Do not turn off | envSchema.ts; server-feature-flags.md |
| Tournaments | `TOURNAMENT_TURN_TIMEOUT_MS`, `TOURNAMENT_MAX_MISSED_TURNS`, `TOURNAMENT_MATCH_CAP_MS`, `TOURNAMENT_ORCHESTRATOR_LEASE_TTL_MS` (Render) | Clocks and lease. Out-of-range values are ignored | Code defaults | n/a | Delete | envSchema.ts |
| Ratings and accounts | No dedicated rating kill switch found in `envSchema.ts` | Rated games run through Quick Match | n/a | `ranked_games` rows, rating history | See section 6 for the pending deletion switch | **UNVERIFIED (searched, none found)** |
| Ratings and accounts | `GUEST_CLEANUP_MODE` (Render) | Deletes guest accounts idle 30 days: `delete`, `report`, `off` | `delete` (default). Use `report` if unsure | Guest counts | Set `report` or `off` | envSchema.ts |
| Ratings and accounts | `VITE_ENABLE_GUEST_PLAY` (Vercel, iOS) | Guest play for Daily Fritz and Quick Match. Needs SQL, captcha, anonymous sign-in | off. Out of v1 | Leaderboards free of guests | Delete, redeploy | client/.env.ios.example; LAUNCH_V1.md OUT list |
| Ratings and accounts | `PROGRESS_SYNC_ENABLED` (Render) | Journey progress follows the account. Needs `2026-11-02_player_progress.sql` first | off; prod **UNVERIFIED** | Answers "not enabled" until SQL applied | Unset (table can stay) | envSchema.ts; docs/progress-sync.md |
| Analytics | `RUM_INGEST_ENABLED` (Render) | Accepts speed measurements | ON unless exactly `false` | `rum hourly summary` log line | `false` stops collection at once | docs/ops/rum-beacon.md |
| Analytics | `VITE_RUM_SAMPLE_RATE` (Vercel, iOS) | Share of page loads measured | 0.25 in a build. Privacy text says "about one in four" | n/a | `0`, redeploy | rum-beacon.md |
| Analytics | `RUM_SUPABASE_APPEND_ENABLED`, `RUM_RETENTION_ENABLED` (Render) | Store hourly totals in `public.rum_hourly`; keep the 12-month delete | off. Needs `2026-11-16_rum_hourly.sql` | Table rows | Set `RUM_RETENTION_ENABLED=true` BEFORE turning append off | rum-beacon.md |
| Analytics | `RUM_SUMMARY_TOKEN` (Render, secret) | Password to read `GET /api/rum/summary` | unset (endpoint answers 404) | n/a | Delete | envSchema.ts |
| Analytics | `SENTRY_DSN` (Render), `VITE_SENTRY_DSN` (Vercel, iOS) | Where errors are sent. One shared Sentry project | set (checked 2026-09-09) | Section 4 | Do not remove | PRE_LAUNCH_HARDENING.md 2.1; docs/ops/sentry-alerting-setup.md |
| Analytics | `VITE_POSTHOG_KEY`, `VITE_POSTHOG_HOST` (Vercel, iOS) | PostHog product analytics | **UNVERIFIED** in prod | n/a | Delete, redeploy | client/.env.ios.example |
| iOS build | `VITE_SERVER_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, five `VITE_LEGAL_*` (`client/.env.ios`) | Where the app talks and what the legal pages say. The build refuses non-production values | Production values only. Never a secret | n/a | Rebuild | client/.env.ios.example; docs/ops/ios-release-build.md |
| Platform | Render auto-deploy on push to `main` | Any server **or client** code change on `main` redeploys the server | on. No `render.yaml` | `/health` `release` changes | Render deploy history, restore previous deploy | live-game-restart-trace-2026-12-21.md section 4 |
| Platform | Render instance count | Must stay **1** (rooms live in memory; scheduler is a singleton) | 1 | n/a | n/a | tournament-launch/README.md gate 2 |
| Platform | Vercel deploy of `main` | Website redeploys. PR #639 (only `main` deploys) is open, not merged | **UNVERIFIED** | Vercel Deployments list | Vercel, Deployments, **Promote** the previous one | OWNER_CHECKLIST row 4 |
| Platform | GitHub: branch rule requiring **CI Gate**, **Allow auto-merge** | Stops a merge before CI finishes. Not set on 2026-12-21 | **OWNER** row 2 of the owner checklist | `gh api` protection shows CI Gate | n/a | OWNER_CHECKLIST_2026-12-21.md row 2; CLAUDE.md |
| Platform | UptimeRobot `/ping` monitor | Only thing keeping a free Render instance awake | active, 5 min | Monitor status | n/a | tournament-launch/README.md gate 1 |
| Platform | GitHub workflows: `smoke-test.yml` (every push to `main`), `security-posture.yml` (Mondays 09:00 UTC) | Post-deploy health check; weekly database security check | on | Actions tab | n/a | .github/workflows/ |

Developer-only switches (`DEBUG_MP`, `MP_DEBUG`, `MP_DRAW_AUDIT`, `MATCHMAKING_DEBUG`, `MATCHMAKING_DEV_MODE`, `MP_PRIVATE_CERT_MODE`,
`DAILY_FRITZ_MEMORY_STORE`, `DAILY_FRITZ_TEST_FIXTURES_ENABLED`, `E2E_*`, `RACEHORSE_ALLOW_PRODUCTION_SUPABASE`, `PSQL_BIN`, `TERMINAL_R1_*`):
none should be set in production. The server warns at boot if one is (`server/src/envSchema.ts`, `checkEnvironment`). Client debug switches
`VITE_DEBUG_*`, `VITE_FAIRNESS_LOG`, `VITE_E2E_*` are also not for production (`client/src`). Secrets (`SUPABASE_SERVICE_KEY`,
`ADMIN_SECRET`, `DAILY_PUZZLE_CRON_SECRET`, `GUEST_RECONNECT_SIGNING_KEY`) are never changed on launch day.

## 2. The deploy rule

**Merge or deploy server or client code only when production shows zero live rooms.**

Check, from any browser: `https://racehorse.onrender.com/health`. Find the block `reviewYield`. Both `liveRooms` and `liveRoomsNow` must be `0`.
(`liveRoomsNow` is counted fresh on each request; `liveRooms` is the last value the review job saw. Source:
`server/src/reviewCompletion/reviewLivePlayYield.ts`, `getReviewYieldStatus`.) Check again just before you press merge.

Why: every deploy sends the old server a stop signal; every live game freezes, the app shows "Server is updating. Reconnecting you to your match...",
and the game comes back from the database. Locally the break was about 2 seconds with state identical; on Render expect 5 to 20 seconds,
**UNMEASURED** there. Taps made in the first second after reconnecting can be refused ("Room not found."); the tile snaps back. Source:
`docs/audits/live-game-restart-trace-2026-12-21.md` sections 2 and 4. At 1,600 simulated players the re-join took up to 50 s
(`docs/CAPACITY_2026-12.md` section 5).

What deploys:
- Changes under `server/` or `client/` merged to `main` deploy Render (the server restarts) and Vercel (the website). A **client-only** change
  also restarts the game server (restart trace section 4). Docs-only merges do not deploy. Tests-only changes inside `server/` or `client/`:
  **UNVERIFIED**, treat them as deploys.
- Saving any Render environment variable restarts the service. The same rule applies.
- Never deploy during a tournament window, 18:00 to 19:00 and 21:00 to 22:00 Eastern (`docs/ops/tournament-launch/README.md`, "Restarts and deploys").

If it is not 0: wait and check again. A game ends within minutes in normal play; do not merge while any room is live. If a fix is urgent (a
launch-blocking bug), the lead decides, and accepts that live players reconnect. After any deploy, once the last merge of a batch lands, check
`/healthz`, `/ready`, `/health` (all 200) and that `release` in `/health` shows the new commit (CLAUDE.md, "Health checks once per batch").

## 3. Rollback paths (one per risky change)

| Change | Undo | Notes |
|---|---|---|
| **S1** on (`LIVE_SESSION_LOG_ENTRIES`) | Render, Environment: delete the variable or set `false`, Save (restarts). Do NOT delete rows from `room_live_session_entries` by hand. If the service will not start, Render deploy history, restore previous deploy | Full steps and triggers: `docs/S1_ENABLE_AND_ROLLBACK.md`. Roll back at once if: memory above 80% of the limit; `persist_room_live_session` errors above a few a minute; players report a game that did not resume; ack errors that do not fade after 60 s. Enable only with no tournament in the next hour |
| **E2** (review jobs cascade on account deletion) | Run the Undo SQL at the end of `docs/ops/e2-owner-steps.md` in the Supabase SQL editor (restores `SET NULL`; deleted rows are not restored). File: `supabase/rollbacks/2026-12-17_review_completion_jobs_user_cascade.sql` | Applied and verified in prod 2026-12-21. Undoing it makes the weekly Security posture check flag the table again. Normal state is applied: do not undo without a reason |
| **Tournaments** on | Between events only: unset `TOURNAMENTS_ENABLED` in Render and save; unset `VITE_ENABLE_TOURNAMENTS` in Vercel and redeploy (with only the server flag off, the hub shows "not available") | During an event wait for it to end first; turning it off mid-event strands matches. The schedule migration is forward-only (`docs/ops/tournament-launch/launch-day-checklist.md`, Rollback). Server on, client off is safe; the reverse is not |
| **Fritz Cup** | Unset `FRITZ_CUP_ENABLED`, save | Same wait-for-event rule |
| **DF hand records** | Unset `DF_HAND_RECORDS_ENABLED`, save | Failures cannot reach the player (design doc) |
| **DF transactional commands** | No written rollback. Ask the lead before touching | Owner confirmed it is on in prod |
| **Review sweep** | `REVIEW_SWEEP_ENABLED=false`, save. Players then see "Review unavailable"; games are unaffected | Born of the 09-30 and 10-01 outages. Also `REVIEW_BOUNDED_EXACT_ENABLED=false` for the bounded path |
| **Review yield fixes** | Unset `REVIEW_YIELD_FIXES_ENABLED`, save | `docs/ops/flag-runbook-and-b1-two-device-test.md` |
| **Games list** | Unset `MP_RECORDS_ENABLED`, save | Table stays |
| **RUM** | `RUM_INGEST_ENABLED=false` on Render (instant) and `VITE_RUM_SAMPLE_RATE=0` on Vercel then redeploy | Set `RUM_RETENTION_ENABLED=true` before turning append off (`docs/ops/rum-beacon.md`) |
| **Any client flag** (Vercel) | Delete the variable, redeploy (about 2 minutes) | iOS needs a rebuild and a new submission; an installed app keeps its old values |
| **A bad server deploy** | Render, the service, **Events** or **Deploys**, pick the previous deploy, Rollback or Redeploy (**UNVERIFIED** labels). Same zero-live-rooms rule, unless the site is down | S1 doc, Rollback step 4 |
| **A bad website deploy** | Vercel, Deployments, previous one, Promote to Production | **UNVERIFIED** labels |

## 4. What to watch on launch day

Thresholds below are taken only from measured runs. **All measurements are on one Apple M2 laptop with a local database (not Render, not
Supabase), with other work running on it, so latency tails are upper-biased** (`docs/CAPACITY_2026-12.md` sections 1 and 6). Treat them as
"where trouble starts", not guarantees.

Signal by signal:
- **Live rooms (`/health` `reviewYield.liveRooms`).** Read it before every deploy. No threshold; section 2.
- **Render memory.** Measured server memory (`tsx`, not the compiled build): 194 MiB at 50 players, 563 at 800, 765 at 1,600
  (CAPACITY section 2). With S1 on at 1,600 it rose to about 950 MiB; at 800 it fell to 405 versus 492 (section 11). Your instance size is
  **UNVERIFIED**; the Free plan is 512 MiB (S1 doc, "Before enabling" 2). The compiled build fitting 512 MiB is **UNMEASURED** (CAPACITY
  section 2). Rule used in the S1 doc: act above 80% of the limit.
- **Render CPU.** Measured server CPU: 7% of one core at 50 players, 40% at 800 (p95 71%), 81% at 1,600 (p95 124%) (section 2). A Render vCPU versus the M2 is
  **UNMEASURED**. On the Free plan (0.1 CPU) lag showed at about 4 live human matches (tournament-launch/README.md gate 1).
- **Event-loop lag.** Warning at 500 ms, alert at 2,000 ms, stall watchdog at 5,000 ms are the code's defaults (`envSchema.ts`). Measured worst 30 s window: 210 ms at 800 players,
  2,058 ms at 1,600 without S1 (section 2).
- **Ack errors** (move acks refused or slow). Measured move ack p99: 111 ms at 800, 2,377 ms at 1,600 in phase 0 (S1 off).
  After a restart expect a short burst of "Room not found." and "Player seat not found for socket."; measured 5 to 16 and 8 to 27 at 1,600 (restart trace section 3);
  with S1 on 17 to 32 and 26 to 151, all within about 40 s (S1 doc, Enable step 2). Trouble: bursts that do not die down after 60 s.
- **Supabase request size and CPU.** Local measure: one complete 30-point game sends about 11.5 MB to the database with S1 off; S1 cuts
  bytes 82-83% and Postgres CPU about half (CAPACITY sections 4, 10, 11). On hosted Supabase latency, pool behaviour and limits are
  **UNMEASURED**. Look in Supabase for API request size and database CPU falling after S1; no numeric alarm level exists.
- **Sentry.** Plan: free, 5,000 errors a month, no card on file, so events past the quota are dropped (`docs/ops/sentry-alerting-setup.md`).
  The server's own volume guard drops a signature after 20 events in a minute. 5,000 a month is about 160 a day (arithmetic, not a measurement).
  Check Issues for anything new at error level.
- **Tournament health.** During events, paste `docs/ops/tournament-launch/monitor-one-result.sql` into the SQL editor every 10 to 15 minutes in the first week:
  every row should read OK or INFO (`launch-day-checklist.md` C11).
- **Render logs.** The server writes one `resource usage` line an hour (Supabase bytes by caller, CPU, RSS, heap) (`docs/RENDER_SUPABASE_LAUNCH_READINESS.md`). Log retention on
  your plan: **UNVERIFIED**.

Measured limits and the first breaking point (S1 off, the state production was in on 2026-12-21; CAPACITY sections 2, 3, 5):
| Players | What happened | First thing to break |
|---|---|---|
| 50 to 400 | Acks p99 under 30 ms; server 7-22% of a core | Nothing near a limit |
| 800 | Acks p99 111 ms; server 40%; restart re-join p95 4.8 s | The room-save write path (building and sending the full room row on every move) |
| 1,600 | Acks p95 1.4 s; 321 failed saves; 17 players told "Move couldn't be saved"; loop stalls up to 2 s; restart re-join p95 24.5 s, max 50 s | The database write path (the save queue); not server CPU |
| above 1,600 | **UNMEASURED** (3,200 not attempted) | |

With S1 on (later, quiet-window runs, section 11) 1,600 players did not degrade locally: ack p95 4.4 and 7.2 ms. Memory is the cost. Hosted behaviour is **UNMEASURED**.
Real launch-day load will be a handful of games, far below these levels; the tournament README says Free-plan lag showed at about 4 live human matches.
The player counts you will actually see (concurrent players) are **UNMEASURED** for production.

## 5. OWNER phone-alert checklist

Why: Sentry cannot tell you the server is down, because a dead server reports nothing
(`docs/RENDER_SUPABASE_LAUNCH_READINESS.md`, reachability gap 3). Alerts are one person's email today (gap 2).

1. **OWNER: uptime alert on `/healthz`.** Service: UptimeRobot (already used; `/ping` monitor exists). Add a second **HTTP** monitor on
   `https://racehorse.onrender.com/healthz`, interval 5 minutes (the free-plan floor, `docs/ops/hosting-cost-plan.md` section 9). `/healthz` answers 503 when the database probe fails,
   so it catches "up but cannot reach the database" (`registerHealthRoutes.ts`). Keep the `/ping` monitor too: it keeps a free instance awake. Alert contact: you.
   Whether UptimeRobot's free plan sends SMS or phone push is **UNVERIFIED**; install its phone app and enable push, and test it once.
2. **OWNER: also monitor `/ready`** (same site). It also triggers the daily-puzzle-generation alert, which only evaluates when `/ready` is hit (PRE_LAUNCH_HARDENING.md 2.3).
3. **OWNER: Sentry on your phone.** Alert rules exist: new or regressed issue at level error emails the `#racehorse` team (30-minute throttle), and three rules email you directly:
   move-log verification repeat, tournament winner conflict, tournament invariant violation (`docs/ops/sentry-alerting-setup.md`). Still open there: the moderation
   "New player report" rule (owner-checklist-db-and-moderation.md). Install the Sentry app and sign in, or forward the email to a phone that makes noise.
   **Decide** whether to add a second recipient: one person asleep sees nothing.
4. **OWNER: Render notifications.** In the Render dashboard, open account or workspace settings, Notifications, and switch on failed deploys and service
   down or crash alerts, sent to email and Slack if you use it. Exact menu names and options: **UNVERIFIED**.
5. **OWNER: Supabase notifications.** In the Supabase dashboard check project notifications and usage or billing emails. Exact options: **UNVERIFIED**.
   Daily backups and a restore drill are owner-checklist items 7 (`OWNER_CHECKLIST_2026-12-21.md`).
6. **OWNER: GitHub.** Make sure failure emails for Actions are on (the post-deploy smoke test runs on every push to `main`; `.github/workflows/smoke-test.yml`).

**What a 3 a.m. alert means.**
- UptimeRobot says `/healthz` is down: the game server is not answering, or Supabase is unreachable. Games and saves may fail (what exactly breaks is UNVERIFIED). A free Render instance that crashed
  stays down until the next monitor hit (readiness doc).
- Sentry error email: something threw in the app or server. One issue is usually not an emergency; a flood is.
**First two checks, in this order:**
1. Open `https://racehorse.onrender.com/healthz`. `{"status":"ok","db":"ok"}` means the server and database are fine and it is probably a one-off. `503` with `"db":"error"` and `"code":"db_unavailable"` (no error text is public; the detail is in the server logs and Sentry) means Supabase
   (check the Supabase status page and project). No answer at all means the server: go to step 2. A cold start on Free can take tens of seconds, so retry once after a minute
   (`docs/agent-skills/deployment-health.md`).
2. Render dashboard, the service, **Logs** and **Events**: was there a deploy, a crash, or an out-of-memory restart just before? If a recent deploy caused it, roll back (section 3). If memory
   is climbing and S1 is on, roll S1 back. If review work is the load, set `REVIEW_SWEEP_ENABLED=false`.
Do not run SQL, change plans or pay for anything at 3 a.m. Anything not in section 3: leave it and tell the lead in the morning.

## 6. Flags added by open pull requests (add when merged)

| Flag | State | What to add when it merges |
|---|---|---|
| `RATE_WIN_VS_DELETED_PLAYER` (rating of the opponent when a player deletes their account mid-match) | **NOT LIVE.** Open Tier C pull request #663 (not merged, needs owner approval). When merged: on unless exactly `false`; `false` restores today's behaviour (the opponent's win goes unrated). Registered in `server/src/envSchema.ts` and `docs/server-feature-flags.md` in that PR | A row in section 1 (area: ratings and accounts), flip in Render > Environment (saving restarts the service), watch the forfeit-rating warnings in the server log, rollback = set `false` |
| `VITE_DAILY_FRITZ_SHARE_CARD` (spoiler-free Daily Fritz share wording) | **MERGED 2026-12-22 (#660), OFF by default.** Build-time client flag: unset keeps today's text; `a`, `b` or `c` picks one of three wordings (samples in the PR). Changing it needs a new website build in Vercel (and a new iOS build), not a Render restart. Nothing is sent to a server | Move this row into section 1 (area: Daily Fritz); rollback = unset the variable and redeploy the website; watch: nothing server-side changes, only the text a player copies or shares |
| `VITE_NATIVE_SHARE_SHEET` (iOS share sheet through `@capacitor/share`) | **OFF by default, build-time client flag.** `true` or `1` makes the share button on a native build call the plugin with the same card text; cancel or error falls back to copy; web unchanged. Needs `npm ci` + `cap sync ios` + a new Xcode build; native compile not verified until then. Nothing is sent to a server | Rollback = unset and rebuild. Steps: `docs/ops/native-share-sheet-owner-steps.md` |
| `VITE_SHARE_PREVIEW` (share preview for Puzzle Rush results; Daily Fritz shows it whenever `VITE_DAILY_FRITZ_SHARE_CARD` is on) | **OFF by default, build-time client flag.** `true` or `1` makes Share on a Puzzle Rush result first show the exact text with Share and Cancel. Unset: Share acts at once, as today. A new website build is needed to change it. Nothing is sent to a server | Rollback = unset and redeploy the website |
| `GAME_ACTION_RESTORE_WAIT` | **NOT LIVE.** It belongs to pull request #652, which is **closed and not merged**. Setting it in Render does nothing | Nothing. Do not add it to Render. If a different PR revives it, add a row and a rollback. Its aim was to make taps right after a restart wait for room restore (restart trace section 2) |

Rule for each new row: it must be registered in `server/src/envSchema.ts` (CLAUDE.md, definition of done, item 4), and the row must cite that file.

## 7. Not verified in this document

Every Render and Supabase dashboard label; whether UptimeRobot free sends SMS; which switches are set in production beyond `/health` and what the owner confirmed
in `docs/LAUNCH_STATUS.md`; Render plan, instance size, deploy overlap and shutdown grace (restart trace section 4); anything on hosted Supabase; the PR numbers' current state
beyond what `gh pr list` showed on 2026-12-21.
