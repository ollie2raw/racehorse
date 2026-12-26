# Render and Supabase launch readiness (2026-12-20)

> **Status 2026-12-26 (reconciled; truth is in `docs/multiplayer-status.md` section 8).** Hosting ruling: stay on the free Render plan; no paid upgrade before the SPEND GATE (owner ruling 2026-12-24, `docs/LEAD_STATE.md`). Where this document recommends a paid plan, read it as a deferred option, not a current plan.

Status: read-only research. **Nothing was changed** in the app, the deploy, Render, Supabase or the database. No credential was used and no
authenticated call was made. The only network calls were unauthenticated read-only GETs to the public server endpoints (`/ready`,
`/health`, `/healthz`, `/ping`, `/api/tournaments/upcoming`), once each or a handful of times, on 2026-12-20. (Since the health-endpoint hardening, a failed database check answers with a short `code` such as `db_unavailable` and no error text.)

Purpose: say exactly which Render and Supabase plan and settings to choose for launch, and how to check them afterwards. It extends
`docs/ops/hosting-cost-plan.md` (cost and limits), `docs/tournament-v2-capacity.md` and `docs/CAPACITY_2026-12.md` (measurements) and
`docs/LAUNCH_V1.md` / `docs/LAUNCH_STATUS.md` (owner tasks O4, O5, O6, O7). If this file and `LAUNCH_V1.md` disagree, `LAUNCH_V1.md` wins.

Public repo: no secret values, no exploit detail. Env vars appear by name only.

## 0. How to read the evidence tags

| Tag | Meaning |
|---|---|
| **[repo]** | Read in this repository (file named). |
| **[measured]** | A number from a harness run or a public endpoint, with its source. |
| **[inference]** | My arithmetic or reasoning from the above. Not a result. |
| **[general knowledge]** | What I know of Render or Supabase plans and behaviour. **Verify current pricing, limits and behaviour on the provider's page before purchase.** Never a price unless the repo states one. |
| **[dashboard]** | Cannot be known from the repo. Open the dashboard and check. |

## 1. The recommendation in twelve lines

