# Chaos and soak design for launch week

Scope: what to break, how to know it held, and what can be run where. Nothing here is run against production. Existing capacity numbers: `docs/CAPACITY_2026-12.md`. Outage history: the 2026-09-30 and 10-01 review sweep outages (event loop blocked, `/ping` timed out, nothing in Sentry), kill switch `REVIEW_SWEEP_ENABLED`.

## What already exists in the repo
| Tool | What it does | Runs against |
|---|---|---|
| `server/scripts/loadtest/setup-local-stack.sh`, `runner.ts`, `quickMatchLoad.ts`, `dfSpike.ts`, `writepath.ts`, `summarize.ts`, `stop-local-stack.sh` | Local PostgreSQL 16 + PostgREST + counting gateway; N simulated players, optional `--restart sigterm`, per-second CPU and event-loop lag series | Loopback only; refuses under 3 GiB free disk and any non-loopback target |
| `server/scripts/rankedRestartChaos.ts` (`npm run chaos:ranked-restart`) | Two real accounts play a ranked match, SIGKILL mid-hand, restart, play to game over; asserts state equality, two ranked rows, contiguous archive. `LIVE_SESSION_LOG_ENTRIES` is inherited. `CHAOS_NO_INFLIGHT=1` for the exact-equality variant | Loopback stack; a non-loopback host needs `CHAOS_CONFIRM_THROWAWAY=<host>`; never production or the shared dev project |
| `server/scripts/multiplayerProcessRestartChaos.ts` (`npm run chaos:multiplayer-restart`) | SIGKILL after a move, rehydrate from `room_live_sessions` | Header says "prod Supabase, cert mode": do NOT run it as written; point it at the local stack only |
| `server/scripts/terminalCompletionHardRestart.ts`, `localChaosGateway.ts` | SIGKILL at completion boundaries against an owned local PostgreSQL | Exact loopback instances only |
| `server/scripts/reviewOutageScenario.ts` | One review pass with `/ping` probed from another process: event loop and `/ping` during review, inline versus worker | Local, reads a job file, writes nothing |
| `client/scripts/mpPrivateAuthoritySoak.mjs` (`npm run soak:mp-private-authority --prefix client`), `socketSmoke.mjs` | Repeated socket-protocol waves (create, join, move, leave, rematch, reconnect) | A running server you start; `MP_PRIVATE_CERT_MODE=1` |
| `.github/workflows/daily-fritz-authority-soak.yml` | Daily Fritz authority soak, in-job server, DEV Supabase project | Manual; never production |
| `client/scripts/stressTest.mjs`, `reconnectProductionQa.mjs` | Older client-side stress and reconnect QA | Read before use; the second names production |
| `server/src/platform/health/eventLoopLagMonitor.ts` | In-server lag windows (warn and Sentry alert) and a watchdog thread that reports a stall while blocked | Logger `event-loop` and Sentry |

## Metrics to read
- `GET /health` (public): `release`, `uptimeSeconds` (a drop to near 0 is a restart), `reviewSweep`, `liveSessionLogEntries`, `reviewSweepStatus` (last tick, error code, missing functions), `reviewYield` (`liveRooms`, why review is paused, counters).
- `GET /healthz` (`db: ok` or 503 `db_unavailable`) and `/ready` (persistence probes).
- Not in `/health` today: RSS, connected sockets, event loop lag. **Approved (owner, 2026-12-24): `/health` will expose memory (RSS) and connected-socket counts, as fields to be added by PR <TBD>.** Proposed names: `rssMb`, `connectedSockets`, and event loop lag from the existing monitor (`server/src/platform/health/eventLoopLagMonitor.ts`, which already computes max, p99 and mean per window), for example `eventLoopLagP99Ms` and `eventLoopLagMaxMs`; the server lane decides the final names. Until then read RSS from the loadtest runner's per-second series (local); event loop lag from the `event-loop` log lines, the runner series, and Sentry alerts.
- Local stack: the counting gateway's request and byte counters. (Hosted Supabase dashboard readings are deferred to the spend gate.)

