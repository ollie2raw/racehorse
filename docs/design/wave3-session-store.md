# Wave 3 design: server session store (live rooms across restart, sleep and more than one process)

Status: DESIGN ONLY, 2026-12-24. Tier A document. It changes no code, flag, migration or setting. Everything in it is **not verified** unless a line says it was read from the repo at `origin/main` `4db755e2`. It is **not part of v1** (`docs/LAUNCH_V1.md`); no build starts before the freeze ends (2027-01-18 or later) and the owner has ruled on the open questions at the end.

Naming note. The engineering roadmap (`docs/ops/engineering-roadmap-2026-12-23.md`) lists "L9 multiplayer session store extraction" as a **client** App/Shell shrink, and "L12 scale blockers, top 3 in-process locks to database primitives" as the server side. This document is the server session-store design that L12 will need; it is not L9. If the owner wants L9 and this merged, say so.

## 1. Problem

Live rooms are held by one Node process in memory (`server/src/rooms.ts`). Anything that stops or replaces that process, or puts it to sleep, interrupts live games. A second process cannot serve the same room. Consequences:

- A deploy or restart interrupts every live game for tens of seconds (reconnect, burst of "Room not found." acks while rooms rehydrate). Hence the rule "server merges only when `/health` `reviewYield.liveRooms` is 0".
- The free Render tier sleeps; a cold start has the same effect as a restart, for everyone.
- There is no horizontal scale: the capacity ceiling is one process (`docs/CAPACITY_2026-12.md`).
- A crash can lose the most recent move not yet written (risk 2 in `docs/multiplayer-status.md` section 2).

## 2. Goals and non-goals

Goals (properties, not mechanisms):
1. A planned restart (deploy, config change) loses no accepted move and ends no game; players see at most a short reconnect.
2. An unplanned crash loses at most a bounded, stated amount (target: the last unacknowledged-as-durable move), never a result, and never a rating twice or not at all.
3. At most one process acts as the authority for a room at any moment, provable from stored data.
4. Seat and identity binding survive the move between processes.
5. Free-tier compatible first. No new paid service before the spend gate.
6. Reversible by a flag, with a rollback that needs no data step.

Non-goals:
- Not v1. No change before the freeze ends.
- No rewrite, no new framework, no Redis (roadmap standing rule; Redis is also paid, so deferred by the 2026-12-24 spend-gate ruling).
- No change to game rules, scoring, ratings math or matchmaking policy.
- Not multi-region, not zero-downtime for sockets (a socket reconnect is acceptable).
- Not spectator scale-out, Daily Fritz or Puzzle Rush (they are request/response, not rooms).

## 3. Current state (read from the repo at `4db755e2`; behaviour on production not verified)

What is persisted today:
- `room_live_sessions` (Supabase): one row per room: authoritative unmasked `GameState` (`room.state`, including boneyard and every hand), room shell (config, ready sets, scores, ghost logs, abandonment fields, durability fence, `completionPending`, action receipts), roster, engine seat ids, event log, source type, tournament and matchmaking ids (`server/src/multiplayer/roomLivePersistence.ts`).
- Writes are debounced (75 ms) per room, retried per room with a bound (`liveSaveRetry.ts`), tracked by an in-memory durability state per room (`roomDurability.ts`), and gated by a **writer epoch**: each process allocates an increasing epoch and the database refuses a snapshot from a lower epoch (generation fence migration `2026-10-16_room_live_session_generation_fence.sql`). This stops an older process overwriting a newer one's rows. It is a write fence, not a lease: it does not stop two processes both serving a room in memory.
- Optional incremental log storage `room_live_session_entries`, behind `LIVE_SESSION_LOG_ENTRIES` (default off; runbook `docs/S1_ENABLE_AND_ROLLBACK.md`).
- Dedicated command receipts (`roomCommandReceiptStore.ts`) plus receipts embedded in the shell give move idempotency across restart.
- Terminal completion (match record, ranked rows) has its own recovery sweep (`terminalCompletionRecovery.ts`, `completionPending`).
- Graceful shutdown (`platform/gracefulShutdown.ts`): close admission, emit `server:shutdown`, drain work, flush all pending live sessions within a 25 s budget, close sockets, exit non-zero if incomplete.
- Retention: a daily reaper deletes `room_live_sessions` rows untouched for 7 days, excluding rooms in memory.