1. **Render: an always-on paid web service with 1 vCPU and 2 GB (Render's `Standard`, `1c-2g`), instance count exactly 1, autoscaling
   off.** Not Starter (512 MB): the measured RSS of 563 MiB at 800 players already exceeds it under `tsx`, and the review worker thread
   needs its own headroom. [measured, repo]
2. **Health check path `/ready`** (the code was built for it: it holds a replacement instance out of rotation until its writer epoch is
   allocated) with the open question in 2.7 about what Render does when it later fails. [repo, dashboard]
3. **Region: the same as the Supabase project.** The repo never records either region. [dashboard]
4. **Auto-deploy from `main` stays on, but treat every merge that touches the server as a live-match interruption** (about one second
   per player in rehearsal, up to 50 s tail at 1,600 players). Do not merge server code during a Live Event window or peak hours. [repo]
5. **Supabase: Pro**, one production project, the same region as Render, default compute at launch with stated upgrade triggers. The Free
   plan has no verified backups, a 500 MB read-only cliff and auto-pausing. [repo, general knowledge]
6. **Turn on backups on day one and run one restore drill** (section 3.5) before real players. Launch task O5 has never been verified. [repo]
7. **Apply the two moderation migrations and the E2 cascade migration, then run the 14-item live check** (O7). All three are owner steps
   and none has a record of being applied. [repo]
8. **Decide the live-session write volume before marketing.** 95.7 % of database bytes are full-row snapshot upserts; storage fix S1
   (`LIVE_SESSION_LOG_ENTRIES`) is merged, measured at -83 % bytes, and **off in production today**. It is a Tier C change and an
   owner decision. [measured, repo]
9. **Custom SMTP (Resend) and the Site URL on the production auth project, and delete the duplicate DMARC record at Namecheap.** [repo]
10. **Alerting**: the Sentry rules exist, but the moderation rule is still an owner step and the Developer plan has one user, so every
    alert lands in one inbox. Add a second human and an uptime monitor with a phone alert. [repo]
11. **What I could not determine** is in section 5. The biggest items: the current Render plan and region, the Supabase region, plan,
    compute, backup state and which migrations are applied. All are one dashboard look each.
12. Section 4 is the one-page decision table.

## 2. Render

### 2.0 What production looks like today (public GETs, 2026-12-20)

| Observation | Value | Source |
|---|---|---|
| `GET /ready` | 200, `ok: true`, `release` = `317113c3...` (the head of `main` at the time), `nodeEnv: production`, `uptimeSeconds` 2,363, `connectedSockets` 0, `roomCount` 0 | [measured] |
| `/ready` `writerEpoch` | `state: allocated`, `epoch: 31`, `attempts: 1`, so the room-fence migration is applied in production | [measured] |
| `/ready` `recommendedEnv` | `CORS_ALLOWED_ORIGINS` and `SERVER_URL` true; **`ADMIN_SECRET`, `CLIENT_URL`, `DAILY_PUZZLE_CRON_SECRET` false** (presence booleans only) | [measured] |
| `/ready` Supabase probe latency, 6 samples | 170, 334, 147, 134, 296, and 180 ms (one `GET profiles?limit=1` from the Render instance to Supabase) | [measured] |
| `/health` | `reviewSweep: true`, `reviewBoundedExact: true`, `reviewCutHonesty: false`, **`liveSessionLogEntries: false`** | [measured] |
| `/health` `memory.rssMb` | 122 MB, idle, compiled build, review sweep on, no sockets | [measured] |
| `/health` `cpuThrottle` | `quotaCpus: 0.15`, 190 throttled periods of 9,889, 35.3 s throttled in total since boot | [measured] |
| `/api/tournaments/upcoming` | returns scheduled events (next one `2026-12-21T23:00Z`, 8 players, 30 points) | [measured] |

Reading: production is still on the free-tier shape (a CPU quota of 0.15 core is not a paid instance), and the 134-334 ms for a one-row
read from Render to Supabase is slow for two services in one region. I cannot tell from here whether that is CPU throttling on the free
instance, a region mismatch, or PostgREST cold connections: **compare the regions in both dashboards first** (section 5).
`ADMIN_SECRET` unset is deliberate until the AU-6 checklist is done (`PRE_LAUNCH_HARDENING.md` section 4, item 3).

### 2.1 Which plan and instance type

**Recommendation: a paid, always-on web service, `Standard` (1 vCPU, 2 GB), instance count 1.** [general knowledge: names and sizes; verify]

Why, from the repo:

- The free instance sleeps after about 15 idle minutes, lags at about 4 live matches (emulated 0.1 CPU) and has a bandwidth cap that
  spins the service down for the rest of the month with no card on file. (`docs/ops/hosting-cost-plan.md` section 1, rows "Render CPU",
  "Render bandwidth"; `docs/tournament-v2-capacity.md` section 2.2.) [repo, measured]
- `docs/tournament-v2-capacity.md` section 6 recommends `1c-2g` as the minimum for a marketed launch: 128 live matches at p95 move ack
  43 ms in its emulation, against Starter (0.5 vCPU, 512 MB) "bad" at 128. The same doc says Starter "leaves no room for the review
  worker thread". [repo, measured on an emulation, not on Render]
- `docs/ops/hosting-cost-plan.md` group C3 already names `Standard` for launch; its price is `~$25/month [Unverified]`, and `2c-4g`
  is `~$85 [Unverified]`. Re-check both on Render's pricing page; I give no new price. [repo]
- `LAUNCH_V1.md` O4: a reviewer who opens a sleeping server sees a broken app.

When `Pro` (2 vCPU, 4 GB) would be the better choice: only if the review worker (a second thread, section 2.3) is turned on for all
users at launch and you want it to run in parallel with live play. The review sweep already yields to live play
(`REVIEW_YIELD_TO_LIVE_PLAY_ENABLED`, on unless exactly `false`; `envSchema.ts` line 86), so Standard is enough to start. [inference]

Not recommended: Starter (512 MB), a free instance kept awake by a monitor (the repo's own `LAUNCH_V1.md` O4 and the 5 GB bandwidth cap
rule it out for real players), and two instances (2.5).

### 2.2 Memory sizing from the measured numbers

Measured RSS under `tsx` on an M2, one process, private rooms, 2 players per room (`docs/CAPACITY_2026-12.md` section 2):

| Players | RSS peak (MiB) |
|---|---|
| 50 | 194 |
| 100 | 247 |
| 200 | 384 |
| 400 | 507 |
| 800 | 563 |
| 1,600 | 765 |

- Growth of about 1.0 MiB per live room between boot and steady state at 800 players (375 MiB over 360 rooms and 800 sockets), and
  0.74 MiB per room at 1,600; the capacity doc calls these upper bounds. Heap was 617 MiB at 1,600. [measured]
- **512 MiB (Starter or the free instance):** the 800-player RSS of 563 MiB is above it, so on this evidence a 512 MiB instance runs out
  of memory somewhere between 400 and 800 concurrent players, **with the review worker idle**. The review worker adds a V8 heap capped at
  256 MB by default (`REVIEW_WORKER_MAX_OLD_GEN_MB`, `reviewSearchRunner.ts:27`) plus its own thread overhead. So with the review sweep
  on and a review running, 512 MiB has no margin at any load. [measured, repo, inference]
- **1-2 GiB:** 2 GiB leaves about 1.2 GiB between the 800-player RSS and the limit, enough for the worker's 256 MB heap and a GC peak.
  1 GiB would hold 800 players without a review and would not hold 800 plus a running review worker with margin. Choose 2 GiB. [inference]
- **Compiled build versus `tsx`: NOT MEASURED.** The capacity doc says so itself. The only compiled-build number I have is the idle
  production RSS of 122 MB (above), against a `tsx` boot figure of about 188 MiB implied by the capacity doc (563 MiB at 800 players
  minus the 375 MiB growth). That suggests `tsx` costs roughly 60 MiB more at idle, but the two idle states differ (production has the
  review sweep and no sockets), so do not subtract 60 MiB from the table. [inference]
- Sizing for concurrency means concurrent connected players, not daily users. `hosting-cost-plan.md` section 10.1 plans for about 300 users
  at soft launch, so real concurrency at launch will be a small fraction of the 800 row.

Alert threshold already in the repo: RSS above 400 MB in the hourly `resource usage` log line (`hosting-cost-plan.md` section 10.3).
On a 2 GiB instance set it to about 1.2 GiB. [repo, inference]

### 2.3 CPU

- The server is **one Node process with one main thread** (sockets, game rules, persistence encoding and HTTP all share one event loop),
  plus one review worker thread. More vCPUs do not speed up the main thread; they only stop the review worker and the garbage
  collector from competing with it. [repo]
- Measured on an M2: about 0.5 milli-cores of server JavaScript per connected player at the test mix, 0.40 core at 800 players (mean;
  p95 0.71), roughly linear from 400 to 1,600. At 1,600 the first resource to fail was the database write path, not the server CPU.
  (`CAPACITY_2026-12.md` section 2 and 3.) [measured]
- A Render vCPU was **not measured**. `docs/tournament-v2-capacity.md` assumes one is about 2x slower per thread than an M2 core
  (also not measured). If that holds, the per-player cost is about 1 milli-core and **one Render vCPU saturates the main thread somewhere
  near 700-1,000 concurrent players**; I would plan for comfort up to roughly 400 concurrent players (about 200 live rooms), where the
  M2 run showed ack p99 of 28 ms. [inference; the factor of 2 is an assumption]
- Event-loop lag is the number to watch, not CPU percent. The server already measures it (`EVENT_LOOP_LAG_WARN_MS` 500,
  `EVENT_LOOP_LAG_ALERT_MS` 2,000, `EVENT_LOOP_STALL_MS` 5,000 defaults; `envSchema.ts` lines 119-121) and sends alerts to Sentry. [repo]
- **Past roughly 800 players the answer is not a bigger instance.** The write path saturates first (3.2 below), so scaling the server
  alone does not move the 1,600-player failure. `CAPACITY_2026-12.md` section 8 phase 3. [measured]

### 2.4 Always-on versus free-tier spin-down

What the repo found about the free tier:

- It sleeps after about 15 idle minutes and "may restart at any time" (`hosting-cost-plan.md` section 9). A cold start takes tens of
  seconds (`tournament-launch/README.md`; `agent-skills/deployment-health.md` says up to 60 s) and the app copy says "Waking up game server".
- While asleep the 30 s tournament scheduler tick does not run, so events do not open, no-shows are misattributed and turn clocks start
  late (`HARDENING_PLAN.md` T-17, T-19).
- The keep-awake is an external UptimeRobot **HTTP** monitor on `/ping` every 5 minutes (an ICMP monitor kept nothing awake; fixed
  2026-08-31), plus a 10-minute self-ping when `SERVER_URL` is set (`server/src/index.ts` around line 958). On a free plan a process
  killed by a deploy, a crash or an out-of-memory restart stays down until the next monitor hit. [repo]
- The owner's 2026-10-31 decision (tournament go-live) was to launch tournaments on the free instance, explicitly accepting the risk, with
  upgrade triggers: an event that opened or started late, a `close-and-start failed` escalation, a match stranded by a restart, or regular
  events with four or more human matches live at once. `docs/ops/tournament-launch/README.md` and `launch-day-checklist.md` section D. [repo]

**Recommendation for launch:** move to the always-on plan **before** real players and before App Review (O4), and keep the UptimeRobot
`/ping` monitor anyway, as an external alarm rather than a keep-awake: it is the only thing that tells you the service is down when the
service cannot tell you itself. The 2026-10-31 decision was "launch on Free; upgrade later"; launch to the public is the "later". [inference from LAUNCH_V1 O4]

A paid instance does not remove restarts (a deploy, a crash, a platform move); it removes sleeping and the 0.1 CPU throttle. Rooms survive
restarts through `room_live_sessions` (rehearsed in dev: about a second of reconnect for a graceful restart, up to 120 s before a crashed
instance's tournament lease is taken over). [repo]

### 2.5 One instance, and what breaks with two

Set **instance count 1, autoscaling off**. Why, from the code:

| Per-process state | What two instances would do | Source |
|---|---|---|
| Rooms live in memory on the process that created them. There is no sticky routing and no Socket.IO adapter | Two players in one room can land on different instances and never see each other's moves or events | `tournament-launch/README.md` hard gate 2 |
| Matchmaking queue is in memory ("Single instance per server process") | A queued pair split across instances never matches | `server/src/matchmaking/queueService.ts:40` |
| Presence registry is the socket map ("the deployment is single-instance") | Friends' online status and invites are wrong across instances | `server/src/social/presenceRegistry.ts:9-14` |
| Socket and HTTP rate limits are in memory, reset on restart | Each instance gets its own budget, so the effective limit doubles | `PRE_LAUNCH_HARDENING.md` AU-2/AU-5 |
| Ghost completion lock is single-instance | Concurrent completions for one user could race | `server/src/ghost/ghostCompletionLock.ts:8` |
| Tournament turn clocks and no-show reconciliation run on in-memory timers | The lease makes the *scheduler* safe with two processes, but not the in-memory rooms and clocks | `tournament-launch/README.md` gate 2; `scheduledTournament/engine.ts:1383` |
| Writer epoch: each process allocates an increasing epoch at boot, and the database refuses a snapshot from a lower epoch | This is what makes a **deploy overlap** safe (the old process cannot overwrite the new one's rooms). It is not a design for two live writers: a room that bounces between instances would have the lower-epoch writer refused | `roomLivePersistence.ts:115, 498-617`; `/ready` `writerEpoch` |

Vertical scale first, then fix the write path (phase 1 of `CAPACITY_2026-12.md`), and only after that consider sharding rooms (phase 4,
"large, high risk"). [repo]

Render service settings to check on the same page: **Instance count 1, Scaling off, no preview instances sharing the production
database.** [dashboard]

### 2.6 Region

- **Not recorded anywhere in the repo.** `docs/ops/dev-supabase-project.md` line 41 says the dev project should be "same region as
  production" without naming it. [repo]
- Choose the Render region **closest to the Supabase project's region** (the server makes 3.3 database requests per action; at 95
  actions per game that is about 300 sequential-ish round trips, and ack latency includes the persistence write for rated and live
  rooms). Region cannot be changed on an existing Render service (general knowledge: a new service in the new region is required; verify), so decide once.
  [inference, general knowledge]
- Players are in North America per the product's scheduling (tournaments at 6 pm and 9 pm Eastern, `tournament-launch/README.md`), so an
  east-coast US region for both would be the natural choice **if** Supabase is also there. [inference; confirm before acting]
- The 134-334 ms Render-to-Supabase probe latency above is the evidence that the pairing is worth checking. [measured]

### 2.7 Health check path and grace

- **Set the Render health check path to `/ready`** (`server/src/platform/health/registerHealthRoutes.ts`). It returns 200 only when
  required env is present, Supabase answers within 2 s (circuit-broken after repeated failures), the Daily Fritz events table and
  authority schema are available, **the writer epoch is allocated** and the process is not shutting down. The code comment says why: a
  process still allocating its epoch, or one that gave up (legacy epoch 0), "should not take traffic (a deploy keeps the old instance
  serving and replaces this one)". That only works if Render's deploy health check is `/ready`. [repo]
- **The open question, [dashboard] and [general knowledge]: what Render does when a running service's health check fails later.** I
  recall Render restarts an instance whose health check keeps failing. If so, a Supabase outage would make `/ready` return 503 and
  restart the server in a loop, which drops in-memory rooms at the moment the database cannot take the flush. Verify Render's current
  behaviour in its health check documentation. If it does restart on sustained failure, use `/health` (no database call; always 200 when the
  process is alive) as the health check path and give up the deploy-time epoch gate, and rely on the `/ready` Sentry capture for epoch
  failures (`roomLivePersistence.ts:618` captures a message when the epoch cannot be allocated).
- `/healthz` (503 when the database probe fails) and `/ready` are the **monitor** paths for UptimeRobot and the post-deploy smoke test
  (`.github/workflows/smoke-test.yml`), where a 503 should page a human. `/ping` is the cheap keep-alive. [repo]
- **Grace on shutdown:** the server's own drain budget is 25 s (`DEFAULT_SHUTDOWN_SIGNAL_FLUSH_TIMEOUT_MS`,
  `server/src/platform/gracefulShutdown.ts:14`). Render's default termination grace is, I believe, 30 s, which is barely above that
  (general knowledge; verify). **Recommendation: set Render's shutdown delay / termination grace to at least 60 s** (never below 30 s)
  so a slow flush is not cut by SIGKILL. A flush cut short is the exact failure the writer-epoch fence and `terminal recovery` exist to
  repair, but a clean drain is better. [inference, verify setting name]
