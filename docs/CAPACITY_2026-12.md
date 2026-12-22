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

## 10. S1 (`LIVE_SESSION_LOG_ENTRIES`) measured off versus on (2026-12-21)

Section 8 and `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md` said S1, the append mode that already exists in the code and is OFF in production,
had not been measured with this harness (the runs above had it off). This section measures it. **Same machine, same harness, same stand-in
database, same seeded load pattern; S1 off versus on. Nothing here touches Supabase or Render.**

**Setup.** Apple M2, 8 cores, 8 GiB, Node 25.4, server under `tsx` (not the compiled build), local Postgres 16 built from the repo's migrations
(`setupTerminalCompletionTestDb.sh`, which includes `2026-10-05_room_live_session_entries.sql` and the 10-16 fence), PostgREST 16.8 with a pool of 20,
and the counting gateway. 300 s per run, one `SIGTERM` restart mid-run, `LT_SEED=1` (new: the players' behaviour is repeatable; the server's own
shuffle is not seeded, so the dealt games differ). Mix as in section 1: 70% active pairs, 20% pairs that drop and rejoin, 10% idle. The flag was
confirmed active: `room_live_session_entries` held 14,161 / 53,446 / 87,376 rows at the end of the S1-on runs at 200 / 800 / 1,600 players and 0 when off.

### Results (S1 off -> on)

| | 200 players | 800 players | 1,600 players (run 1) | 1,600 players (rerun) |
|---|---|---|---|---|
| Move ack p50 / p95 / p99 (ms) | 2.4 / 7.6 / 13.6 -> 2.1 / 5.5 / 8.7 | 1.5 / 5.4 / 9.6 -> 1.1 / 3.2 / 6.2 | 2.1 / 38.6 / 156.2 -> 1.1 / 6.2 / 39.8 | 2.8 / 99.8 / 247.7 -> 1.1 / 5.0 / 21.1 |
| Ack p99 after the restart (ms) | 17.4 -> 11.3 | 26.9 -> 9.1 | 102.5 -> 67.2 | 232.3 -> 86.2 |
| Server CPU mean / p95 (% of one core) | 15 / 24 -> 14 / 17 | 32 / 46 -> 25 / 39 | 73 / 103 -> 47 / 74 | 80 / 116 -> 48 / 73 |
| Server RSS, steady max (MiB) | 369 -> 422 | 578 -> 685 | 646 -> 932 | 610 -> 960 |
| Server heap, steady max (MiB) | 255 -> 277 | 302 -> 470 | 344 -> 643 | 390 -> 621 |
| Event-loop lag p99 / worst 30 s window (ms) | 1.7 / 19 -> 1.4 / 9 | 2.1 / 45 -> 1.3 / 33 | 2.7 / 278 -> 2.1 / 66 | 3.1 / 278 -> 2.1 / 59 |
| DB requests (total, per second) | 36,329 (118/s) -> 36,090 (118/s) | 139,382 (456/s) -> 141,062 (462/s) | 267,562 (872/s) -> 266,415 (868/s) | 261,954 (856/s) -> 266,931 (871/s) |
| **DB request bytes (total, MB/s)** | 1,054 MB (3.4) -> **185 MB (0.6)** | 4,157 MB (13.6) -> **742 MB (2.4)** | 7,970 MB (26.0) -> **1,338 MB (4.4)** | 7,758 MB (25.4) -> **1,365 MB (4.5)** |
| Request bytes change | **-82.4%** | **-82.1%** | **-83.2%** | **-82.4%** |
| WAL written (MB) | 191 -> 123 (-36%) | 749 -> 529 (-29%) | 1,483 -> 947 (-36%) | 1,435 -> 976 (-32%) |
| Per game *started*: requests, bytes | 224, 6.51 MB -> 219, 1.12 MB | 230, 6.86 MB -> 225, 1.18 MB | 230, 6.85 MB -> 221, 1.11 MB | 224, 6.65 MB -> 220, 1.13 MB |
| Reconnects / rejoined / rejoin failed | 467 / 435 / 0 -> 470 / 444 / 0 | 1,843 / 1,747 / 1 -> 1,855 / 1,758 / 1 | 3,607 / 3,418 / 1 -> 3,611 / 3,427 / 6 | 3,605 / 3,405 / 9 -> 3,593 / 3,399 / 4 |
| Ack errors (excluding `server_shutting_down`) | 0 -> 0 | 0 -> 2 `Player seat not found` | 4 -> 18 (11 seat not found, 7 room not found) | 6 -> 37 (24 seat not found, 13 room not found) |
| Database size at the end (MB) | 66.1 -> 64.5 | 237.5 -> 219.2 | 524.3 -> 411.7 | not recorded |

"Per game started" divides by every game that began, including the 20% of pairs the harness deliberately abandons, so it is about 3x lower than the
4-complete-games figure in section 4 (11.5 MB per complete 30-point game with S1 off); the comparison that matters is the off versus on ratio of the
same measure. **Requests do not fall (about 220 per started game either way): S1 reduces bytes, not request count.**

### Restart recovery with S1 on (and off), `server/scripts/rankedRestartChaos.ts`

A real two-player ranked match (winning score 5, "cert mode") is played to a few moves, the server process is **SIGKILLed**, restarted, both
players rejoin, and the match is played to game over. Four variants, each passed: with and without S1, and with and without one more action
racing the kill. The script now also compares the recovered state with the **last state the clients saw before the kill** (15 top-level fields of
the game state, ignoring volatile timestamps and sorting object keys, because the stored copy goes through a `jsonb` round trip that re-orders keys).

| Variant | Storage after the kill | Last seen vs recovered sequence | State compared | Rejoin | Ranked rows | Archive |
|---|---|---|---|---|---|---|
| S1 off, action racing the kill | full row | 12 vs 12 | identical | host hydrated from the database | 2, one per player, Glicko applied | contiguous 1..30 |
| S1 on, action racing the kill | entries | 14 vs 14 | identical | hydrated | 2, Glicko applied | contiguous |
| S1 off, no action in flight | full row | 11 vs 11 | identical | hydrated | 2, Glicko applied | contiguous |
| S1 on, no action in flight | entries | 10 vs 10 | identical | hydrated | 2, Glicko applied | contiguous |

In every variant: each seat's stored move log passed strict verification, no `private_move_log_verification_failed` event, one `matches` row, and
the script deleted everything it created (0 leftovers). The script fails if the recovered sequence is behind the last sequence the clients saw
(an acknowledged state lost), or if the sequences are equal and any compared field differs. The graceful `SIGTERM` restarts inside the load runs also
rejoined (3,399 to 3,427 rejoins at 1,600 players with S1 on).

### What this shows, and what it does not

- **Shown (on this machine, this stand-in database, one seeded run per cell and one rerun at 1,600):** S1 cuts database request bytes by about 82 to
  83% at every level, WAL by about 30 to 36%, server CPU by about 5 to 35%, and the 1,600-player tail (p99 156 and 248 ms off; 40 and 21 ms on).
  Recovery after a hard kill is correct in all four variants, including a finished ranked game.
