# Capacity measurements, December 2026 (phase 0: measure)

Status: measurement only. Nothing in the server, schema or deploy was changed. Everything below was produced by the harness in
`server/scripts/loadtest/` against a local stack; anything not measured is marked **NOT MEASURED**.

## 1. What was measured, and on what

| | |
|---|---|
| Machine | Apple M2, 8 cores (4 performance + 4 efficiency), 8 GiB RAM, macOS, Node v25.4.0 |
| Server under test | `server/src/index.ts` run through `tsx` (not the compiled `dist`), `NODE_ENV=production`, one process, one core of JS |
| Database | scratch PostgreSQL 16 on loopback, built from the repo's real migrations (the terminal-completion schema script plus the 2026-11-01/02 game-record and progress migrations), behind a local PostgREST 14.4 (pool of 20) and a counting proxy ("gateway") |
| Auth | a loopback stand-in for Supabase Auth (tokens of the form `syn.<uuid>`), not the e2e shim; the server's real token-verification path runs against it |
| Players | Socket.IO clients speaking the real room protocol, 2 players per room, 1.8 s mean (plus 0.7 s floor) think time, first-legal-play policy using the server's own `legalMoves` (produced by game-core), 30-point private rooms |
| Mix per level | 70 % active pairs, 20 % churn pairs (each player drops and re-joins every 20-60 s), 10 % idle identified sockets; one SIGTERM restart of the server at 62 % of the run |
| Run length | 300 s per level (240 s for profiled and SIGKILL runs); steady state = after ramp, before the restart |

Not production, not the shared dev Supabase project, no credentials. No hosted service was contacted.

Cores used (all on the same 8-core machine, sampled from `ps` every 2 s): server (1 process, counted separately), gateway, PostgREST,
Postgres (postmaster plus backends) and 1-10 load-generator worker processes (160 players each). At 800 players the stack under test
used about 1.3 cores in total (server 0.40 + gateway 0.09 + PostgREST 0.31 + Postgres 0.41 + load generators 0.09); at 1600, about 2.6
cores. The remaining cores were shared with other work on the machine (section 6).

## 2. Headline numbers

Move ack latency is the time from `game:action` emit to its ack at the client (loopback, so it contains no network). Event-loop lag is
`monitorEventLoopDelay` (10 ms resolution, the resolution subtracted), sampled once a second inside the server.

| Players | Ack p50 / p95 / p99 (ms) | Loop lag p99, median window / worst window (ms) | Server CPU mean / p95 (of 1 core) | RSS peak (MiB) | DB write req/s | Request bytes to DB | WAL | Gateway-to-DB p99 (ms) | Reconnects (rejoined ok) |
|---|---|---|---|---|---|---|---|---|---|
| 50 | 2.7 / 11.9 / 25.4 | 2.1 / 22 | 7 % / 17 % | 194 | 26 | 0.86 MiB/s | 161 KiB/s | 15 | 115 (108) |
| 100 | 2.9 / 8.0 / 14.6 | 2.1 / 23 | 11 % / 18 % | 247 | 51 | 1.7 MiB/s | 316 KiB/s | 18 | 241 (228) |
| 200 | 2.2 / 6.6 / 11.5 | 2.3 / 13 | 18 % / 28 % | 384 | 106 | 3.3 MiB/s | 611 KiB/s | 26 | 460 (440) |
| 400 | 1.8 / 8.2 / 27.9 | 1.6 / 57 | 22 % / 37 % | 507 | 201 | 6.5 MiB/s | 1.2 MiB/s | 46 | 926 (880, 2 failed) |
| 800 | 1.8 / 34.8 / 110.8 | 2.5 / 210 | 40 % / 71 % | 563 | 394 | 12.3 MiB/s | 2.3 MiB/s | 68 | 1843 (1748, 0 failed) |
| 1600 | 36.0 / 1399 / 2377 | 3.8 / 2058 | 81 % / 124 % | 765 | 595 | 17.3 MiB/s | 3.3 MiB/s | 799 | 3433 (3217, 4 failed) |

Rows 50-400 are from one run each with the server's default limits. Rows 800 and 1600 are from a run with one limit raised (see
section 6). Neither 800 nor 1600 was repeated unprofiled, so run-to-run variance at those levels is **NOT MEASURED** (a profiled
run of 800 showed p95 466 ms, but the profiler and a busy machine inflate it; do not read that as variance of the table).