## Scenarios, with pass criteria
| # | Scenario | How | Pass criteria | Where |
|---|---|---|---|---|
| C1 | Socket storm: N sockets connect at once, then all drop | `runner.ts --players 800` (local); `socketSmoke` waves | No process exit; event loop lag p99 under the alert threshold in `eventLoopLagMonitor.ts` after warm-up; reconnecting clients re-seated; `/ping` answers throughout | Local now (staging deferred to the spend gate) |
| C2 | Reconnect storm: kill the server, all clients reconnect together | `runner.ts --restart sigterm` and `rankedRestartChaos.ts` | Every room rehydrates; recovered state equals the last state a client saw; ranked rows exactly once (two per game); "Room not found." acks die down within 60 s (`docs/S1_ENABLE_AND_ROLLBACK.md` trigger) | Local |
| C3 | Server restart with live rooms (SIGTERM drain and SIGKILL) | `rankedRestartChaos.ts` and `terminalCompletionHardRestart.ts`, each with S1 off then on, and flipped across the restart | As C2, plus archive events contiguous 1..N and no `private_move_log_verification_failed` event | Local (already passing on 2026-12-21); repeat after any persistence merge |
| C4 | Database slow or unavailable | Local stack: stop PostgREST or add latency in the counting gateway for 30 s during a run | `/healthz` goes 503 `db_unavailable` and recovers within one probe window after the database returns; no unbounded request queue; in-flight games survive in memory and persist after recovery; no duplicate rated rows | Local; hosted DB is NOT faulted (no Supabase pause on any hosted project) |
| C5 | Event loop lag | `reviewOutageScenario.ts <job.json> worker` versus `inline`; review sweep on under load | `/ping` p99 within budget with the worker path; `reviewYield` shows review yielding to live rooms (`liveRooms`, `event_loop_lag` reason) | Local with the sweep on |
| C6 | Memory growth over N hours at the S1-on profile | `runner.ts` at 800 players, S1 on, 6 h then 24 h, forced GC readings between levels | RSS flat after warm-up, growth under 5 MiB per hour (threshold approved by the owner 2026-12-24); no restart; heap does not climb across levels. Known: S1 costs +19% RSS at 800 and +45 to 57% at 1,600; Render free memory is 512 MiB, so the instance size decides the answer | Local for the shape; the real-limit run on the production plan is deferred to the spend gate |
| C7 | Soak of protocol scenarios | `soak:mp-private-authority` with `SMOKE_REPEAT=50` | All waves green | Local; also runnable in a CI-sized job without hosted data |
| C8 | Daily Fritz spike at tournament-like load | `dfSpike.ts` at 100 to 600 starters | The first breaking point (between 300 and 400 in the 2026-12 measurement) has not moved earlier | Local (hosted staging deferred to the spend gate) |

## Spend gate (owner ruling 2026-12-24)
No paid spend until the code is best and the product is marketing-ready. Everything above runs free on the local stack or a local server. Deferred to the spend gate: the throwaway Supabase project plus Render service of `docs/ops/staging-measurement-plan.md` (US$25 ceiling; the harness would first need a `--base-url` and a real service key, a change not made yet), any larger Render or Supabase plan, and paid Sentry tiers. Production: no chaos, ever; it only gets the read-only GETs of `postDeployCheck`. Review the dev Supabase project's data and cost before using it for any soak (`docs/ops/dev-supabase-project.md`).

## Schedule proposal
| Cadence | What | Where | Blocking? |
|---|---|---|---|
| Every 6 h | `postDeployCheck` against production (exists: `post-deploy-check.yml`) | GitHub Actions | No (red-main alert) |
| Nightly | `soak:mp-private-authority` short wave and the Daily Fritz authority soak | A CI job with an in-job server and the DEV project (the latter exists, manual today) | No; not in CI Gate; red-main on failure |
| Weekly (owner machine, quiet disk) | C2 and C3 with S1 off and on; C5 | Local stack | No; results noted in `docs/CAPACITY_2026-12.md` style |
| Before launch day, once | C1, C6 (6 h), C8 | Local | Gate row: read and record |
| After any persistence, room or review change | C3 | Local | Reviewer asks for the output |
Heavy local runs: take the heavy lock, keep 3 GiB free, one build at a time (`CLAUDE.md`).

## Not verified
No scenario was run for this document. The 5 MiB per hour threshold is owner-approved; other thresholds are proposals. The statement that `/health` lacks RSS and lag was read from `registerHealthRoutes.ts` on `main`.