- Startup: first boot to healthy was 1.5-2.7 s warm under `tsx` locally and 11.6 s at 1,600 live rooms
  (`CAPACITY_2026-12.md` section 5). The writer-epoch allocation retries five times over about 11 s. Allow a health-check start window of
  at least 60 s on Render. [measured]

### 2.8 Auto-deploy, manual deploy, and the deploy-drops-live-games problem

- Today every merge to `main` auto-deploys the server on Render and the client on Vercel; "Smoke Test: Production" runs after each push.
  `docs/multiplayer-status.md` section 3. [repo]
- Old and new processes **overlap** during a deploy; shared persistence must be safe in both (same section). The old process receives
  SIGTERM, emits `server:shutdown` to every client, refuses new work, flushes pending room snapshots (budget 25 s), closes sockets and
  exits; clients reconnect with a random 0.5-4 s backoff and the new process restores rooms from `room_live_sessions` on demand.
  (`gracefulShutdown.ts`; `tournament-launch/README.md` "Restarts and deploys".) [repo]
- What a player sees: a reconnect banner, then the same board. Measured with a SIGTERM restart under load: every re-join succeeded at 50,
  100, 200 and 800 players (2 of 880 failed at 400, 4 of 3,217 at 1,600); re-join time p50 about 3 s, p95 about 5 s, up to 50 s at
  1,600; a few acks refused as `server_shutting_down` (4, 2, 0, 30, 0, 418 by level). In the tournament rehearsal the match continued
  about 1 s after a graceful restart with no missed turn charged. A **crash** (no SIGTERM) leaves the tournament lease for up to 120 s and
  restarts the turn clock from a fresh deadline. [measured, repo]
- Not measured: a real Render deploy's overlap, health-check wait and cold build, and how many live games a real deploy interrupts.
  `CAPACITY_2026-12.md` section 5 says so. [repo]
- **Zero-downtime on Render [general knowledge, verify]:** a web service with a health check path starts the new instance, waits for the
  check to pass, switches traffic, then stops the old one after its shutdown delay. That matches what the code assumes. **It does not
  hand live rooms across**: the old instance's websockets are closed and clients reconnect, which is the roughly one-second blip above.
  There is no setting that avoids it; the only mitigations are to deploy when few games are live and to keep the drain healthy.

**Recommendation:**

- Keep auto-deploy on for `main` (CI is the gate and rollback is one click), **but** (a) never merge server changes during a Live Event
  window (18:00-19:00 and 21:00-22:00 Eastern) or when `/ready` shows `gamesInProgress` above zero in the evening peak (existing rule,
  `tournament-launch/README.md`); (b) check `GET /ready` `gamesInProgress` before any merge that deploys the server. If you want it
  enforced, switch Render to **manual deploy** (or "after CI passes") for the production service and deploy from the dashboard when
  `gamesInProgress` is 0. That is a Render setting, so it is yours to change. [inference]
- Phase 2 of `CAPACITY_2026-12.md` (drain-style deploys: stop accepting new rooms, finish or hand off active hands, announce
  shutdown) is the engineering fix. It is not built. [repo]
- Rollback: Render dashboard rollback to the previous deploy, and promote the previous Vercel deployment of `racehorsedoms`. Migrations
  are forward-only. [repo]

### 2.9 Disk

- **No persistent disk is needed.** All durable state is in Supabase. The one local write I found is `server/src/stats/matchLog.ts:98`,
  which appends to a local `matches.jsonl`; on Render the filesystem is ephemeral, so that file is lost on every deploy and restart.
  Confirm nothing depends on it (it is not part of any health or launch gate I read). [repo, inference]
- A paid instance has no bandwidth cap of the free kind; the repo's cost plan prices Render bandwidth at $0.15/GB over the included
  amount `[Provider, 2026-10-04]`. At the measured 11.5 MB sent to the database per 30-point game, **1,000 games a day is about 345 GB a
  month leaving the server** (`CAPACITY_2026-12.md` section 4). If that outbound traffic is billed it is the largest variable cost; whether
  it bills is **NOT MEASURED**. Storage fix S1 (3.2) cuts it by about 83 %. [measured, repo]

### 2.10 Environment variable checklist for launch (names only)

Source: `server/src/envSchema.ts` (the registry; a test fails if the code reads an unregistered variable). Set these on the Render service.
Read each flag's convention first: `TOURNAMENTS_ENABLED=1` is **off**; only exact `true` turns it on. `ENV_VALIDATION_MODE` (default
`warn`) prints misreads at boot; consider `enforce` once the list below is verified.