What is held in memory or not yet guaranteed (facts about today's structure; the properties required of the design are in the next section):
- Rehydration is **lazy**: a room returns to memory only when someone attaches (`ensureRoomHydrated` from `roomSocketAttach.ts`). Resolution of a rated room nobody returns to is tracked as risk 3 in the status doc.
- Moves are acknowledged before the snapshot write completes (risk 2 in the status doc); the debounce window defines the current loss window.
- Timers are in-memory: disconnect grace (30 s / 120 s), idle forfeit clock, tournament turn clocks, matchmaking seat deadlines. After a restart they are re-derived only where a recovery path exists (tournament recovery does; whether every timer is re-armed on hydrate is not verified).
- Socket membership, per-socket seat maps and reconnect holds are in memory. Guest seats rejoin by a signed capability (`guestReconnectCapability.ts`); signed-in seats by verified account id.
- Matchmaking queues and tombstones are in memory (abort tombstone risk 4).
- Nothing prevents two processes from both hydrating the same room (during a deploy overlap, old and new run together; the status doc states "any change to shared persistence must be safe in both").

How rejoin works: client reconnects, sends the join/attach for the room code, the server calls `ensureRoomHydrated` (shared in-flight promise per code), validates the row (match id, freshness, shape), applies it, reclaims the seat by account id (or guest capability), re-sends masked state. Outcomes are explicit: hydrated, not found, shell only, snapshot invalid, freshness unknown, persistence unavailable.

`/health` `reviewYield.liveRooms` is the count of rooms the review scheduler sees as live (`reviewCompletion/reviewLivePlayYield.ts`); the merge rule uses it as a proxy for "a deploy would disrupt games". Whether it counts every kind of room is not verified.

Conclusion: the repo already has snapshot-and-rehydrate with a write fence; the designs below extend it rather than start a new store.

Properties the design must achieve (requirements, not a defect list):
- At most one process serves a given room at any moment, provable from stored data, including during a deploy overlap.
- A move is acknowledged only once durable, or the loss window is bounded, stated and tested.
- Every timer and queue that matters (disconnect grace, idle clock, turn clocks, matchmaking deadlines and tombstones) re-arms or is re-derived when a room is hydrated.
- Every rated room reaches a terminal state, whether or not a player returns after a restart.
- Recovery after a cold start (restart, sleep) does not depend on a player reconnecting first.

## 4. Invariants (must hold in every design)

1. Server authority: only the process holding the room acts on it; clients never supply state.
2. Single writer: at most one process may accept moves for a room; a stale holder is refused by the database, and also stops serving.
3. Idempotency: a retried command (same receipt key) after any restart or handover yields the original result, never a second effect.
4. No rating or result duplication or loss: terminal completion is claimed exactly once (builds on `docs/design/terminal-outcome-fence.md` and `terminal-claim-and-abort-marker.md`); recovery after a handover cannot produce a second ranked row.
5. Bounded resources: rooms in memory, rows read at boot, hydration concurrency, snapshot size, retry queues and held leases all have stated caps; boot must not load every room.
6. Recoverability: from stored data alone, any non-terminal room can be resumed or resolved (including rated rooms nobody returns to).
7. Seat and identity binding survive: the seat map, roster and guest capability validate identically on any process; no seat can be claimed by a different identity because the process changed.
8. Monotonic state: the stored sequence never moves backwards (existing monotonicity tests).
9. Hidden information stays hidden: stored unmasked state is never sent to clients; storage access stays server-only.

## 5. Candidate designs, ranked

### A. Drain-on-deploy plus eager rehydrate, single instance (recommended first; free-tier compatible)

Properties: keep one process. Make planned stops lossless and fast, and make recovery after any stop proactive.
- On SIGTERM or a drain signal: stop admitting new rooms and moves, finish and persist in-flight commands, write a final snapshot per live room (this largely exists in `gracefulShutdown.ts`), mark each room "handed over" with the writer epoch, then exit.
- On boot: eagerly (bounded, rate-limited) rehydrate rooms that are non-terminal and recently updated, so timers re-arm and unreturned rated rooms reach a resolution without waiting for a player; older rooms resolve through the terminal-completion sweep.
- Close the durability gap for moves in rated rooms: acknowledge only after the write (or keep the ack and surface "saving" state), behind a flag, measured for latency.
- Deploy overlap: a new process refuses to take rooms while an older epoch is still writing them (see lease below); the older one drains and releases.
- A separate "deploy gate" in CI or the runbook replaces the human liveRooms check: drain makes a deploy safe at any liveRooms, with the check kept as a belt-and-braces alert for the first releases.
Free tier: the sleep problem is not solved by code; a sleeping instance is a cold start. Design A must work on the free tier: free-tier sleep is an explicit constraint, and no paid plan is assumed (owner spend-gate ruling 2026-12-24: no paid upgrades until the code is best and the product is marketing-ready). Code cannot prevent a sleep; it can make the cold start safe, because eager rehydrate recovers games without a player returning. The existing ping monitor remains the only mitigation in scope.
Cost: low. Mostly existing pieces plus a lease row and boot sweep. Risk: moderate (touches room lifecycle).

### B. Snapshot-and-rehydrate with a database lease (multi-process ready, still free)

Properties: any process may host a room, but only the holder of a time-bound lease on that room. Lease = stored holder id, epoch, expiry; taken and renewed through one atomic database operation (conditional update, not read-then-write); every snapshot write and every terminal completion carries the epoch and is refused if the lease is lost. A process that fails to renew stops serving the room and tells sockets to rejoin. A load-balancer is out of scope: with sticky routing by room code this gives two or more instances, without it clients rejoin through whichever instance answers and the lease decides.
- Replaces the in-process per-room locks (L12 "top 3 locks to database primitives") one at a time.
- Needs extra database writes per room (renewals); egress and CPU must be measured on the local stack first (`docs/CAPACITY_2026-12.md`). On the free Supabase tier the write budget may be the limit: not verified.
- A second instance on Render is paid; so B's scale benefit is deferred by the spend gate, but its lease and fencing parts are useful for A and are the safe way to handle deploy overlap.
Cost: medium-high. Risk: high (time-based correctness; clock skew; split brain if expiry is mis-sized).

### C. External store (Redis or similar) for room state and pub/sub (deferred)

Properties: room state, locks and cross-instance fan-out in a managed in-memory store. Lowest latency, natural sockets adapter for several instances. **Paid service: deferred by the 2026-12-24 spend-gate ruling, and contrary to the roadmap rule "no Redis" until the owner changes it.** It adds a second source of truth to keep consistent with the database and a new failure domain. Listed only for completeness; revisit when load, not design, forces it.

Ranking: A now (post-freeze), B's lease introduced inside A's second phase, C only on evidence of need and owner approval.

## 6. Failure modes and kill switch / rollback

| Failure | Required behaviour |
|---|---|
| Crash between ack and snapshot | Bounded loss of the last move, never a result; client resends, receipts replay or reject. |
| Stale process keeps serving after lease or epoch loss | Writes refused; it stops serving that room and tells clients to rejoin. |
| Database unavailable | Games continue in memory, writes retry with the existing bound, new rooms refused above a stated threshold; recovery needs no manual step. |
| Hydration storm after restart | Concurrency and rate caps; players see "reconnecting", not errors. |
| Corrupt or foreign snapshot | Refused with an explicit outcome; room marked for the completion sweep, never silently dropped. |
| Lease expiry mis-sized | Rooms flap between holders; detect by a counter and a stated alert, flag off restores single-holder behaviour. |
| Deploy overlap | Old and new processes must both be safe (status doc rule); new code never takes a room an older epoch is still writing. |

Kill switches (to be registered in `server/src/envSchema.ts` when built, names illustrative): one flag per behaviour, each default off, each off = today's behaviour: eager boot rehydrate, ack-after-durable for rated rooms, room lease. Rollback: turn the flag off and restart; stored rows stay valid for old code because new columns are additive and optional (forward-only migrations, per the status doc). No phase may require dropping a column.

## 7. Data model sketch (prose only; no SQL; nothing applied)

- Existing `room_live_sessions`: add optional lease fields (holder id, lease epoch, lease expiry) and a "drained at" marker. Old code ignores them.
- Existing writer-epoch allocation is reused as the lease epoch source.
- A small per-process registry (process id, started, last heartbeat, draining flag), so a new process can tell "old process still alive" from "old process gone", and so the health endpoint can report it. Rows expire by retention.
- Terminal completion keeps its own claim (separate design); the lease epoch is attached to the claim so a stale holder cannot complete.
- No client-visible schema change. Row access stays server-only; any new table gets the same access boundary and the repo's schema-guard tests.

## 8. Phased plan with tiers

Every phase below touches rooms or persistence, so each is **Tier C** (open the PR, wait for the owner, never merge) unless noted.

| Phase | Content | Tier | Gate |
|---|---|---|---|
| 0 | This document merged; measurement of today's gaps on the local stack only (restart with N rooms, count lost moves, time to resume, boot rehydrate cost) | A (docs, local tests) | owner reads |
| 1 | Boot-time eager rehydrate, bounded, behind a flag, observe mode first (log what it would load) | C | failing chaos test first; independent review; flag and rollback stated |
| 2 | Drain-on-deploy hardening: handed-over marker, overlap rule, `/health` reports draining and process age | C | C2 and C3 chaos scenarios pass with flag on and off |
| 3 | Optional ack-after-durable for rated rooms | C | latency measured; client "saving" copy is the only Tier B part |
| 4 | Room lease (database conditional update), fencing of snapshots and completion | C | design addendum and owner sign-off first; no multi-instance yet |
| 5 | Convert top in-process locks to database primitives (roadmap L12) | C | one lock per PR |
| 6 | Multi-instance routing and external store | C | only after the spend gate and owner approval |

Each phase: one kill-switch flag, one rollback sentence, golden and rating tests untouched (no rules change), status doc updated in the same PR.

## 9. What must be true before any code

1. The v1 freeze has ended (not before 2027-01-18) and `docs/LAUNCH_V1.md` shows no open P0.
2. The owner has answered the questions in section 11 and the lead has ruled Wave 3 may start.
3. Phase 0 measurements exist from the local stack (not production), including the cost of rehydrating a realistic number of rooms.
4. The terminal-claim design (`docs/design/terminal-claim-and-abort-marker.md`) and its migration state are known: duplication safety under handover depends on it.
5. Branch protection and CI Gate are enforced (`CLAUDE.md` auto-merge condition), and a chaos job runs on a schedule.
6. Any migration is drafted for the owner and applied by the owner; agents never apply SQL.

## 10. Test strategy

- Failing test first, shown failing on old code, per phase.
- Restart chaos on the local loopback stack only: `chaos:ranked-restart`, `terminalCompletionHardRestart`, and `chaos:multiplayer-restart` pointed at the local stack (its header names production; do not run as written). Scenarios C2, C3 of `docs/ops/chaos-soak-design.md`, each with each new flag off, on, and flipped across the restart.
- New cases: kill during a deploy overlap; two processes racing to take the same room (exactly one serves, the other refused); lease expiry during a hand; kill between terminal claim and completion (one ranked row pair); hydration storm with a cap; stale holder resumes after a pause (writes refused); seat reclaim by the right identity only, across a handover; idle and grace timers re-armed after hydrate.
- Property: after any sequence of kills and restarts, the stored sequence never decreases and the final state equals the state a client last saw.
- Nightly: a short soak (`soak:mp-private-authority`) in CI against the dev project, non-blocking first. Production is never chaos-tested; it gets read-only GETs only.
- Playwright reconnect specs are only touched if client behaviour changes, then x10 with no retries.

## 11. Open questions for the owner (max 5)

1. Is lossless-on-deploy (design A) enough for the first year, or is more than one instance a real requirement (design B/C)? This decides whether leases are built at all.
2. Rated rooms nobody returns to after a restart: resolve as abandoned after a time limit (which limit), or restore and let the idle clock decide?
3. For rated moves, which is preferred: acknowledge only after the move is durable (added latency), or keep the fast acknowledgement with a bounded, stated loss window?
4. Free-tier sleep is a standing constraint (no paid plan assumed). Is a cold start that recovers games within a stated time (which time) acceptable as the free-tier target?
5. When may Wave 3 begin: the day after the freeze, or after the first App Store review result?

## 12. Not verified

No code, test or script was run for this document. Production behaviour (Render plan, whether S1 is enabled, migration state, `liveRooms` coverage, timer re-arm on hydrate, free-tier Supabase write limits) was not checked; only repository text at `4db755e2` was read. Latency, memory and egress effects of any design are unmeasured. The tier tags follow `CLAUDE.md`; the owner may reclassify.