Highest level reached: **1600 players** (720 rooms playing, 320 idle sockets). 800 was the requested ceiling; 1600 was added because
nothing had saturated at 800. 3200 was not attempted (free memory was close to zero with other work running, and the harness already needed
10 worker processes).

What the table says, and no more:

- Up to 800 players the server stayed under half of one core and move acks stayed under 120 ms at p99, with every re-join
  succeeding after a graceful restart at 800 (2 of 880 failed at 400; see section 5).
- Between 800 and 1600 players the system left its comfortable region: p95 ack went from 35 ms to 1.4 s, the server logged 321
  failed live-session persists and 381 uncommitted live moves, 17 clients were told "Move couldn't be saved", and the event loop
  stalled for up to 2 s.
- Server CPU per player was about the same at 400, 800 and 1600 (0.55, 0.50 and 0.51 milli-cores per player), so the degradation at
  1600 is not the server simply running out of CPU on one core; see the bottleneck ranking.

Per core, as measured on this M2 (a Render vCPU is **NOT MEASURED** and will differ): about 0.5 milli-cores of server JS per connected
player at this mix, i.e. 800 players = 0.40 core. Memory: RSS grew by roughly 1.0 MiB per live room between boot and steady state at
800 players (375 MiB over 360 rooms, 800 sockets), and 0.74 MiB per room at 1600; these include socket buffers and V8 slack, so they
are upper bounds for the room object itself. Note that RSS peaked at 563 MiB at 800 players under `tsx`; whether the compiled build
fits a 512 MiB instance is **NOT MEASURED**.

## 3. First bottleneck at each level

"Proven" below means a profile, a Postgres statistics table or a counter that shows it; otherwise it says so.

- **50-400 players: no resource is near a limit.** Server 7-22 % of a core, ack p99 under 30 ms. The dominant consumer at every level is
  the same: the room-snapshot upsert (section 4). At 400 it already sends 6.5 MiB/s to the database. A server profile at 400 shows the
  process 83 % idle, with persistence the largest application consumer (2.5 % in `roomLivePersistence.ts`, 3.6 % `structuredClone`).
  Proven by profile and gateway counters.
- **800 players: the snapshot write path.** Server 40 % of a core mean (71 % p95), event-loop worst-window p99 210 ms. A profile of a
  run at 800 shows the main thread 49 % idle, and the persistence path the largest application consumer: `structuredClone` 10.1 %
  (6.4 % from `captureRoomLifecycleSnapshot`, 1.8 % from `buildLiveSessionRow`, 1.4 % from `serializeRoomShell`),
  `persistLiveSessionRowNow` 3.4 %, `assertJsonSerializable` 2.8 %, body encoding and socket writes about 3.5 %, together roughly 40 %
  of the busy time (19.8 % of wall time out of about 51 % busy). Profile: `analyze-profile.ts` and `analyze-callers.ts` on `prof-800-gen1`. The profiler itself slows the
  run, so use it for shares, not absolute latency.
- **1600 players: the database write path saturates and pushes back into the server.** Evidence, all from the 1600 run: Postgres
  `pg_stat_statements` shows the `room_live_sessions` upsert at 197 s of 240 s total execution time (mean 3.0 ms per call against 0.1-0.2 ms
  for the other statements; 65 216 calls); the gateway saw p99 823 ms on that route (p50 5 ms); PostgREST used 0.65 core and Postgres
  0.74 core; the server logged 26 631 slow or failed Supabase calls. Postgres per-statement
  execution is not the slow part for most statements; the time is spent queueing behind large request bodies (PostgREST parse plus
  the 100-200 KB TOASTed row write). Whether Supabase's own PostgREST pool and network behave the same is **NOT MEASURED**: this was a
  loopback hop with a pool of 20 connections, not Supabase.
  A separate 1600 run with the profiler on collapsed (only 322 of 1600 clients connected) and is discarded; it is not used above.

## 4. The write path, exactly

Measured by `writepath.ts` and `analyze-writepath.ts`: one pair playing four complete 30-point games against the same stack, with every
database request logged (method, table, request bytes, size of each top-level field). Games lasted 60-139 s and 57-125 actions; actions
here are MOVE, DRAW and PASS submitted by a player.