**Must be set in production** (the boot check errors without them): `NODE_ENV=production`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`.

**Should be set** (warn at boot otherwise): `SENTRY_DSN`, `CORS_ALLOWED_ORIGINS` or `CLIENT_URL` (one of them), `SERVER_URL` (the
self-ping needs it), `ADMIN_SECRET` (leave **unset** until the AU-6 checklist is done: admin endpoints then deny everyone, which is the
safe default; `PRE_LAUNCH_HARDENING.md` section 4 item 3). Currently `/ready` shows `CLIENT_URL`, `ADMIN_SECRET` and
`DAILY_PUZZLE_CRON_SECRET` as not set. [measured]

**Platform-set (do not set by hand):** `PORT`, `RENDER_GIT_COMMIT` (the `release` in `/ready`), `RENDER_INSTANCE_ID`, `HOSTNAME`.

**Must not be set in production** (the boot check warns on any `dev` or `test` scope variable): `E2E_AUTH_SHIM`, `E2E_INSPECT`,
`E2E_DAILY_FRITZ_USER_ID`, `RACEHORSE_ALLOW_PRODUCTION_SUPABASE`, `DAILY_FRITZ_MEMORY_STORE`, `DAILY_FRITZ_TEST_FIXTURES_ENABLED`,
`DEBUG_MP`, `MP_DEBUG`, `MP_DRAW_AUDIT`, `MATCHMAKING_DEBUG`, `MATCHMAKING_DEV_MODE`, `MP_PRIVATE_CERT_MODE`, `SOFT_GAME_INVARIANTS`,
`DEBUG_SETUP_STRIKE`. `/ready` `gameCore.softInvariants: false` confirms the last one is off today. [measured]

**Optional secrets:** `DAILY_PUZZLE_CRON_SECRET` (cron endpoints), `GUEST_RECONNECT_SIGNING_KEY` (falls back to the service key),
`RUM_SUMMARY_TOKEN`, `POST_GAME_REVIEW_COHORT_USER_IDS`, `SUPABASE_POOLER_URL` (routes the server's Supabase HTTP calls through a
different URL; `supabaseUtils.ts:19`; leave unset unless a test shows a need).

**Flags, and the order the docs give.** Rule from `docs/multiplayer-status.md` section 3: migration first (dev, then production), code
second, flag last, each flag default off; nothing applies migrations automatically.

| Order | Flag (name) | Today (from `/health`, or unknown) | Prerequisite | Source |
|---|---|---|---|---|
| 1 | `REVIEW_SWEEP_ENABLED` | **on** | review database functions (`/health` `reviewSweepStatus.database.missing` is `[]`) | measured |
| 1 | `REVIEW_BOUNDED_EXACT_ENABLED` | **on** | the sweep | measured |
| 1 | `REVIEW_CUT_HONESTY_ENABLED` | off | none | measured |
| 2 | `MP_RECORDS_ENABLED` | unknown [dashboard] | `2026-11-02_game_records_multiplayer.sql` (and `2026-11-01_game_records.sql`) applied | `envSchema.ts:105` |
| 2 | `DF_HAND_RECORDS_ENABLED` | unknown | `2026-11-02_daily_fritz_hand_records.sql` | `envSchema.ts:106` |
| 2 | `PROGRESS_SYNC_ENABLED` | unknown | `2026-11-02_player_progress.sql` (the server answers "not enabled" until then) | `envSchema.ts:107` |
| 3 | `TOURNAMENTS_ENABLED` | unknown; the public upcoming list returns events | `2026-10-31_tournament_live_event_times_eastern.sql` (M4) applied, instance count 1, then Vercel `VITE_ENABLE_TOURNAMENTS=true` last | `tournament-launch/launch-day-checklist.md` |
| 4 | `FRITZ_CUP_ENABLED` | off | live-event gate and about 24 h clean monitoring | same |
| later | `LIVE_SESSION_LOG_ENTRIES` | **off** | `2026-10-05_room_live_session_entries.sql` applied, restart chaos run flag off and on on **dev** | `hosting-cost-plan.md` section 7 |
| later | `RUM_SUPABASE_APPEND_ENABLED` / `RUM_RETENTION_ENABLED` | unknown | `2026-11-16_rum_hourly.sql`; set retention before turning the append off | `envSchema.ts:92-93` |

Kill-switch style flags that are **on unless exactly `false`** (do not "unset to disable"): `IDLE_FORFEIT_ENABLED`,
`REVIEW_YIELD_TO_LIVE_PLAY_ENABLED`, `RUM_INGEST_ENABLED`, `GHOST_DEFERRED_DRAIN_ENABLED`, `ROOM_RETENTION_REAPER_ENABLED`,
`TERMINAL_COMPLETION_RECOVERY_ENABLED`. Leave them on. `LAUNCH_V1.md` O12: the three flags the owner controls are
`REVIEW_SWEEP_ENABLED`, `REVIEW_BOUNDED_EXACT_ENABLED`, `MP_RECORDS_ENABLED`; note the first two are already on in production
today, which is not what `LAUNCH_STATUS.md` implies (it lists them as an open decision). [measured vs repo]

Rate limits (`LIMIT_*_MAX`, per minute) are already env-driven and the defaults were not raised. The capacity run only raised
`LIMIT_DEFAULT_MAX` because it put every simulated player behind one address. Whether real traffic behind shared addresses (schools,
carrier gateways) reaches the 600 events a minute default per address before a socket identifies is **NOT MEASURED**. [repo]

### 2.11 Logging and alerting

- **Server errors reach Sentry only when `NODE_ENV=production` and `SENTRY_DSN` is set** (`docs/ops/sentry-alerting-setup.md` section 0).
  `/ready` does not show the DSN, so confirm it in the dashboard environment page. The client and server share one Sentry project.
- Verified in the Sentry dashboard on 2026-09-09: a baseline rule (new or regressed issue, level `error` or higher, email to the
  `#racehorse` team, 30-minute throttle), three tag rules routed to the maintainer, spike protection on. Plan: Developer (free), 5,000
  errors a month, **no payment method (events past the quota are dropped)**. [repo]
- **Reachability gaps to close before launch:**
  1. The "New player report" Sentry rule (moderation) is an owner step not yet recorded as done
     (`owner-checklist-db-and-moderation.md`, "Turn the Sentry message into an email"). Guideline 1.2 expects a response within 24 hours.
  2. The Developer plan has one user, so every alert is one person's email. A person who is asleep, on a flight or in the iPhone
     review period will not see a 2 a.m. outage. Decide whether to add a second recipient (and what that costs) before launch. [inference]
  3. Sentry does not detect "the server is down": nothing is running to report it. Keep the UptimeRobot HTTP monitors on `/ping` (keep-alive)
     **and** one on `/healthz` or `/ready` with a phone or SMS alert, not only email. Free-plan check interval is 5 minutes
     (`hosting-cost-plan.md` section 9). [inference]
  4. The `dailyPuzzleGeneration` alert only evaluates when `/ready` is hit (`PRE_LAUNCH_HARDENING.md` section 2.3); the `/ready` monitor
     in item 3 doubles as that trigger.
- Render logs: free instances keep limited history (`hosting-cost-plan.md` section 13.7); check the paid plan's retention
  [dashboard]. The server writes one `resource usage` line per hour (Supabase bytes by caller, CPU percent, RSS, heap); search for it
  to see the memory trend. The 2026-09 outages produced a kill switch for the review sweep (`REVIEW_SWEEP_ENABLED`).
- Console noise: raw socket IDs, user IDs and room codes appear in logs (`docs/production-observability-and-release-runbook.md`
  section 1). That is an open privacy hardening item, not a launch gate.

### 2.12 Verify after upgrading Render (checklist, in order)

Run after the plan change, after any env change and after the first deploy on the new plan. All commands are unauthenticated GETs.