- **Cost:** server **memory goes up with S1**: peak RSS +14% at 200 players, +19% at 800, +45 to 57% at 1,600 (heap +9% / +56% / +59 to 87%). The cause
  was not investigated. On the plan the readiness doc recommends (2 GB) that is fine at these loads; on 512 MB it was already over without S1 at 800.
- **Watch item:** at 1,600 players with S1 on there were more `Player seat not found` and `Room not found` acks around the restart (18 and 37 versus 4
  and 6) and a few more failed rejoins (6 and 4 versus 1 and 9: no consistent direction). The numbers are small (under 0.2% of rejoins) and may be noise;
  they are not explained.
- **Not shown:** anything about real Supabase (its PostgREST pool, network, `persist_room_live_session` under real latency); production data
  volumes; flipping the flag **mid-game** and restarting (not tested: all rooms started under one setting); more than one match per chaos variant;
  60-point games; tournaments, Quick Match queues and Daily Fritz. The harness does not attribute PostgREST and Postgres CPU in this stack (they show
  as "background"), so the "background CPU" in the raw result files includes the database work and is higher when S1 is off; the external load on the Mac
  (Chrome, Time Machine, system services) was moderate and is recorded in each result file (`bgStart.top5`).
- **Disturbed runs:** the first 1,600-player S1-off run had the highest background figure (207% of a core) and the longest tail, so both 1,600 runs
  were repeated; the repeat gave the same conclusion (S1-off tail worse, not better).

### Unexplained gap with phase 0 (read before relying on the tail-latency numbers)

Section 10's S1-**off** tails are far below this document's phase 0 tails for the same nominal setup: **800 players: p99 9.6 ms here versus 110.8 ms in section 2; 1,600 players: p99 156 ms and 248 ms here (two runs) versus 2,377 ms in section 2** (p95 38.6 and 99.8 ms versus 1,399 ms). The harness code, mix (70/20/10), think time (mean about 2.5 s) and 30-point rooms are the same; the differences I know of are the seeded load, the freshly built database, and the background load, which was heavy in both. **I have not explained the gap**, so:

- **Still holds (does not depend on latency):** the DB request-byte reduction (-82% to -83%, measured per run from the gateway's counters, consistent in all seven S1-on/off pairs); WAL; the unchanged request count; that the whole-room snapshot upsert dominates bytes; the memory increase with S1; the four hard-kill recovery results and their state comparison.
- **Provisional:** that S1 improves tail latency at 1,600 players (156 and 248 ms off versus 40 and 21 ms on). At 800 and 200 players both modes are already fast. A same-session rerun of S1 off and on at 800 and 1,600 under the phase 0 conditions is needed before this is quoted; it is queued for the next measurement run.
- **Not affected:** nothing in section 8's phased plan depends on these tails; the plan's ranking rests on the byte and request numbers.

### Recommendation

S1 looks **safe to enable** on this evidence, as a staged change, not a switch to flip blind:

1. **Prerequisite:** the migrations `2026-10-05_room_live_session_entries.sql` and `2026-10-16_room_live_session_generation_fence.sql` must be applied in
   production. The server falls back to full-row writes with a warning if the RPC is missing (`roomLivePersistence.ts`), so a missing migration is
   safe, just ineffective. Whether they are applied is **not known** from the repo (read-only check: the `persist_room_live_session` function exists).
2. **Rollout:** set `LIVE_SESSION_LOG_ENTRIES=true` on the **dev** server first and run `npm run chaos:ranked-restart` against the real dev Supabase
   project (that run has not been done: this was a stand-in), then on production in a quiet hour, with the server on a plan with at least 2 GB.
3. **Rollback:** set `LIVE_SESSION_LOG_ENTRIES=false` (read per write, no redeploy of code; an env change restarts the Render service). New writes go back
   to full rows. **Not tested:** rooms that began under S1 and finish after the flag is turned off, and the reverse; do not flip the flag while games are
   in progress until that is tested.
4. **Watch after enabling:** server RSS (expect +15 to 50% at load), `Player seat not found` and `Room not found` ack errors around deploys, the entries table
   growth and its cleanup.

### Reproducing this section

Same stack as section 9 plus: `LT_SEED=1` for the same players' behaviour; `LIVE_SESSION_LOG_ENTRIES=true` in the runner's environment for S1 on;
`SUPABASE_URL=http://127.0.0.1:<gateway port> SUPABASE_SERVICE_KEY=<key.txt> VITE_SUPABASE_ANON_KEY=<key.txt> node --import tsx
scripts/rankedRestartChaos.ts` (optional `CHAOS_NO_INFLIGHT=1`) for the recovery check; the gateway now answers `/auth/v1/admin/users`, the password
token grant and user delete for that script (loopback only). Raw result JSON per run is kept outside the repository.

## 11. S1 off versus on, one quiet window (2026-12-21)

Window: **11:22:05 to 11:56:57 local**, one script, nothing else started by me (the first attempt, 11:17, was aborted: my own leftover CPU burners were still running, loadavg 88). Machine idle at start: 90.9% idle, loadavg 3.6. Stack built from nothing by `setup-local-stack.sh`; same session; `LT_SEED=1`; 1,600 players, 300 s, phase 0 mix, one SIGTERM restart at 62%. Background CPU (everything not belonging to the stack or load generators, from the runner's `ps` sampling): means 94, 52, 31, 67 percent of one core for the four 1,600 runs (the first includes Spotlight and CloudKit after the earlier burn-in), max 250-310; end-of-window machine CPU 94% idle. Not a perfectly quiet machine, and not production.

| run | ack p50 / p95 / p99 (ms) | post-restart p99 | server CPU mean | Postgres CPU | DB request bytes | RSS max | heapUsed max |
|---|---|---|---|---|---|---|---|
| S1 off, a | 2.0 / 17.4 / 65.3 | 2,346 | 71% | 81% | 7,241 MB | 610 MiB | 348 |
| S1 on, a | 1.0 / 4.4 / 176.8 | 112 | 46% | 39% | 1,311 MB | 950 MiB | 645 |
| S1 off, b | 1.8 / 11.6 / 55.9 | 46 | 68% | 78% | 7,818 MB | 723 MiB | 375 |
| S1 on, b | 1.2 / 7.2 / 45.8 | 91 | 49% | 42% | 1,241 MB | 930 MiB | 617 |
| S1 off, 800 (GC probe) | 1.5 / 5.5 / 9.5 | 16 | 37% | 36% | 4,130 MB | 492 MiB | 319 (after forced GC: 124) |
| S1 on, 800 (GC probe) | 1.1 / 3.2 / 6.1 | 9 | 31% | 20% | 833 MB | 405 MiB | 227 (after forced GC: 125) |

**Does the tail-latency improvement hold?** Partly. p95 improves in both pairs (17.4 -> 4.4, 11.6 -> 7.2) and server and Postgres CPU fall by about a third and a half. **p99 does not improve reliably**: 65 -> 177 in pair a (worse), 56 -> 46 in pair b. The section 10 claim "S1 improves tail latency at 1,600" is **not confirmed at p99**; keep only p95, CPU and bytes (-82% / -84%).

**Does phase 0's degradation reproduce?** **No.** S1 off at 1,600 gave p99 of 65 and 56 ms (section 2: 2,377 ms; section 10: 156 and 248 ms), event-loop lag p99 2.6 and 2.2 ms. The only slow figure is the first run's post-restart p99 (2,346 ms), not repeated in run b (46 ms). Likeliest reading remains that phase 0 ran on a contended machine (section 6), but this is an inference: three sessions with three different tails under "the same" settings means ack tail on this laptop is not a stable number, and only bytes, request counts and CPU should be quoted.

**Memory.** With S1 on, at 1,600 players RSS max was 950 / 930 MiB versus 610 / 723 off, and heapUsed 645 / 617 versus 348 / 375. At 800 the picture reversed (RSS 405 versus 492), and the heap that **survives a forced collection** is the same: 124 MiB off, 125 MiB on (first to last sample 92 -> 7 and 88 -> 7 MiB: it is not growing). So at 800 S1 retains nothing extra. The 1,600 gap is unexplained: it was measured without the forced-collection probe, so it may be uncollected garbage that V8 left because it had room. S1's own retained state is one `{length, last}` pair per log stream per room (`persistedLogLengthsByRoomCode`, `roomLivePersistence.ts`), which cannot account for hundreds of MiB. Not measured: after-GC heap at 1,600 (rerun with `LT_GC_PROBE=1`; expect ~10 min). Treat the +300 MiB as the planning figure until then.

**"Room not found." and "Player seat not found for socket." acks with S1 on.** Read from the server logs of the S1-on run b: every "Room not found." (32, one per distinct room) and every "seat not found" (151, over 37 s) was logged by the **restarted process** (pid 86612), none before the restart; with S1 off the same restart produced 1 and 1. Both messages come from a client acting on a room the new process has not yet hydrated (`getRoom` in `rooms.ts`) or whose seat has not yet re-attached to its new socket (`resolveActorSeatId`, `roomSession.ts`). They are acks to retriable actions, no state was lost (chaos runs above). Why S1 makes the window longer is **not proven**; the likely cause is that hydration with S1 reads the entries table in addition to the row (more round trips per room, 800 rooms at once). **Recommended fix (Tier C, not built):** make the game-action path await hydration of the room when it is not in memory, instead of failing at once.

**Restart chaos with flag flips** (`rankedRestartChaos.ts`, one real two-player ranked match, SIGKILL mid-hand, restart with the flag set as listed). All PASS: recovered state equals the last state seen (`differingFields: []`), two ranked rows with rating applied, archive contiguous.

| variant | game | kill at (sequence) | outcome |
|---|---|---|---|
| off -> off | 60 pts, 10 hands | 55 | pass |
| on -> on | 60 pts, 5 hands | 69 | pass |
| off -> on | 60 pts, 10 hands | 66 | pass |
| on -> off (rollback) | 60 pts, 12 hands | 68 | pass |
| off -> on, on -> off, with and without a request in flight | 5 pts | | 4 pass |

Limits: local Postgres/PostgREST, a gateway standing in for Supabase, one game per variant, tournament and Fritz paths not exercised.

Runbook: `docs/S1_ENABLE_AND_ROLLBACK.md`.

## 9. Reproducing

Everything is in `server/scripts/loadtest/` (tooling only; no server code changed). **One script builds the whole local stack from nothing** (added 2026-12-21; before that this section was a manual recipe that depended on files kept outside the repository):

```
server/scripts/loadtest/setup-local-stack.sh <new-empty-folder-outside-the-repo>
. <that-folder>/env.sh                        # from server/
node --import tsx scripts/loadtest/runner.ts --players 400 --seconds 300 --restart sigterm --out <that-folder>/runs/p400
LIVE_SESSION_LOG_ENTRIES=true node --import tsx scripts/loadtest/runner.ts ...     # S1 on
node --import tsx scripts/rankedRestartChaos.ts                                    # restart recovery (CHAOS_NO_INFLIGHT=1 for the exact-equality variant)
server/scripts/loadtest/stop-local-stack.sh <that-folder> --delete
```

It needs PostgreSQL 16 (`PG_BIN`, default `/opt/homebrew/opt/postgresql@16/bin`) and `postgrest` on `PATH` (macOS: `brew install postgrest`). It: runs `initdb` in the folder and starts Postgres on loopback (port 55471); builds the schema from the repository's real migrations (`setupTerminalCompletionTestDb.sh`, then `2026-11-01_game_records.sql`, `2026-11-02_game_records_multiplayer.sql`, `2026-11-02_player_progress.sql`, `pg_stat_statements`); inserts 1,700 synthetic users (`LT_USERS`); generates a **fresh JWT secret and service-role key** with `openssl`/`node` (files `postgrest.conf` and `key.txt`, mode 600, inside the folder; the script refuses a folder inside the repository so a key can never be committed); starts PostgREST (pool of 20, port 55472) and the counting gateway (port 55473, which also stands in for Supabase Auth); and checks the service key against both. Nothing touches a hosted service. Proven on 2026-12-21 from an empty folder: stack up, a 50-player level completed, and `rankedRestartChaos.ts` passed against it.

The runner refuses to start with under 3 GiB free disk, refuses non-loopback targets, and truncates only the scratch database's room tables between levels. Raw per-level JSON (with per-second CPU/lag series) is kept outside the repository. `summarize.ts <dir>` prints the tables; `analyze-profile.ts` and `analyze-callers.ts` read the `.cpuprofile` (`--profile`); `writepath.ts` plus `analyze-writepath.ts` produce section 4. Note: the server under test appends every finished game to the tracked file `server/data/matches.jsonl`; restore it (`git checkout -- server/data/matches.jsonl`) before committing.

## 10. S1 (`LIVE_SESSION_LOG_ENTRIES`) measured off versus on (2026-12-21)

Section 8 and `docs/CAPACITY_PHASE1_WRITE_VOLUME_DESIGN.md` said S1, the append mode that already exists in the code and is OFF in production,
had not been measured with this harness (the runs above had it off). This section measures it. **Same machine, same harness, same stand-in
database, same seeded load pattern; S1 off versus on. Nothing here touches Supabase or Render.**

**Setup.** Apple M2, 8 cores, 8 GiB, Node 25.4, server under `tsx` (not the compiled build), local Postgres 16 built from the repo's migrations
(`setupTerminalCompletionTestDb.sh`, which includes `2026-10-05_room_live_session_entries.sql` and the 10-16 fence), PostgREST 16.8 with a pool of 20,
and the counting gateway. 300 s per run, one `SIGTERM` restart mid-run, `LT_SEED=1` (new: the players' behaviour is repeatable; the server's own
shuffle is not seeded, so the dealt games differ). Mix as in section 1: 70% active pairs, 20% pairs that drop and rejoin, 10% idle. The flag was
confirmed active: `room_live_session_entries` held 14,161 / 53,446 / 87,376 rows at the end of the S1-on runs at 200 / 800 / 1,600 players and 0 when off.

### Results (S1 off -> on)

| | 200 players | 800 players | 1,600 players (run 1) | 1,600 players (rerun) |
|---|---|---|---|---|
| Move ack p50 / p95 / p99 (ms) | 2.4 / 7.6 / 13.6 -> 2.1 / 5.5 / 8.7 | 1.5 / 5.4 / 9.6 -> 1.1 / 3.2 / 6.2 | 2.1 / 38.6 / 156.2 -> 1.1 / 6.2 / 39.8 | 2.8 / 99.8 / 247.7 -> 1.1 / 5.0 / 21.1 |
| Ack p99 after the restart (ms) | 17.4 -> 11.3 | 26.9 -> 9.1 | 102.5 -> 67.2 | 232.3 -> 86.2 |
| Server CPU mean / p95 (% of one core) | 15 / 24 -> 14 / 17 | 32 / 46 -> 25 / 39 | 73 / 103 -> 47 / 74 | 80 / 116 -> 48 / 73 |
| Server RSS, steady max (MiB) | 369 -> 422 | 578 -> 685 | 646 -> 932 | 610 -> 960 |
| Server heap, steady max (MiB) | 255 -> 277 | 302 -> 470 | 344 -> 643 | 390 -> 621 |
| Event-loop lag p99 / worst 30 s window (ms) | 1.7 / 19 -> 1.4 / 9 | 2.1 / 45 -> 1.3 / 33 | 2.7 / 278 -> 2.1 / 66 | 3.1 / 278 -> 2.1 / 59 |
| DB requests (total, per second) | 36,329 (118/s) -> 36,090 (118/s) | 139,382 (456/s) -> 141,062 (462/s) | 267,562 (872/s) -> 266,415 (868/s) | 261,954 (856/s) -> 266,931 (871/s) |
| **DB request bytes (total, MB/s)** | 1,054 MB (3.4) -> **185 MB (0.6)** | 4,157 MB (13.6) -> **742 MB (2.4)** | 7,970 MB (26.0) -> **1,338 MB (4.4)** | 7,758 MB (25.4) -> **1,365 MB (4.5)** |
| Request bytes change | **-82.4%** | **-82.1%** | **-83.2%** | **-82.4%** |
| WAL written (MB) | 191 -> 123 (-36%) | 749 -> 529 (-29%) | 1,483 -> 947 (-36%) | 1,435 -> 976 (-32%) |
| Per game *started*: requests, bytes | 224, 6.51 MB -> 219, 1.12 MB | 230, 6.86 MB -> 225, 1.18 MB | 230, 6.85 MB -> 221, 1.11 MB | 224, 6.65 MB -> 220, 1.13 MB |
| Reconnects / rejoined / rejoin failed | 467 / 435 / 0 -> 470 / 444 / 0 | 1,843 / 1,747 / 1 -> 1,855 / 1,758 / 1 | 3,607 / 3,418 / 1 -> 3,611 / 3,427 / 6 | 3,605 / 3,405 / 9 -> 3,593 / 3,399 / 4 |
| Ack errors (excluding `server_shutting_down`) | 0 -> 0 | 0 -> 2 `Player seat not found` | 4 -> 18 (11 seat not found, 7 room not found) | 6 -> 37 (24 seat not found, 13 room not found) |
| Database size at the end (MB) | 66.1 -> 64.5 | 237.5 -> 219.2 | 524.3 -> 411.7 | not recorded |

"Per game started" divides by every game that began, including the 20% of pairs the harness deliberately abandons, so it is about 3x lower than the
4-complete-games figure in section 4 (11.5 MB per complete 30-point game with S1 off); the comparison that matters is the off versus on ratio of the
same measure. **Requests do not fall (about 220 per started game either way): S1 reduces bytes, not request count.**

### Restart recovery with S1 on (and off), `server/scripts/rankedRestartChaos.ts`

A real two-player ranked match (winning score 5, "cert mode") is played to a few moves, the server process is **SIGKILLed**, restarted, both
players rejoin, and the match is played to game over. Four variants, each passed: with and without S1, and with and without one more action
racing the kill. The script now also compares the recovered state with the **last state the clients saw before the kill** (15 top-level fields of
the game state, ignoring volatile timestamps and sorting object keys, because the stored copy goes through a `jsonb` round trip that re-orders keys).

| Variant | Storage after the kill | Last seen vs recovered sequence | State compared | Rejoin | Ranked rows | Archive |
|---|---|---|---|---|---|---|
| S1 off, action racing the kill | full row | 12 vs 12 | identical | host hydrated from the database | 2, one per player, Glicko applied | contiguous 1..30 |
| S1 on, action racing the kill | entries | 14 vs 14 | identical | hydrated | 2, Glicko applied | contiguous |
| S1 off, no action in flight | full row | 11 vs 11 | identical | hydrated | 2, Glicko applied | contiguous |
| S1 on, no action in flight | entries | 10 vs 10 | identical | hydrated | 2, Glicko applied | contiguous |

In every variant: each seat's stored move log passed strict verification, no `private_move_log_verification_failed` event, one `matches` row, and
the script deleted everything it created (0 leftovers). The script fails if the recovered sequence is behind the last sequence the clients saw
(an acknowledged state lost), or if the sequences are equal and any compared field differs. The graceful `SIGTERM` restarts inside the load runs also
rejoined (3,399 to 3,427 rejoins at 1,600 players with S1 on).

### What this shows, and what it does not

- **Shown (on this machine, this stand-in database, one seeded run per cell and one rerun at 1,600):** S1 cuts database request bytes by about 82 to
  83% at every level, WAL by about 30 to 36%, server CPU by about 5 to 35%, and the 1,600-player tail (p99 156 and 248 ms off; 40 and 21 ms on).
  Recovery after a hard kill is correct in all four variants, including a finished ranked game.
- **Cost:** server **memory goes up with S1**: peak RSS +14% at 200 players, +19% at 800, +45 to 57% at 1,600 (heap +9% / +56% / +59 to 87%). The cause
  was not investigated. On the plan the readiness doc recommends (2 GB) that is fine at these loads; on 512 MB it was already over without S1 at 800.
- **Watch item:** at 1,600 players with S1 on there were more `Player seat not found` and `Room not found` acks around the restart (18 and 37 versus 4
  and 6) and a few more failed rejoins (6 and 4 versus 1 and 9: no consistent direction). The numbers are small (under 0.2% of rejoins) and may be noise;
  they are not explained.
- **Not shown:** anything about real Supabase (its PostgREST pool, network, `persist_room_live_session` under real latency); production data
  volumes; flipping the flag **mid-game** and restarting (not tested: all rooms started under one setting); more than one match per chaos variant;
  60-point games; tournaments, Quick Match queues and Daily Fritz. The harness does not attribute PostgREST and Postgres CPU in this stack (they show
  as "background"), so the "background CPU" in the raw result files includes the database work and is higher when S1 is off; the external load on the Mac
  (Chrome, Time Machine, system services) was moderate and is recorded in each result file (`bgStart.top5`).
- **Disturbed runs:** the first 1,600-player S1-off run had the highest background figure (207% of a core) and the longest tail, so both 1,600 runs
  were repeated; the repeat gave the same conclusion (S1-off tail worse, not better).

### Unexplained gap with phase 0 (read before relying on the tail-latency numbers)

Section 10's S1-**off** tails are far below this document's phase 0 tails for the same nominal setup: **800 players: p99 9.6 ms here versus 110.8 ms in section 2; 1,600 players: p99 156 ms and 248 ms here (two runs) versus 2,377 ms in section 2** (p95 38.6 and 99.8 ms versus 1,399 ms). The harness code, mix (70/20/10), think time (mean about 2.5 s) and 30-point rooms are the same; the differences I know of are the seeded load, the freshly built database, and the background load, which was heavy in both. **I have not explained the gap**, so:

- **Still holds (does not depend on latency):** the DB request-byte reduction (-82% to -83%, measured per run from the gateway's counters, consistent in all seven S1-on/off pairs); WAL; the unchanged request count; that the whole-room snapshot upsert dominates bytes; the memory increase with S1; the four hard-kill recovery results and their state comparison.
- **Provisional:** that S1 improves tail latency at 1,600 players (156 and 248 ms off versus 40 and 21 ms on). At 800 and 200 players both modes are already fast. A same-session rerun of S1 off and on at 800 and 1,600 under the phase 0 conditions is needed before this is quoted; it is queued for the next measurement run.
- **Not affected:** nothing in section 8's phased plan depends on these tails; the plan's ranking rests on the byte and request numbers.

### Recommendation

S1 looks **safe to enable** on this evidence, as a staged change, not a switch to flip blind:

1. **Prerequisite:** the migrations `2026-10-05_room_live_session_entries.sql` and `2026-10-16_room_live_session_generation_fence.sql` must be applied in
   production. The server falls back to full-row writes with a warning if the RPC is missing (`roomLivePersistence.ts`), so a missing migration is
   safe, just ineffective. Whether they are applied is **not known** from the repo (read-only check: the `persist_room_live_session` function exists).
2. **Rollout:** set `LIVE_SESSION_LOG_ENTRIES=true` on the **dev** server first and run `npm run chaos:ranked-restart` against the real dev Supabase
   project (that run has not been done: this was a stand-in), then on production in a quiet hour, with the server on a plan with at least 2 GB.
3. **Rollback:** set `LIVE_SESSION_LOG_ENTRIES=false` (read per write, no redeploy of code; an env change restarts the Render service). New writes go back
   to full rows. **Not tested:** rooms that began under S1 and finish after the flag is turned off, and the reverse; do not flip the flag while games are
   in progress until that is tested.
4. **Watch after enabling:** server RSS (expect +15 to 50% at load), `Player seat not found` and `Room not found` ack errors around deploys, the entries table
   growth and its cleanup.

### Reproducing this section

Same stack as section 9 plus: `LT_SEED=1` for the same players' behaviour; `LIVE_SESSION_LOG_ENTRIES=true` in the runner's environment for S1 on;
`SUPABASE_URL=http://127.0.0.1:<gateway port> SUPABASE_SERVICE_KEY=<key.txt> VITE_SUPABASE_ANON_KEY=<key.txt> node --import tsx
scripts/rankedRestartChaos.ts` (optional `CHAOS_NO_INFLIGHT=1`) for the recovery check; the gateway now answers `/auth/v1/admin/users`, the password
token grant and user delete for that script (loopback only). Raw result JSON per run is kept outside the repository.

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

## 12. Reproducing the launch-spike measurements

Harness only (Tier A): nothing in the server, the verifier or the schema was changed. Two scripts measure the two launch-day risks on the local
stack, both with S1 on by default. **No results are recorded here yet**; the lead runs them in a quiet window (see "Results" at the end).

### 12.1 Stack with the FULL schema

The default stack (section 9) has only the room tables. Both scripts need the real schema (Daily Fritz tables, `profiles`, `matchmaking_matches`), so
build the stack with `LT_FULL_SCHEMA=1`, which builds the database with `server/scripts/setupIdentityAuditDb.sh` (every `supabase/*.sql` and migration,
the same way the identity RLS suite does) instead of the three-migration shortcut. The default (without the variable) is unchanged.

```
LT_FULL_SCHEMA=1 LT_USERS=1700 server/scripts/loadtest/setup-local-stack.sh <new-empty-folder-outside-the-repo>
cd server && . <that-folder>/env.sh
```

`LT_USERS` only sets how many synthetic accounts exist at setup. Both scripts top the accounts up themselves (and give each a `profiles` row with a
seeded rating) and tell the gateway to reload its user list, so a bigger `--players` than `LT_USERS` works. Check `df -k /System/Volumes/Data` first
(3 GiB free minimum; the full schema stack is about 70 MB plus logs, the server logs of a 1600-player run are a few MB). Stop and remove with
`server/scripts/loadtest/stop-local-stack.sh <folder> --delete`.

### 12.2 Daily Fritz launch-day spike: `dfSpike.ts`

Each synthetic player does what the client does: `GET /today`, `POST /start`, then per hand `POST /next-hand` (or `POST /record-game` for the hand
that ends a game) carrying that hand's transcript, then `POST /complete`, then `GET /leaderboard/<date>`. The server verifies every hand for real.

How valid evidence is made without touching server or verifier code: the day's set is the same for everyone, so the script plays ONE valid set
once with the repository's own protocol driver (`server/src/testing/dailyFritzTranscriptDriver.ts`: game-core plus the official Fritz policy)
against the day's real deals, and every synthetic user replays it with its own attempt id. A PILOT user (user 1, not counted) plays it first
through the real server; if the server does not accept it as a verified, ranked set the script stops and prints why.

```
node --import tsx scripts/loadtest/dfSpike.ts --players 100  --ramp-seconds 10 --out <folder>/runs/df100
node --import tsx scripts/loadtest/dfSpike.ts --players 400  --ramp-seconds 10 --out <folder>/runs/df400
node --import tsx scripts/loadtest/dfSpike.ts --players 1000 --ramp-seconds 10 --out <folder>/runs/df1000
node --import tsx scripts/loadtest/dfSpike.ts --players 1600 --ramp-seconds 10 --out <folder>/runs/df1600
node --import tsx scripts/loadtest/printLaunchResult.ts <folder>/runs/df400/df-spike-400.json        # print a result again
```

Useful flags: `--ramp-seconds 0` (everyone at the same instant), `--think-ms 300` (mean pause before each hand; real players take far longer, so a
small value is a harsher spike), `--transactional 0|1` (`DAILY_FRITZ_TRANSACTIONAL_COMMANDS`, default 1), `--s1 0|1` (default 1), `--script FILE`
(reuse the recorded set, written to `<out>/df-script-<date>.json`, for another run on the same day), `--max-seconds 900`, `--max-error-pct 1`,
`--max-p99-ms 10000` (these two define "breaking point reached"), `--seed N`.

Run the counts in ascending order and stop at the first level whose summary says `BREAKING POINT REACHED`: the reasons are printed (error rate,
an operation's p99, players that did not finish a verified ranked set, or the time cap).

### 12.3 Quick Match load: `quickMatchLoad.ts`

Searchers connect, identify and send `queue:join` (the ranked queue) with staggered or bursty arrival; the server's pairing loop pairs them; they
join the matched room, hold the seat for `--hold-ms` and leave (the room is dealt and the leave is processed like a real early exit, including its rated-game write; moves are not played, see 12.5). A searcher that waits too long gives up with
`queue:leave`, which is exactly what the client sends before "Play Fritz instead" (that offer plays locally and sends nothing else): 8 s when
the queue holds at most one searcher, 20 s otherwise (`--giveup-alone-s`, `--giveup-s`; `--giveup-s 0` lets the server's 90 s `queue:timeout`
decide). Rating windows come from the profiles the script seeds (`--rating-sd`): the wider the spread, the sparser the queue, the longer the
waits and the deeper the queue.

```
node --import tsx scripts/loadtest/quickMatchLoad.ts --players 100  --ramp-seconds 30 --out <folder>/runs/qm100
node --import tsx scripts/loadtest/quickMatchLoad.ts --players 400  --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 300 --out <folder>/runs/qm400
node --import tsx scripts/loadtest/quickMatchLoad.ts --players 1000 --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 300 --out <folder>/runs/qm1000
node --import tsx scripts/loadtest/quickMatchLoad.ts --players 1600 --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 300 --out <folder>/runs/qm1600
node --import tsx scripts/loadtest/printLaunchResult.ts <folder>/runs/qm400/quick-match-400.json
```

Other flags: `--arrival uniform|poisson|bursty`, `--hold-ms`, `--baseline-seconds`, `--max-seconds`, `--s1`, `--seed`.

### 12.4 What each number means

Both scripts write one JSON file (`df-spike-<N>.json`, `quick-match-<N>.json`, with per-2-second series) and print a summary.

| Number | Meaning |
|---|---|
| p50 / p95 / p99 / max per operation | Client-side latency of one HTTP request (Daily Fritz) or one Socket.IO ack (Quick Match), in ms, successful calls only. Errors are counted separately, never mixed into the percentiles. `start`, `next-hand`, `record-game`, `complete`, `leaderboard`, `today`; `queue_join`, `queue_leave`, `room_join`, `identify` |
| errors by kind | `<operation>:http_<status>[:<server code>]`, `timeout` (no answer within `--timeout-ms`) or `net:<error>` (connection failure) |
| outcomes (Daily Fritz) | `verified_complete`: the set finished and `/complete` returned a leaderboard rank. `complete_unranked`: finished but not verified. `failed`: stopped at the step named in `failedAt`. `unfinished`: stopped by the time cap |
| one player's whole run | Wall time from `GET /today` to the leaderboard read for one player, including their think time |
| pairing wait | From the `queue:join` emit to the `queue:matched` event, only for searchers who were paired |
| unpaired rate | Searchers not paired: gave up (`backfilled`, would have played Fritz), server `queue:timeout`, or never resolved. `pairedPct` plus `unpairedPct` is 100 |
| queue depth | `queued` from `queue:online`, polled every second by a monitor socket (the server's own count of searchers in the queue) |
| pairing loop | Server CPU during the queue phase minus an idle baseline taken before the first arrival, the event-loop lag, and `passCostMs`: the time of one real `findPairs()` pass at 10 to 1600 queued searchers when nobody can pair (worst case; each `queue:join` triggers one such pass, plus one every 2 s) |
| server cpu% | `ps` CPU of the server process, 100 = one core, sampled every 2 s, as in `runner.ts`; mean / p95 / max over the run |
| RSS | Server resident memory, idle after boot and peak |
| event loop lag | `monitorEventLoopDelay` inside the server (the in-process probe), 10 ms resolution subtracted: p99 of the median window, p99 of the worst 1 s window, and max |
| background cpu% | CPU of every process that is NOT part of the stack under test or the harness (other apps, other agents): if this is high the run is not valid, repeat it in a quiet window |
| gateway buckets | Per `METHOD table` database request counts and p50/p95/p99 as seen between the server and PostgREST |
| BREAKING POINT | Printed when the error rate exceeds `--max-error-pct`, an operation's p99 exceeds `--max-p99-ms` (Quick Match: the pairing wait p99, 45 s), players did not finish, or the loop lag worst window exceeded 500 ms (Quick Match) |

### 12.5 Limits of this harness (read before quoting numbers)

- Daily Fritz: `/today`, `/start` and the submit routes have per-IP limits hard-coded in `server/src/index.ts` (20/min, 90 per 5 min). The harness gives each
  synthetic player its own `CF-Connecting-IP` (honoured because loopback counts as trusted infrastructure), as every real player has their own address;
  the limits themselves are untouched. Without that, 12 of 20 starts get 429.
- It is a single local machine: server, Postgres, PostgREST, the gateway and the load generator share 8 cores and 8 GiB. The harness process is one
  Node process (the Daily Fritz spike is plain HTTP, fine to 1600; for Quick Match 1600 sockets in one process is near its comfortable limit, so look at
  `loadgen` cpu% in the summary).
- The verified write path is real (real verifier, real database writes), but the transcripts are the SAME set for every user and are accepted because the
  server re-derives Fritz's moves; per-user variation in play is not simulated. Think times are short by default.
- Quick Match: the pairing wait is dominated by arrival rate against rating spread, not only by server speed. Compare runs with the same `--rating-sd`,
  `--arrival` and `--seed`. Fritz back-fill is simulated by the leave only (as in production the practice game runs on the player's device).
  Quick-match rooms open with a pre-game draw that the harness does not drive, so move traffic after a match is **UNMEASURED** here (a first attempt
  to play showed `hand:ready` being ignored during the draw); matched players join, hold the seat and leave.
- Nothing here measures a Render vCPU, hosted Supabase, TLS, or real network.

### Results

**Windows.** Window 1: **21:08:28 to 21:38:50** on 2026-12-21 (30 min 22 s, all of it these runs: no other job of mine, no subagent). Window 2: **21:40 to 22:35** the same evening (it first waited for the machine to go quiet; started at 21:51:12). Same laptop as the rest of this document (Apple M2, 8 cores, 8 GiB, macOS, Node 25), local stack with the FULL schema (section 12.1), S1 on, `LT_SEED=1`, the harness of section 12. Idle CPU at the start of each window: 92 % and 87 %. **Background CPU** (everything on the machine that is not the stack or the load generator, from the runner's `ps` sampling) is in the tables per run; it was NOT low: the Mac's own daemons (Spotlight, contacts, logging, analytics) used 70 to 160 % of one core on average during most runs and up to 420 %, so read every number as "on a busy laptop". Not production, no hosted service, no credentials.

**Daily Fritz launch-day spike** (`dfSpike.ts`: N players start within 10 s, each plays a full verified, ranked 3-game set of 22 hands with 300 ms between hands, then reads the leaderboard; real players think far longer, so this is a harsh spike):

| Players | Whole run per player p50 / p95 / p99 | Requests/s | Errors | Players not finished | Server CPU mean / p95 (100 = one core) | Server RSS peak | Event-loop lag, worst window p99 | Background CPU mean / max |
|---|---|---|---|---|---|---|---|---|
| 100 | 7.0 / 9.5 / 11.2 s | 117 | 0 | 0 | 64 / 108 % | 415 MiB | 16 ms | 71 / 230 % |
| 200 | 14.0 / 16.1 / 17.3 s | 183 | 0 | 0 | 99 / 131 % | 576 MiB | 95 ms | 161 / 315 % |
| 300 | 23.5 / 28.8 / 30.6 s | 202 | 0 | 0 | 116 / 154 % | 702 MiB | 165 ms | 75 / 120 % |
| **400** (run 1) | 29.3 / 38.4 / 40.4 s | 203 | 59 (0.62 %) | **50 of 400** | 123 / 154 % | 619 MiB | 336 ms | 15 / 56 % |
| **400** (run 2, window 2) | 28.6 / 36.9 / 38.7 s | 202 | 60 (0.64 %) | **50 of 400** | 119 / 162 % | 727 MiB | 185 ms | 83 / 187 % |

**First breaking point: between 300 and 400 players starting within 10 seconds, reproduced twice (50 of 400 players, 12.5 %, did not finish).** What it looks like: throughput stops growing at about **200 requests per second** (at 300 and at 400 players it is the same 202/s) so the per-player run time grows with the crowd (14 s at 200, 23.5 s at 300, 29 s at 400); `/today` and `/start` p99 reach 6 to 14 s at 300 to 400 players; and at 400 some requests die with connection resets (`ECONNRESET`, `EPIPE`) while the event loop stays healthy (worst window p99 under 340 ms) and the database answers quickly (p99 under 100 ms per query, 0 database errors). The server process uses about 1.2 cores (it is Node plus the verifier work). Reading, **not proven**: the single Node process is the first thing to saturate, and the resets are the connection layer shedding under queueing (the load generator has no retry, whereas a browser retries a reset request), so a real crowd would see slow responses first, errors later. All verified runs were ranked and complete; the database count of completed attempts matched. Memory is not the limit (peak 727 MiB at 400 on a laptop; Render's instance size is not known).
**Two runs are excluded as invalid** and not tabulated: a third 400-player run in window 2 and a 1,600-player Quick Match run in window 1. In both the whole Node process stood still for 10 to 16 minutes (event-loop lag maximum 600 s and 983 s) while the machine reported heavy background activity; most likely macOS stopped the machine or throttled it. Their error counts mean nothing.

**Quick Match load** (`quickMatchLoad.ts`: N searchers join the ranked queue with bursty arrival over 60 s, rating spread 300, matched pairs join their room and leave, a searcher alone for 20 s gives up as a player accepting "Play Fritz instead" would; no moves are played after the match, see 12.5):

| Searchers | Paired | Gave up (Fritz instead) | Pairing wait p50 / p95 / p99 / max | Queue depth max | Errors | Server CPU mean / p95 | Server RSS peak | Background CPU mean / max |
|---|---|---|---|---|---|---|---|---|
| 100 (uniform 30 s) | 98.0 % | 2 | 14 ms / 2.0 s / 3.6 s / 3.6 s | 3 | 0 | 6 / 15 % | 243 MiB | 90 / 345 % |
| 400 | 99.0 % | 4 | 9 ms / 411 ms / 13.4 s / 13.5 s | 6 | 0 | 8 / 33 % | 254 MiB | 71 / 165 % |
| 1,000 | 99.4 % | 6 | 7 ms / 138 ms / 473 ms / 15.0 s | 8 | 0 | 14 / 57 % | 367 MiB | 98 / 420 % |
| 1,600 | 99.9 % | 2 | 10 ms / 87 ms / 572 ms / 16.9 s | 6 | 0 | 19 / 80 % | 422 MiB | 90 / 316 % |

No breaking point up to 1,600 searchers: no errors, the queue never holds more than 8, and the pairing loop costs 19 points of server CPU at 1,600. The long maxima (13 to 17 s) are searchers who arrived alone in a burst gap and waited for a partner inside their rating window. **The pairing pass itself is the thing to watch:** measured worst case (nobody pairs) is 0.7 ms at 100 searchers, 4.2 ms at 400, 18 ms at 800 and **89 ms at 1,600** per pass, growing faster than linearly; at 5,000 searchers waiting at once it would be of the order of a second per pass (an extrapolation, **UNMEASURED**). Quick Match with real games running at the same time (moves, persistence) is **UNMEASURED**; the earlier 1,600-player live-game runs of sections 3 and 11 are the nearest figures.

**What was not measured:** Render or hosted Supabase speeds, TLS, mobile networks; 1,000 and 1,600 Daily Fritz players (stopped at the first breaking point as designed); `--transactional 0`; poisson arrival; the server's 90 s `queue:timeout`; a spike that arrives while live games run; per-user variation in play.

**Reproduce:** section 12.1 to 12.3 (commands above). The Daily Fritz harness now records the network error cause code (`ECONNRESET`, `EPIPE`) per failure.

## 13. Second window: human pace, resets, pairing cost, Quick Match with moves (2026-12-22)

**Window:** 07:00:36 to 07:30:44 local, one script, nothing else of mine running (a stack left over from an aborted first launch was killed at 07:00 before the real start). Same laptop as section 12 (8 GB, busy: the macOS background mean during runs was 21% to 57% of one core, peaks 109% to 330%; load average 1.5 to 2.9, never above 3). Local stack with the full schema, S1 on, `DAILY_FRITZ_TRANSACTIONAL_COMMANDS` on. Per-run start/end times, loads and the top background processes are in the run files (not committed). The Quick Match moves runs use the harness of PR #688 (`--play-moves`), first run in this window, so it is new tooling.

### 13.1 Daily Fritz at human pace versus the 300 ms profile (400 players)
| Profile | Wall | Completed and ranked | Failures | Server CPU mean/max | Event-loop lag mean / worst-window p99 | Requests/s |
|---|---|---|---|---|---|---|
| 300 ms think, 10 s ramp (the spike) | 34.5 s | 349 | 51 (network resets 49, p99 14 s) | 113% / 151% | 29.9 ms / 220 ms | 201 |
| About 8 s think (exponential), starts spread over 10 minutes | 745 s | 350 | 50, **all one error: `/complete` answered HTTP 500** | 13% / 25% | 0.9 ms / 20.5 ms | 10 |

**Verdict.** The connection resets are a property of the spike, not of 400 players: at human pace the same 400 players cause no network error and the server uses about a seventh of a core. **But the human-pace run found a different, real defect:** exactly the first 350 players completed and the last 50 all got a 500 on `/complete`, with the server idle. Cause (from the server log and the code, reproduced here): building the leaderboard fetches every finisher's name with one request whose URL lists all ids (`fetchProfileNames` in `dailyFritzStore.ts`, no chunking). At about 350 finishers the URL passes 15.8 kB and the receiving HTTP layer rejects it (the local gateway's 16 kB header limit; the failing request was 15,882 characters); the database circuit breaker then opened three times. The leaderboard is rebuilt on every attempt write, so once a day holds about 350 completed attempts, every later finisher's `/complete` fails and the leaderboard cannot be read. **Not verified:** Supabase's own limit (the hosted gateway, PostgREST or Cloudflare may allow a longer or shorter URL; the real limit decides whether the production number is 350 or something else). The fix (chunk the id list) is a small change in a Daily Fritz store file: draft PR, Tier C, neutral title.

**Cause of the resets in the spike (a):** the checks that could be run locally: the TCP listen queue (`netstat -s`: 0 overflows before and after), file limits (`ulimit -n` 1,048,576), the server's keep-alive and header timeouts (120 s and 125 s, set in `server/src/index.ts`) and the harness (one connection per player reused; no limiter) do not explain it. What does fit: during the spike the server process used 1.1 cores with a 220 ms worst-window loop lag and a throughput plateau near 200 req/s, so it is saturated; the resets (ECONNRESET/EPIPE) come from the server side of the connection. **Not proven** (no packet capture); the staging plan (`docs/ops/staging-measurement-plan.md`) is where to repeat it on a real instance.

### 13.2 The 10 to 16 minute stalls of section 12 (b)
Not reproduced: no stall in 30 minutes of load, largest event-loop gap 220 ms (probe samples every second, none missing). The earlier stalls stopped the server's own probe and the harness together while macOS background daemons used 270% or more of the CPU, which points at the machine (a whole-process stall), not at something the server blocks on. **Verdict: laptop contention, not a server defect; not proven** (the earlier runs left no per-second record that separates the two).

### 13.3 Quick Match pairing cost
`findPairs` (`server/src/matchmaking/pairing.ts`) compares every searcher with every other (two nested loops over the queue) and runs synchronously on the server's single thread; the harness times the real function.
| Searchers waiting | 200 | 400 | 800 | 1,600 |
|---|---|---|---|---|
| One pass, worst case (nobody pairs), ms | 2.0 to 2.8 | 3.7 to 4.5 | 16.4 to 18.5 | 82 to 121 |
End to end (200, 400, 800, 1,600 searchers, bursty 60 s, rating spread 300): 99.0%, 99.0%, 99.5%, 99.9% paired, the rest gave up and would play Fritz; pairing wait p50 7 to 13 ms, p95 315 / 167 / 88 ms at 400/800/1,600 (13 s at 200, one small burst), 0 errors; queue never above 7; server CPU mean 6/8/14/19%, worst-window loop lag 3 to 17 ms.
**Verdict.** It blocks the event loop for the length of the pass, and the cost grows faster than linearly (1.6x searchers between 800 and 1,600 cost about 5x). With rating windows the queue stays tiny (at most 7 here), so launch traffic never gets near the worst case; it matters only if the queue is deep for a long time (a rating band nobody else is in, or an outage that stops pairing). **Recommendation (not built):** cap one pass to the oldest 400 searchers (about 4 ms) and carry the rest to the next tick, or sort by rating and only compare neighbours. Either keeps the pass under 5 ms at any depth.

### 13.4 Quick Match followed by real moves through the room protocol, S1 on
| Searchers | Seats playing | Moves sent | Rejected | `game:action` ack p50/p95/p99 | Server CPU mean/max | Loop lag worst-window p99 | RSS peak |
|---|---|---|---|---|---|---|---|
| 20 (no pause) | 20 | 1,841 | 0 | 3/10/16 ms | 20% / 29% | 17.8 ms | 371 MiB |
| 400 (1 to 4 s between moves, 120 s) | 398 | 7,661 | 0 | 2/5/7 ms | 17% / 33% | 20 ms | 529 MiB |
| 800 (1 to 4 s between moves, 120 s) | 798 | 15,481 | 0 | 1/4/11 ms | 24% / 63% | 29 ms | **625 MiB** |
**Verdict.** 800 simultaneous players in 400 live games cost one quarter of a core and no rejected action, with S1 on. The tool reports a "breaking point" (1.89% request errors): those errors are 99% `hand_ready` acknowledgements saying "stale or duplicate" (the harness sends `hand:ready` from both seats), also present in the 20-player run, so this is the harness, not the server. No game finished in 120 s at human pace (a game needs about 180 moves at 1 to 4 s per move, so several minutes). **The number to check on the real plan is memory:** 625 MiB resident and a 467 MiB heap at 800 players; if production's Render plan has less than about 1 GiB, memory, not CPU, is the limit. **Not verified:** the plan's memory; game endings, rated-game writes and hand boundaries at scale (no game finished); hosted database latency.

### 13.5 Commands
```
LT_FULL_SCHEMA=1 LT_USERS=1700 server/scripts/loadtest/setup-local-stack.sh <new-empty-folder-outside-the-repo> ; . <folder>/env.sh ; cd server
node --import tsx scripts/loadtest/dfSpike.ts --players 1 --ramp-seconds 0 --out <folder>/runs/s1          # records the valid run
node --import tsx scripts/loadtest/dfSpike.ts --players 400 --ramp-seconds 10 --think-ms 300 --script <folder>/runs/s1/df-script-<date>.json --out <folder>/runs/df400fast
node --import tsx scripts/loadtest/dfSpike.ts --players 400 --ramp-seconds 600 --think-ms 8000 --max-seconds 1800 --script <same> --out <folder>/runs/df400human
node --import tsx scripts/loadtest/quickMatchLoad.ts --players <200|400|800|1600> --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 300 --out <folder>/runs/qm<N>
node --import tsx scripts/loadtest/quickMatchLoad.ts --players <400|800> --ramp-seconds 60 --arrival bursty --bursts 4 --rating-sd 100 --play-moves --play-seconds 120 --out <folder>/runs/qmplay<N>   # needs PR #688
netstat -s -p tcp | grep -i "listen queue"      # before and after a run
```