| | Requests | Request bytes |
|---|---|---|
| Per action (mean of 4 games, 360 actions) | 3.3 | 127 KB |
| Per hand (mean, 15 hands, hands counted from the first seat's view) | 79 | 3.06 MB |
| Per 30-point game (range over 4 games) | 192-406 (mean 298) | 5.9-19.7 MB (mean 11.5 MB) |

Where the bytes go, summed over the 4 games:

| Request | Per game | Mean size | Share of bytes |
|---|---|---|---|
| `POST room_live_sessions` (full snapshot upsert, one per action plus a few per hand) | 102.5 | 107 KB | 95.7 % |
| `PATCH room_live_sessions` (game end) | 1 | 161 KB | 1.4 % |
| `POST rpc/complete_ghost_rating_v2` | 2 | 72 KB | 1.2 % |
| `PATCH ghost_profiles` | 1 | 127 KB | 1.1 % |
| `POST room_command_receipts` (one per action) | 90 | 299 B | 0.2 % |
| `POST mp_authority_events` (about one per action) | 93 | 256 B | 0.2 % |
| everything else (ranking, match log, activity, `matches`) | a handful | small | under 0.3 % |

The snapshot is not a constant size. Within a game the `room_shell` field grows from about 1 KB to 225 KB and the `events` field from
2 KB to 76 KB, about 2.3 KB larger per action, and it resets only when a new game starts. Because every action rewrites the whole row,
bytes per game grow with the square of the number of actions, which is why the 125-action game wrote 19.7 MB and the 57-action game
5.9 MB. Postgres side at 800 players: about 3.1 tuples inserted, 0.4 updated and 2.4 deleted per write request (365 457 / 45 287 / 279 288
tuples over 300 s, all tables including trigger-maintained ones) and WAL of about 18 % of the request bytes. Autovacuum behaviour under this churn is **NOT MEASURED**.

Bytes the server receives from clients are small by comparison: state updates delivered to clients were 0.66 MB/s at 800 players,
against 12.3 MiB/s sent to the database.

Outbound arithmetic, from the table above and not a plan limit: a server that sends 11.5 MB per game to its database sends about
345 GB a month per 1 000 games a day. Whether that bills or throttles on the real hosting plans is **NOT MEASURED**.

Single pair at 30-point games only: 60-point games (the other allowed private-room length) were **NOT MEASURED**; by the growth rule
above they write more than twice as much per game.

## 5. Restarts and reconnects

One graceful (SIGTERM) restart per level, with the clients reconnecting and re-joining their rooms:

| Players | Stop (ms) | Boot to healthy (ms, warm `tsx` cache) | Re-join ok / failed | Re-join time p50 / p95 / max (s, includes the client's 0.5-4 s random backoff) | Acks refused as `server_shutting_down` |
|---|---|---|---|---|---|
| 50 | 412 | 1586 | 108 / 0 | 2.8 / 4.6 / 5.0 | 4 |
| 100 | 194 | 1513 | 228 / 0 | 2.9 / 4.7 / 6.2 | 2 |
| 200 | 39 | 1512 | 440 / 0 | 2.5 / 4.7 / 5.0 | 0 |
| 400 | 562 | 2682 | 880 / 2 | 3.7 / 7.2 / 10.0 | 30 |
| 800 | 73 | 1602 | 1748 / 0 | 3.0 / 4.8 / 7.8 | 0 |
| 1600 | 3462 | 11551 | 3217 / 4 | 7.8 / 24.5 / 50.1 | 418 |

A hard kill (SIGKILL) was run once, at 200 players: 391 re-joins, 0 failed, p50 2.9 s, p95 4.6 s, post-restart ack p99 23 ms. Boot times
here are with `tsx` caches warm and an empty database queue; a cold Render deploy, its health-check wait and the overlap between old and
new instances are **NOT MEASURED**. The 2 failed re-joins at 400 were `snapshot_missing_roster`; the 4 at 1600 were 2 `server_shutting_down` and 2 "Room is full".
The first and last are a correctness question for a separate investigation, not a capacity number.

## 6. Validity: background load and one raised limit

Other agents ran builds and browsers on the same machine throughout. Per run the harness records `uptime` load averages and the top 5
non-harness processes at start and end (in each `level-N.json`). Mean background CPU (sum of `ps %cpu` of everything outside the
harness, a decayed average) was 204 % at 50 players, 124 % at 100, 74 % at 200, 137 % at 400, 164 % at 800 and 173 % at 1600, with
load averages up to 16.8 at the end of the 800 run. Every level exceeded the ~10 % of one core re-run threshold, so no level meets that
rule and none was repeated clean; treat all latency tails (p99, worst-window loop lag) as upper-biased and the CPU-per-player ratios as
less affected. The 1600 result in particular overlapped heavy outside work (Playwright and Chrome processes at 40-100 % each).

The harness shares one source address (127.0.0.1) for every simulated player. Before a socket identifies, the server limits socket
events per address (the default limit is 600 a minute), and at 800 players with the default limit the clients hit it: identify calls
returned `rate_limited`, clients sat in retry loops and the run measured about 0.12 moves per player-second instead of 0.17. For rows
800 and 1600 the runner sets `LIMIT_DEFAULT_MAX=1000000` (one environment variable, all per-user limits unchanged). Rows 50-400 used
the default and showed no identify failures in their setup counters, but the identify-failure counter was added after those runs, so
that is inferred from the absence of stuck setups, not counted.

Other caveats that bear on reading the numbers:

- The compiled game-core build in the shared `node_modules` did not match the committed source (the server logs this at boot), so the
  engine that served these games may be stale. Game outcomes were not checked.
- Games ended mostly by `room:leave` at the end of a level or at the restart (roughly 20-40 % completed); completed-game counts are not
  a throughput figure.
- The scratch schema is the repo's migrations, but at every game end one `mp_authority_events` insert (`private_game_over_persist_succeeded`)
  is rejected by that table's check constraint in this schema. It is logged and non-fatal, and is the "persistence failed" count in
  the server logs (209 at 800 players, one per game). Whether production's constraint matches is **NOT MEASURED**; it should be
  checked against the live schema.
- Matchmaking queues, spectators, emotes, friends/presence fan-out, tournaments, Daily Fritz and the review engine were not exercised
  (private rooms only). The Daily Fritz tables are absent from the scratch schema, so its recovery sweeps log failures that are
  unrelated to this load.
- Client-side ack timing includes the load generators' own scheduling (their event-loop p99 was about 3-5 ms, max up to 287 ms).

## 7. Ranked bottlenecks

1. **Full-row room snapshot upserts (95.7 % of database bytes).** Per action the server clones the room, serialises it, encodes it and
   sends 100 KB or more, and the size grows through the game. It dominates server CPU in the persistence path (roughly 40 % of busy time at
   800), PostgREST/Postgres CPU, WAL and outbound bytes. Measured at every level.
2. **Server main-thread cost of building those snapshots** (`structuredClone` of the room, JSON checks, encode): 10 % of wall time in
   `structuredClone` alone at 800 players. It is on the same thread as the sockets, which is why event-loop stalls start here.
3. **Database-path queueing above roughly 800 players** (1600 run: 823 ms p99 on the snapshot route, "Move couldn't be saved" errors).
   Measured on a loopback PostgREST with a pool of 20; Supabase's real figure is **NOT MEASURED**.
4. **Event-loop stalls and GC at 1600** (worst-window p99 2 s, heap 617 MiB). Not profiled separately; the garbage collector took
   1-4 % of wall time in the profiled 800 and 1600 runs.
5. **Restart cost grows with live rooms** (stop 3.5 s and boot 11.6 s at 1600 versus 0.04-0.6 s and 1.5 s at 800 or below).
6. **Per-address default limit on pre-identify events** throttles many players behind one address in a test; whether real traffic
   (schools, offices, carrier gateways) reaches it is **NOT MEASURED**.

## 8. Phased plan

Estimates are labelled: "measured" means taken from the tables above, "estimated" means my reasoning and not a result.

| Phase | Change | Gain | Effort | Risk |
|---|---|---|---|---|
| 1. Write-volume reduction | Stop rewriting the whole room row per action: append the action to the existing event log and write a full snapshot only at hand boundaries or every N actions; if the full row stays, strip the `room_shell` fields already present in `events` and `game_state`. Keep a kill switch and a rollback flag. | Up to about 95 % fewer database bytes (estimated; the snapshot is 95.7 % of bytes, measured, and the per-action receipt and event rows are about 0.5 KB). It also removes the quadratic growth and most of the persistence CPU on the main thread (estimated from the 800-player profile). | Medium to large: touches recovery and rehydration on rated-game paths | High: rated games and crash recovery depend on the snapshot; needs the independent review, chaos restart runs and a mixed-version check before it ships; changes the MP-JIT durability window |
| 1b. Cheaper clone | Replace `structuredClone` of the room in `captureRoomLifecycleSnapshot` with a targeted copy of what is persisted. | Part of the 10 % wall time (estimated, depends on what the snapshot really needs) | Small | Medium: easy to drop a field |
| 2. Drain-style deploys | On SIGTERM stop accepting new rooms, finish or hand off active hands, announce shutdown, then exit; roll one instance at a time with overlap. | Removes deploy-time `server_shutting_down` refusals (30 at 400 players, 418 at 1600, measured) and the up-to-50 s re-join tail at 1600. Does not change steady-state capacity. | Small to medium | Low to medium: Render's overlap and health-check behaviour is **NOT MEASURED** |
| 3. Vertical scale | Bigger instance (more memory first: 563 MiB RSS at 800 players under `tsx`; more CPU only matters after phase 1). | Up to the point where one thread saturates; server CPU grew linearly at about 0.5 milli-cores per player here (measured at 400-1600), which puts one-core saturation well above 800 on this machine, but the database path failed first, so scaling the server alone does not move the 1600-player failure | Small | Low; cost not assessed; Render plan sizes and vCPU speed **NOT MEASURED** |
| 4. Shard rooms across instances | Route each room to one instance (consistent hashing on room code, shared presence), keep per-room ordering. | Needed only when one process is the limit; not reached in these runs | Large | High: cross-instance presence, friend invites, spectators, reconnect routing and the tournament scheduler all assume one process today (assumption from the module map, not audited here) |

Design for phases 1 and 2: `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md`. Note: an append-instead-of-snapshot mode for the logs already exists, merged and off (`LIVE_SESSION_LOG_ENTRIES`, S1); this harness ran with it off, so the table above is the flag-off baseline and S1 on versus off is NOT MEASURED here.

Suggested order: phase 1 (and 1b) first, because every other limit measured here is downstream of write volume; phase 2 alongside
because it is cheap; revisit 3 and 4 only after re-running this harness on the result.

## 9. Reproducing

Everything is in `server/scripts/loadtest/` (tooling only; no server code changed). From a worktree that shares `node_modules`:

1. Scratch Postgres 16 on a loopback port, then the repo's schema:
   `PGHOST=127.0.0.1 PGPORT=<port> PGUSER=postgres TERMINAL_TEST_SCHEMA=pre-contract server/scripts/setupTerminalCompletionTestDb.sh racehorse_cap`
   then apply `supabase/migrations/2026-11-01_game_records.sql`, `2026-11-02_game_records_multiplayer.sql`, `2026-11-02_player_progress.sql`,
   `create extension pg_stat_statements` (needs `shared_preload_libraries`), and insert synthetic users into `auth.users` with ids
   `00000000-0000-4000-8000-<12-digit index>`.
2. A PostgREST binary pointed at it (`db-schemas = "public"`, `db-pool = 20`, the same JWT secret used to sign the service key).
3. `tsx server/scripts/loadtest/gateway.ts <port> <postgrest-url> <psql-url>`; put a service-role JWT in `$LT_STACK_DIR/key.txt`.
4. `LT_STACK_DIR=<dir> tsx server/scripts/loadtest/runner.ts --players 400 --seconds 300 --restart sigterm --out <dir>`
   (`--restart sigkill|none`, `--profile` for `--cpu-prof`). `summarize.ts <dir>` prints the tables; `analyze-profile.ts` and
   `analyze-callers.ts` read the `.cpuprofile`; `writepath.ts` plus `analyze-writepath.ts` produce section 4.

The runner refuses to start with under 3 GiB free disk, refuses non-loopback targets, and truncates only the scratch database's room
tables between levels. Raw per-level JSON (with per-second CPU/lag series) is kept outside the repository.