| # | Check | How | Pass |
|---|---|---|---|
| R1 | Plan and size | Dashboard, the service, Settings: instance type, instance count **1**, scaling **off**, region | Standard (1 CPU, 2 GB) or the chosen size, count 1 |
| R2 | Always-on | `curl -s https://racehorse.onrender.com/ready` now, and again after 30 minutes with no traffic and the UptimeRobot monitors **paused** | Same `pid`, `uptimeSeconds` kept growing, no cold start |
| R3 | Release | In `/ready`: `release` | Equals the head of `main` (`git rev-parse origin/main`) |
| R4 | Uptime | In `/ready`: `uptimeSeconds` | Grows between two reads; resets only on a deploy or restart |
| R5 | Rooms | In `/ready`: `roomCount`, `gamesInProgress`, `connectedSockets` | 0 when idle; matches your two test devices during a match |
| R6 | Dependencies | In `/ready`: `ok: true`; `checks.supabase.ok`; `checks.supabase.latencyMs`; `checks.writerEpoch.state` = `allocated` and `epoch` greater than the previous one after a restart | `ok: true`; Supabase latency well under 100 ms in the same region (it was 134-334 ms on the free instance); epoch increments |
| R7 | CPU throttle | `curl -s https://racehorse.onrender.com/health` and read `reviewSweepStatus.decisionCost.cpuThrottle` | `quotaCpus` about the plan's vCPU (1, not 0.15) and `throttledMs` not growing |
| R8 | Memory | `/health` `reviewSweepStatus.decisionCost.memory.rssMb` (a point reading); trend: Render Metrics memory graph over 24 hours, and the hourly `resource usage` log line (`memory.rssMb`, `heapUsedMb`) | Flat or sawtooth, not a steady climb; alert at about 1.2 GiB |
| R9 | Restarts | Render dashboard Events tab for restart or out-of-memory events; `/ready` `uptimeSeconds` | No unexpected restart in 7 days |
| R10 | Cold start time | After a deploy: time from the deploy "live" event to the first `200` from `/ready` (`curl -s -o /dev/null -w '%{time_total}\n'`) | Seconds, not tens of seconds. Record it (it is NOT MEASURED today) |
| R11 | Health check | Dashboard: Health Check Path is the one you chose (2.7), grace long enough | Matches |
| R12 | WebSocket upgrade | Open `https://playracehorse.com` in a browser, DevTools Network, filter WS: a Socket.IO `websocket` connection to `racehorse.onrender.com` with status 101. Or `curl -i -N -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: SGVsbG8sIHdvcmxkIQ==' 'https://racehorse.onrender.com/socket.io/?EIO=4&transport=websocket'` | 101 Switching Protocols (not a long-polling-only fallback) |
| R13 | Two-device private match | Two real devices, two accounts: create a private room, join by code, play a hand to the end, rematch (`multiplayer-status.md` section 5, items 5-7) | Both see every move once, no duplicate moves, ratings unaffected in a private match |
| R14 | Deploy with a live match | With the match from R13 mid-hand, trigger a manual deploy (or "Restart") in the dashboard | Both devices show a reconnect banner for about 1-5 seconds, then the same board and the same score; no "Move couldn't be saved"; `/ready` shows the new `release` and a higher `writerEpoch.epoch` |
| R15 | Hard kill | Optional, once: dashboard "Restart" is graceful; a crash is the 120 s tournament-lease case. Do not test during an event | n/a |
| R16 | Alert path | Throw a safe test event from the Sentry settings or send a throwaway `captureMessage` from a non-production server; pause the `/healthz` monitor's target or use the monitor's "test alert" | A phone or email alert arrives |

## 3. Supabase

### 3.0 What is known about production (repo)

- Free plan at last record (`hosting-cost-plan.md` section 9), Supabase Auth and Postgres only; Storage, Realtime and Functions unused.
  **Whether it is still Free is [dashboard].**
- Database size **158 MB of 500 MB** on 2026-10-04, growing about 40 MB a month (mostly dev and agent traffic then; the dev project
  split, storage fixes S2 and S3 and the reaper have since merged), so the 8-9 month runway quoted there is stale. **Re-measure with
  the query in 3.11.** [repo, stale]
- All server database access is **HTTPS to PostgREST** through `supabaseFetch`, not a direct Postgres connection from the server. The
  `/ready` probe is a one-row read of `profiles` with a 2 s timeout. [repo]
- Migrations are applied by the owner in the SQL editor; nothing applies them automatically. [repo]

### 3.1 Which plan

**Recommendation: Supabase Pro on the production project before real players.** Reasons, all from the repo:

- Backups: the audits found no backup or restore playbook, and automated backups on Free "normally do not exist" (`multiplayer-status.md`
  section 6; `LAUNCH_V1.md` O5, never verified). `hosting-cost-plan.md` C2 lists "Backups, no read-only cliff at 500 MB, no pausing".
- The 500 MB limit turns the database read-only, which would stop every write path at once.
- Free projects pause after a week of inactivity (`hosting-cost-plan.md` section 1). Server traffic keeps production awake today, and
  the daily `seed-dev.yml` workflow keeps the **dev** project awake (`dev-supabase-project.md` section 6); a quiet week after a failed
  launch would pause production. [repo]
- Auth email: Free's built-in sender sends 2 emails an hour to team addresses only (not for production). Fixed by custom SMTP, not by the
  plan (3.6). [repo]
- The repo's own cost plan prices Pro at $25 a month including a $10 compute credit, disk at $0.125 per GB-month above 8 GB
  `[Provider, read 2026-10-04]`. Re-check before purchase. [repo]

What Pro includes that the repo relies on or should confirm [general knowledge; verify current terms]: daily backups with a retention of
about a week, point-in-time recovery as a separate paid add-on that requires a larger compute size, no auto-pause, an 8 GB disk, the
daily log retention and a higher support level. **Do not assume PITR is on: it is an add-on you must enable.**

### 3.2 Database size growth from the measured write path

What the measured numbers say (`docs/CAPACITY_2026-12.md` sections 4 and 7):

- One 30-point game sends **11.5 MB mean (5.9-19.7 MB)** of request bytes to the database; 95.7 % of that is the full-row
  `room_live_sessions` upsert (about 107 KB per request, 102 requests a game, the row growing to 225 KB `room_shell` plus 76 KB `events`
  within a game). Per action: 3.3 requests, 127 KB. WAL is about 18 % of request bytes. [measured]
- **Stored size is a different question from bytes sent.** The snapshot is an *upsert onto one row per room*, so the table's live size is
  one row per room, not one per action. What accumulates is dead tuples (each upsert writes a new version of a TOASTed row of 100-200 KB)
  until autovacuum reclaims them, and WAL. **Autovacuum behaviour under this churn is NOT MEASURED** (`CAPACITY_2026-12.md` section 4).
  This is the real disk risk: bloat on `room_live_sessions` and its TOAST table. [repo, inference]
- Rows that persist per finished game: `room_match_logs`, the game record rows if `MP_RECORDS_ENABLED`, ratings and activity rows,
  ghost profile rows (127 KB `PATCH` observed per game). **Stored bytes per finished game were not measured**; I will not guess a number.
- Arithmetic from the measurement, labelled as such: at 1,000 games a day, 11.5 MB x 1,000 x 30 is about **345 GB a month** of request
  traffic to the database and, at 18 %, about **62 GB a month of WAL** generated [inference]. WAL is archived for point-in-time recovery
  on plans that have it, so enabling PITR makes the write path a cost and an I/O question as well, not only a size one. [inference, general knowledge]
- **S1 (`LIVE_SESSION_LOG_ENTRIES`) is the measured mitigation**: 13.2 MB to 2.3 MB uploaded per full 30-point match (-83 %), measured
  2026-11-15 against a stub Supabase, with persistence CPU per action 1.2 ms against 2.2-2.8 ms (`hosting-cost-plan.md` section 7).
  It is merged and **off in production** (`/health` `liveSessionLogEntries: false`). Its prerequisites: the
  `2026-10-05_room_live_session_entries.sql` migration applied (**status unknown, [dashboard]**) and the restart chaos run on dev with the
  flag off and on. It is a persistence change (Tier C, owner decision) and carries its own rollback (set the flag to `false`; roll back
  between matches). **Reconcile with `CAPACITY_2026-12.md` phase 1**, which proposes the same idea and does not mention that S1 exists:
  I did not check whether the capacity harness ran with S1 on (the production default is off, so I assume it ran off). [repo, inference]
- Free-plan limit of 500 MB: with the old 158 MB baseline, a launch that grows rooms and records could reach the 400 MB worry line
  (`hosting-cost-plan.md` section 6) within a few months. On Pro the disk is 8 GB included, so size stops being the first limit; bloat and
  I/O take over. [inference]

### 3.3 Egress, ingress, and log volume

- **Egress** (data leaving Supabase) was the free limit closest to biting in September (previous cycle over 5 GB; causes and the E1-E3
  fixes in `hosting-cost-plan.md` section 13). The per-game 11.5 MB figure above is **uploads to** Supabase; whether Supabase bills
  uploads is unconfirmed in the repo (section 13, assumption 2). **NOT MEASURED** against the real plan. [repo]
- **Log ingestion** was 2.79 GB against 1 GB included, driven by request count (about 3.2 requests per move); storage fix S1 or folding the
  per-move authority and receipt writes into one call is the lever (`hosting-cost-plan.md` section 13.6). [repo]
- Measure instead of estimating: the hourly `resource usage` log line lists Supabase requests and bytes by caller. [repo]

### 3.4 Connection pooling and the PostgREST pool

- The server does not hold Postgres connections: every call is an HTTPS request to Supabase's PostgREST, so there is **no application
  connection pool to size on the Render side**. The knobs that matter are inside Supabase: the PostgREST pool and the Postgres
  `max_connections`, which scale with the project's compute size [general knowledge; verify].
- The load harness used a PostgREST pool of 20 on loopback and saw the snapshot route's gateway p99 reach 823 ms at 1,600 players
  (queueing behind 100-200 KB bodies). **Supabase's real pool and network behaviour is NOT MEASURED.** (`CAPACITY_2026-12.md` section 3.)
- Server-side bounds already in code: token verification to Supabase auth is capped (`AUTH_UPSTREAM_MAX_CONCURRENT` 8, queue 200,
  3 s wait, 6 s deadline; `envSchema.ts` lines 51-55) and a circuit breaker fails reads fast during an outage. [repo]
- `SUPABASE_POOLER_URL` only changes the base URL for those HTTP calls; do not set it without a test. [repo]
- Direct Postgres connections matter only for the owner's `pg_dump` and psql (use the session pooler string; `dev-supabase-project.md`
  section 3). [repo]

### 3.5 Backups, PITR and the restore drill

State today: **never verified** (`LAUNCH_V1.md` O5; `owner-checklist-db-and-moderation.md` step 0.1 asks the owner to note the latest
backup time before applying migrations). The free fallback in the repo is a scheduled `pg_dump` (pattern in `dev-supabase-project.md`
section 3, with the warning to match the major version). [repo]

Recommendation:

1. On Pro, confirm daily backups are listed (dashboard Database, Backups) with a recent timestamp. [dashboard, general knowledge]
2. **Decide on point-in-time recovery deliberately.** Daily backups can lose up to a day of rated results and live rooms; PITR narrows that to
   seconds but is a paid add-on whose requirements (compute size) and cost must be checked [general knowledge, verify]. Given 11.5 MB of
   writes per game, price it before assuming it is cheap. If you do not buy it, accept "up to 24 hours of data" in writing.
3. Keep a monthly logical dump off Supabase as well (the same `pg_dump` pattern), stored outside the repo (the repo is public): a
   provider-side backup does not cover an account problem. [inference]
4. **Restore drill (do once before launch, repeat after the first schema change):**
   - Before: run the 3.11 size and row-count queries on production (read-only) and keep the output.
   - Take a **logical dump** of production with `pg_dump` (schema and data, `--no-owner`) using the session-pooler string, as in
     `dev-supabase-project.md` section 3. The owner runs it; engineering has no production credentials.
   - Restore it into the **dev** project (or a scratch project) with `psql`, never into production. Free dev limit is 500 MB: if the dump is
     larger, restore the schema and the small tables only.
   - After: re-run the same row-count query on the restored copy; the counts match what you recorded (allowing for rows written
     during the dump).
   - Separately, in the dashboard, read what a **dashboard restore** would do (in place or to a new project, and how long it takes) and
     record it. Do not click restore on production. [dashboard, general knowledge]
   - Write down the time it took and who can do it. A backup nobody has restored is unverified.

### 3.6 Auth rate limits, SMTP and the DMARC issue

Auth is entirely client to Supabase (`client/src/auth/**` calls `supabase.auth.*` directly), so the game server's rate limiters never see a
signup or login; abuse protection is Supabase's, configured in its dashboard (`PRE_LAUNCH_HARDENING.md` section 1).

| Item | State | Action |
|---|---|---|
| Built-in mailer | Testing only: 2 emails an hour, team addresses only [Provider, `hosting-cost-plan.md` section 1] | Replace with custom SMTP |
| Custom SMTP | Resend domain DKIM present (`resend._domainkey`), `send.` SPF and MX present per the 2026-12-20 DNS check (`zoho-mailbox-guide.md` lines 19-24). Whether Supabase is **configured** to use it is unverified (`LAUNCH_V1.md` O6) | Enter the SMTP settings in the **production** project (fields in `support-and-smtp-runbook.md` section 2); the key lives only in Supabase and Resend |
| Auth email rate limit | Supabase default is low; the runbook suggests raising "emails sent per hour" to about 100 within the provider quota | Set, then test with an external mailbox |
| **DMARC** | **Two `_dmarc` TXT records exist, which makes DMARC invalid** (receivers ignore both): `v=DMARC1; p=none;` and `v=DMARC1; p=none; rua=mailto:support@playracehorse.com; pct=100` (`zoho-mailbox-guide.md` line 22) | At Namecheap Advanced DNS, delete the bare record and keep the one with `rua`; re-run the repo's DNS check script until it prints `exactly one DMARC record`. Stay at `p=none` until SPF and DKIM both pass for Zoho and Resend |
| Site URL and redirects | Target: Site URL `https://playracehorse.com`; redirects `https://playracehorse.com/**` and `https://www.playracehorse.com/**`; never `capacitor://localhost`; `http://localhost:*` only on dev (`support-and-smtp-runbook.md` section 3) | Check the production project |
| Email confirmation on or off | **Unknown** (`hosting-cost-plan.md` section 11) | [dashboard] decide; if on, the SMTP step is mandatory |
| JWT expiry | Lowered 3600 to 900 s (AU-1 closed, dashboard) | Keep; recheck after any auth settings change |
| CAPTCHA on signup | **Deferred by maintainer decision** (`PRE_LAUNCH_HARDENING.md` section 4 item 2) | Record the posture. Without it, abuse of the signup path is bounded only by Supabase's per-IP limits and your email quota. Revisit when marketing starts [repo] |
| Per-IP auth limits | Supabase defaults; many players behind one address (a school, a carrier gateway) share them [general knowledge] | Read the current values in Authentication, Rate Limits and decide |

### 3.7 RLS

- RLS and grants were hardened in `2026-10-16_account_identity_rls_hardening.sql` and `tournament-registration-rls-lockdown.md`; the
  server uses the service role and bypasses RLS, so RLS protects only browser-direct reads (`profiles`, auth) and any future direct
  client access. `check:policy-manifest` and the weekly `security-posture.yml` workflow check the policy manifest and
  cascade-delete completeness against production. [repo]
- The weekly check reported exactly one cascade finding on 2026-12-15 (`review_completion_jobs.user_id`), which migration E2 fixes.
- Read-only verification: the RLS queries in 3.11. A table in `public` with RLS off that the browser can reach through the anon key is
  the thing to look for; do not paste results into the public repo.

### 3.8 Migrations pending, from the docs

None of the following has a record of being applied to production. **Verify each with the 3.11 queries, then apply per the named
runbook.** Migrations are forward-only; apply in a quiet window; engineering does not run SQL.

| # | Migration | Why | State per docs | Runbook |
|---|---|---|---|---|
| 1 | `2026-10-12_username_policy.sql` | Moderation: username policy, blocks the signup fallback | **Applied** in production, owner-verified by read-only SELECT 2026-12-26 (policy function, profiles trigger, signup function uses the policy) | `owner-checklist-db-and-moderation.md` Part 1, `moderation-rollout/README.md` |
| 2 | `2026-10-12_user_reports_and_blocks.sql` | Moderation: reports and blocks tables. The new server code **fails closed if the tables are missing**, so this goes before the moderation code | **Not applied** (O7) | same |
| 3 | `2026-12-17_review_completion_jobs_user_cascade.sql` | E2: account deletion cascades to review jobs; fixes the weekly posture finding. Rollback file in `supabase/rollbacks/` | **Merged, not applied** (`LAUNCH_STATUS.md` 2a) | `owner-checklist-db-and-moderation.md` Part 2 |
| 4 | `2026-10-31_tournament_live_event_times_eastern.sql` (M4) | Live Events at 6 pm and 9 pm Eastern; `tournament-launch/launch-day-checklist.md` step 3 expected the "M4 row false" until applied | Unknown now (the public list shows events, so verify the schedule rows) | `tournament-launch/README.md` |
| 5 | `2026-11-01_game_records.sql`, `2026-11-02_game_records_multiplayer.sql` | Games archive, needed before `MP_RECORDS_ENABLED` | Unknown | `envSchema.ts:105` |
| 6 | `2026-11-02_daily_fritz_hand_records.sql` | Daily Fritz review, before `DF_HAND_RECORDS_ENABLED` | Unknown | `envSchema.ts:106` |
| 7 | `2026-11-02_player_progress.sql` | Journey progress sync, before `PROGRESS_SYNC_ENABLED` | Unknown | `envSchema.ts:107` |
| 8 | `2026-10-05_room_live_session_entries.sql` | S1; before `LIVE_SESSION_LOG_ENTRIES` | Unknown; flag is off | `hosting-cost-plan.md` section 7 |
| 9 | `2026-11-16_rum_hourly.sql` | Speed-measurement hourly totals, before `RUM_SUPABASE_APPEND_ENABLED` | Unknown; flag default off | `docs/ops/rum-beacon.md` |

Already evidenced in production by `/ready`: the room writer-epoch fence (epoch 31 allocated), the Daily Fritz events table and authority
schema, the room match logs table, and the review-sweep database functions (`missing: []`).

Open consistency question for the owner, not for me to settle: `LAUNCH_STATUS.md` lists "New-player report: one Sentry message (#591)"
as done and live, while the moderation tables are listed as not applied. The code is said to fail closed when the tables are missing, so
check what the production server does today when a report is filed (the 14-item live check, item 1).

### 3.9 Project pausing

Free projects pause after a week of inactivity [Provider, `hosting-cost-plan.md`]. Production is kept awake by server traffic; the **dev**
project is kept awake by `seed-dev.yml` (daily). Pro does not auto-pause [general knowledge, verify]. If you stay on Free for any period,
the failure mode is "the whole game stops after a quiet week", so monitor `/healthz` (which fails when the database is unreachable). [repo]

### 3.10 Region and compute size

- **Region: not recorded in the repo.** Put Render in the same region (2.6). [dashboard]
- **Compute size: not recorded.** The load numbers say the database write path is the first saturating resource (1,600 players on a
  loopback stack with a pool of 20: `room_live_sessions` upsert 197 s of 240 s total execution time, mean 3.0 ms per call), but Supabase's
  real compute behaviour is NOT MEASURED, so I cannot name a size. [measured, repo]
- **Recommendation:** start on the Pro default compute, which fits the soft-launch scale (about 300 users) [repo, section 10.1 of the cost
  plan]; **enable S1 before marketing** if you want that default to last; and treat these as the triggers to step compute up (a Supabase
  compute change restarts the database, so do it in a quiet window [general knowledge, verify]): database CPU above about 60 % for 15
  minutes, memory pressure or swap in the Database Reports page, `/ready` `supabase.latencyMs` above 200 ms for a day, or "Move
  couldn't be saved" in client Sentry. The repo's cost plan allots `$5-50` of compute add-on at marketed scale `[Provider, 2026-10-04]`.
  [inference]
- Optional, and Tier C: run the repo's load harness gateway against the **dev** project (never production) to replace "NOT MEASURED" with a
  real figure before marketing. That is a database access task and needs your approval.

### 3.11 Verify after upgrading Supabase (checklist)

Dashboard pages (production project):

| # | Page | Look for |
|---|---|---|
| S1 | Settings, Billing / Subscription | Plan is Pro; spend cap and compute add-ons as intended |
| S2 | Settings, Infrastructure (or General) | Region (record it next to Render's); compute size; disk size |
| S3 | Database, Backups | Daily backups listed with a recent timestamp; whether PITR is enabled (and its retention) |
| S4 | Reports, Database | CPU, memory and connections over 24 hours, especially during a two-device match |
| S5 | Reports, API / Logs | PostgREST request count, error rate and latency; log volume (cap you are inside) |
| S6 | Settings, Usage | Egress, disk, MAU against the plan |
| S7 | Authentication, Providers / Settings | Email confirmation on or off; JWT expiry 900 s; CAPTCHA decision recorded |
| S8 | Authentication, SMTP Settings | Custom SMTP enabled with the Resend values; "emails per hour" raised |
| S9 | Authentication, URL Configuration | Site URL `https://playracehorse.com`; redirect URLs as in 3.6; no `capacitor://localhost` |
| S10 | Authentication, Rate Limits | Current per-IP and email limits written down |
| S11 | Database, Extensions / Replication | Nothing unexpected enabled (a published `supabase_realtime` table list of 0 matches "Realtime unused") |

Read-only SQL for the SQL editor of the production project (these only read catalog and stats views; none writes). Run one block at a time
and keep the outputs outside the repo.

```sql
-- V1. Size against the plan (the 500 MB limit on Free; 8 GB on Pro)
select pg_size_pretty(pg_database_size(current_database())) as database_size;
```

```sql
-- V2. Largest tables (same idea as hosting-cost-plan.md section 6)
select relname, pg_size_pretty(pg_total_relation_size(relid)) as total_size,
       pg_size_pretty(pg_relation_size(relid)) as table_size
from pg_statio_user_tables
order by pg_total_relation_size(relid) desc
limit 12;
```

```sql
-- V3. Bloat and autovacuum health on the write-heavy tables (the NOT MEASURED item in CAPACITY_2026-12.md section 4)
select relname, n_live_tup, n_dead_tup, last_autovacuum, last_vacuum
from pg_stat_user_tables
where relname in ('room_live_sessions', 'room_live_session_entries', 'mp_authority_events', 'room_command_receipts', 'room_match_logs')
order by n_dead_tup desc;
```

```sql
-- V4. Which launch migrations are present (null means absent)
select to_regclass('public.user_reports')               as user_reports,
       to_regclass('public.user_blocks')                as user_blocks,
       to_regclass('public.room_live_session_entries')  as s1_entries,
       to_regclass('public.game_records')               as game_records,
       to_regclass('public.daily_fritz_hand_records')   as df_hand_records,
       to_regclass('public.player_progress')            as player_progress,
       to_regclass('public.rum_hourly')                 as rum_hourly;
```

```sql
-- V5. Functions the flags need (zero rows for a name means it is missing)
select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
  and proname in ('next_room_writer_epoch', 'persist_room_live_session', 'username_policy_violation', 'friends_refuse_blocked_pair');
```

```sql
-- V6. E2 cascade state: confdeltype 'c' = applied, 'n' = still SET NULL (from owner-checklist-db-and-moderation.md step 2.1)
select conname, confdeltype from pg_constraint
where conrelid = 'public.review_completion_jobs'::regclass and contype = 'f';
```

```sql
-- V7. RLS state of every public table (look for rowsecurity = false on tables the browser could reach)
select tablename, rowsecurity from pg_tables where schemaname = 'public' order by rowsecurity, tablename;
```

```sql
-- V8. Policies per table (a table with RLS on and zero policies is closed to everyone except the service role)
select tablename, count(*) as policies from pg_policies where schemaname = 'public' group by tablename order by tablename;
```

```sql
-- V9. Connections, to size the plan (a point reading; repeat during a two-device match)
select state, count(*) from pg_stat_activity where datname = current_database() group by state order by count desc;
```

```sql
-- V10. Row counts to compare before and after the restore drill (3.5)
select 'profiles' as t, count(*) from public.profiles
union all select 'room_match_logs', count(*) from public.room_match_logs
union all select 'room_live_sessions', count(*) from public.room_live_sessions
union all select 'verified_single_player_matches', count(*) from public.verified_single_player_matches;
```

After the moderation migrations specifically, use the repo's own `docs/ops/moderation-rollout/preflight.sql`, `verify.sql` and `smoke.sql`
exactly as `owner-checklist-db-and-moderation.md` Part 1 describes (the smoke test rolls back).

Other checks:

| # | Check | Pass |
|---|---|---|
| S12 | `GET https://racehorse.onrender.com/healthz` | 200 `db: ok` |
| S13 | `/ready` `checks.supabase.latencyMs` over a day of samples | Lower than the 134-334 ms measured on the free pair; same-region target well under 100 ms |
| S14 | Password reset from the website to an external mailbox | Arrives from `Racehorse <...@playracehorse.com>`, `spf=pass`, `dkim=pass`, link opens `https://playracehorse.com/...` (`support-and-smtp-runbook.md` section 4) |
| S15 | A restore drill as in 3.5 | Counts match, time recorded |
| S16 | Weekly "Security posture" workflow after migration 3 | `cascade-delete-completeness` shows 0 findings |

## 4. Decision table

Cost class: `free` means no new spend; `paid` means a plan or add-on purchase. **No price appears unless the repo states one**, and every
repo price is dated 2026-10-04 and must be re-checked.

| Setting | Recommended value | Why | Evidence | Cost class | Verify step |
|---|---|---|---|---|---|
| Render instance type | Standard, 1 vCPU / 2 GB, always-on | 563 MiB RSS at 800 players is over 512 MiB; review worker needs headroom; free sleeps and throttles | `CAPACITY_2026-12.md` section 2; `tournament-v2-capacity.md` section 6; `hosting-cost-plan.md` C3 | paid (repo says about $25/month, Unverified) | R1, R7, R8 |
| Instance count / scaling | 1 / off | Rooms, queue, presence, limits in memory; no sticky routing | `tournament-launch/README.md` gate 2; `queueService.ts:40`; `presenceRegistry.ts:9` | free | R1 |
| Region | Same as Supabase | Many sequential DB round trips per action; 134-334 ms probe seen | `/ready` samples 2026-12-20; region not in repo | free | S2 and R1 side by side |
| Health check path | `/ready` (fall back to `/health` if Render restarts on sustained failure) | Gate a new instance on writer epoch and DB; avoid restart loop in a DB outage | `registerHealthRoutes.ts` (epoch comment, 2 s probe) | free | R11, Render docs check |
| Shutdown grace / delay | 60 s or more, never under 30 s | Server drain budget is 25 s | `gracefulShutdown.ts:14` | free | R14 |
| Auto-deploy | On for `main`, with a rule to deploy server code only when `gamesInProgress` is 0 (or switch to manual deploys) | Deploy briefly drops live connections (about 1-5 s reconnect; 50 s tail at 1,600) | `CAPACITY_2026-12.md` section 5; `tournament-launch/README.md` | free | R14 |
| Persistent disk | None | All state in Supabase; one local append file only | `stats/matchLog.ts:98` | free | confirm nothing reads `matches.jsonl` |
| Keep-awake monitor | Keep UptimeRobot `/ping`, add `/healthz` with phone alert | Sentry cannot report a dead server | `hosting-cost-plan.md` B7; `HARDENING_PLAN.md` T-17 | free | R16 |
| `NODE_ENV`, `SUPABASE_URL`, `SUPABASE_SERVICE_KEY` | Set | Boot check errors without them | `envSchema.ts` | free | R6 |
| `SENTRY_DSN` | Set (it is) | Errors invisible without it | `sentry-alerting-setup.md` section 0 | free (Developer plan) | Sentry test event |
| `ADMIN_SECRET` | Leave unset until AU-6 done | Fail-closed admin endpoints | `PRE_LAUNCH_HARDENING.md` section 4 | free | `/ready` `recommendedEnv` shows false, expected |
| Dev-scope env vars | None set in production | Boot check warns | `envSchema.ts` dev scope | free | Boot log |
| `LIVE_SESSION_LOG_ENTRIES` (S1) | Decide before marketing; off today | 95.7 % of DB bytes are snapshot upserts; -83 % measured | `CAPACITY_2026-12.md` section 4; `hosting-cost-plan.md` section 7; `/health` | free to flip, Tier C | V4, V5, dev chaos run, then `/health` |
| Review flags | Already on (`reviewSweep`, `reviewBoundedExact`) | Owner decision O12 | `/health` 2026-12-20 | free | `/health` `reviewSweepStatus` |
| Supabase plan | Pro | Backups, no 500 MB cliff, no pause | `hosting-cost-plan.md` C2; `multiplayer-status.md` section 6 | paid (repo says $25/month incl. $10 compute credit, 2026-10-04) | S1 |
| Supabase compute | Pro default, triggers in 3.10 | Write path saturates first, real figure not measured | `CAPACITY_2026-12.md` section 3 | paid add-on only if triggered | S4, S13 |
| Backups | Daily on; decide PITR deliberately; monthly off-site `pg_dump` | O5 never verified | `LAUNCH_V1.md` O5 | paid (PITR add-on; price not in repo) | S3, restore drill |
| Custom SMTP | Resend on the production auth project; emails per hour about 100 | Built-in mailer is test-only | `support-and-smtp-runbook.md` section 2 | free tier (repo: 3,000 a month) | S8, S14 |
| DMARC | Exactly one `_dmarc` record, `p=none` with `rua` | Two records invalidate it | `zoho-mailbox-guide.md:22` | free | DNS check script prints "exactly one" |
| Auth URLs | Site URL `https://playracehorse.com`; two redirect patterns | Reset links from the app open the website | `support-and-smtp-runbook.md` section 3 | free | S9 |
| Signup CAPTCHA | Deferred, record the posture | Maintainer decision | `PRE_LAUNCH_HARDENING.md` section 4 item 2 | free | S10 |
| RLS | Verify, no change | Server uses service role; browser reads are RLS-bound | `account_identity_rls_hardening`; `security-posture.yml` | free | V7, V8 |
| Moderation migrations (2) | Apply, then 14-item check | Guideline 1.2 evidence | `owner-checklist-db-and-moderation.md` | free | V4, preflight/verify/smoke SQL |
| E2 cascade migration | Apply | Account deletion removes review jobs | `LAUNCH_STATUS.md` 2a | free | V6, S16 |
| Project pausing | Not applicable on Pro | Free pauses after a week idle | `hosting-cost-plan.md` section 1 | free | S1 |
| Region (Supabase) | Choose and record next to Render's | Not in repo | `dev-supabase-project.md:41` | free | S2 |

## 5. What I could not determine

1. **The current Render plan, region, instance count, health check path, shutdown delay, auto-deploy setting and log retention.** None is
   in the repo (there is no `render.yaml` or Render config file). I inferred "free-tier shape" only from `/health` showing a 0.15-CPU cgroup
   quota and 122 MB RSS.
2. **The Supabase plan, region, compute size, backup state, PITR, auth settings (email confirmation, rate limits, SMTP configured or not,
   Site URL, CAPTCHA) and usage.** Dashboard only.
3. **Which migrations are applied in production** beyond the four facts `/ready` and `/health` imply (writer-epoch fence, Daily Fritz events
   and authority schema, room match logs, review sweep functions). Run V4-V6.
4. **Whether the Render and Supabase regions match**, and whether the 134-334 ms Render-to-Supabase probe is CPU throttling, region
   distance or PostgREST cold connections. One probe type, six samples.
5. **Render's current behaviour** for a failing health check on a live service, the termination grace default, overlap timing during a
   zero-downtime deploy and the exact plan names, sizes and prices. I have no authenticated or documentation fetch for them in this
   session; everything labelled general knowledge needs checking.
6. **Compiled build versus `tsx` memory and CPU**, and a Render vCPU's speed. Not measured (`CAPACITY_2026-12.md`; the factor of 2 is an
   assumption in `tournament-v2-capacity.md`).
7. **Stored database bytes per finished game** and **autovacuum behaviour under the snapshot upsert churn.** Only request bytes and WAL
   share were measured. Run V2 and V3 after a week of real traffic.
8. **Whether Supabase bills or throttles on the roughly 345 GB a month sent to it per 1,000 games a day**, and whether Render bills that
   outbound traffic. Not measured, and the cost plan marks its two assumptions as unconfirmed.
9. **Supabase's real PostgREST pool and write-path saturation point.** The harness used a loopback PostgREST with a pool of 20.
10. **Whether the capacity harness ran with S1 on or off** (assumed off) and how much of `CAPACITY_2026-12.md` phase 1 S1 already delivers.
11. **Whether `matches.jsonl` (the local append file) is read by anything**, and whether production still writes it.
12. **Whether the moderation code is already deployed** (a Sentry message path is "live" per `LAUNCH_STATUS.md`) while its tables are listed
    as not applied. Resolve with V4 and the live check.
13. **The state of `TOURNAMENTS_ENABLED`, `MP_RECORDS_ENABLED`, `DF_HAND_RECORDS_ENABLED`, `PROGRESS_SYNC_ENABLED` on Render.** Only the
    `/health` flags (review, S1) are visible from outside.
14. **Real-world concurrency at launch.** All capacity statements are per concurrent connected player on a laptop-class machine.
