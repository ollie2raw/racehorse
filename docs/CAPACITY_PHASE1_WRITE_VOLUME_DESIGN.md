# Capacity phase 1: write-volume reduction (design), and phase 2: drain-style deploys

Status: DESIGN ONLY. No server, schema, flag or deploy was changed by this document, and no SQL was run. It follows
`docs/CAPACITY_2026-12.md` (phase 0, measured) and is the design for rows 1 and 2 of its section 8. Nothing here is approved to
build; section 11 lists the decisions the owner has to make first.

How to read the claims. Every number and every statement carries one of three tags, and an untagged number is a bug in this document:

- **[M]** measured, and cited to `docs/CAPACITY_2026-12.md` (written "capacity doc, section N") or to another measured source named in place.
- **[C]** read from the code at the cited `file:line` on `origin/main` (317113c3). Not executed, not reproduced.
- **[E]** estimate, **not measured**. My arithmetic or my reasoning. Every [E] must be replaced by a harness number before a build decision rests on it.

Public repo: this document describes defences and recovery behaviour only.

## 0. Summary

1. **The write that dominates is a full-row upsert of `room_live_sessions` per action** (95.7 % of database bytes, mean 107 KB, 102.5 per game;
   capacity doc, section 4 [M]). At 1600 players that statement is where the database path saturates (197 s of 240 s execution time, mean 3.0 ms
   against 0.1-0.2 ms for the other statements; capacity doc, section 3 [M]).
2. **A first step already exists and is off.** `LIVE_SESSION_LOG_ENTRIES` (S1) stops sending the event log and per-seat move logs with every
   snapshot and appends them to `room_live_session_entries` instead (`roomLivePersistence.ts:949-951, 1003-1017, 1110-1170` [C]). The repo
   reports 13.2 MB to 2.3 MB uploaded per full 30-point match with it on (`docs/perf-budget.md`, row "Room-session upload per full 30-point
   match" [M], stub Supabase, different matches) and that it is not enabled in production (`docs/ops/hosting-cost-plan.md:31` [M]). **The
   capacity harness was run with it off** (the runner spawns the server without the flag, `server/scripts/loadtest/runner.ts:78` [C]), so the
   measured 11.5 MB per game is the flag-off figure. Consequence: the "at least 80 % fewer bytes per game" target is probably reachable by
   turning S1 on alone, and what S1 does not change is that **one full snapshot (game state plus shell, plus the 128-entry receipt list) is still
   rewritten on every action**. This design removes that, and the acceptance in section 9 therefore has to be set against both baselines.
3. **Design in one paragraph.** Keep `room_live_sessions` as the snapshot. In journal mode a mid-hand `game:action` flush appends one thin journal
   row (the actions, a post-state digest, small shell scalars, the receipt data) plus the log entries it already would under S1, in **one
   transaction through a new RPC that checks the writer epoch and the sequence in the same statement**. A full snapshot is written at hand
   boundaries, at every N-th flush (N = 10 [E]), at terminal, on any non-action lifecycle change, after hydration, and at graceful shutdown. Recovery
   loads the snapshot, replays the journal tail through the same pure engine transitions the live path uses, and refuses to serve a state whose
   digest does not match.
4. **Kill switch:** `LIVE_SESSION_JOURNAL` = `off` (default) | `shadow` | `on`, registered in `server/src/envSchema.ts`. Rooms carry their own
   mode marker, so hydration follows the row, not the flag (the same rule S1 uses).
5. **Estimated result** (section 9.1, all [E]): about 1.2 MB per game against 11.5 MB measured (about 89 % fewer; range 85-92 %), and about half of the
   S1-on figure. **The request count does not fall** (about 298 per game, same as today) unless the receipt write is folded into the append (a
   v1.1 option, about 30 % fewer requests [E]). What falls is bytes per request and TOAST-row rewrites, which is what saturated at 1600.
6. **Riskiest parts:** (a) extracting the engine transitions out of `rooms.ts` so that live play and replay share one function; (b) mixed
   versions during a Render deploy overlap and during a Render rollback (a pre-journal binary reading a journal-mode room loses at most N actions
   silently; section 7.4); (c) the digest being computed over a canonical form, because Postgres `jsonb` reorders keys.

## 1. What the code does today

### 1.1 One snapshot per flush, flushes follow every commit

- Every committed room mutation calls `notifyLiveRoomStateCommitted` (`server/src/rooms.ts:247-249` [C]), whose hook schedules a debounced persist
  (`schedulePersistLiveRoomSessionForRoom`, `roomLivePersistence.ts:262-264`; `schedulePersistLiveRoomSession`, `:1420-1438`; debounce
  `LIVE_PERSIST_DEBOUNCE_MS = 75`, `:50` [C]). Commits inside 75 ms coalesce into one write of the latest state (`pendingPersistByRoomCode`, `:1423`).
  Measured: 102.5 snapshot POSTs for about 90 actions per game (capacity doc, section 4 [M]).
- The `game:action` handler then decides how long the player waits (`registerGameplayActionHandlers.ts:194-261` [C]):
  - **Mid-hand move**: broadcast immediately, persist off the critical path (`flushScheduledLiveRoomPersistence` is started, not awaited, at `:231-258`).
    A persist that never lands leaves memory ahead of the database until the next successful write or a restart; the code names this the MP-JIT-1
    accepted risk (`:226-230`). The next write is a full upsert, so any later success catches the row up fully.
  - **Hand over, game over, or a shutdown in progress**: persist synchronously and roll the commit back if the room is not durably recoverable
    (`:200-222`, `rollbackRoomGameplayCommit`).
- `persistLiveRoomSessionNow` (`roomLivePersistence.ts:1258-1319` [C]) is the single-flight writer per room: it builds the row, writes it, and marks
  durability success only if the room's `(asyncStateVersion, state.sequence, eventSequence)` fence still equals what was written, otherwise it loops and
  writes the newer state (`:1278-1289`). A database fence refusal is terminal for the process and is never retried (`:1298-1300`).

### 1.2 What a snapshot row contains

`buildLiveSessionRow` (`roomLivePersistence.ts:630-677` [C]) clones the room and writes: `game_state` (the full unmasked `GameState`, including both hands
and the boneyard order; `assertUnmaskedGameStateForPersistence`, `:303`), `game_state_sequence`, `room_shell` (`serializeRoomShell`, `:363-394`: config,
`asyncStateVersion`, `durabilityCommit`, the three ready sets, `lastHandEndedAtMs`, `lastBroadcastScores`, **`ghostMoveLogs`** (`:378`), `ghostTurnIndex`,
`matchLogged`, `leadTracker`, the abandon fields, **`actionReceipts`** (`:392`), `completionPending`, `writerEpoch`), `engine_seat_ids`, `roster`,
`last_event_sequence`, **`events`** (`:668`), the participant ids and the match links. In the capacity doc's measurement `room_shell` grew from about
1 KB to 225 KB and `events` from 2 KB to 76 KB over a game, about 2.3 KB larger per action (capacity doc, section 4 [M]).

The table is `room_live_sessions` (`supabase/room_live_sessions.sql:10-64`; the `2026-09-01_room_tables_schema_and_grant_lockdown.sql` migration
supersedes it as source of truth [C]). Its indexes: `(status, updated_at desc)` partial, tournament match, matchmaking match, GIN on
`participant_user_ids` (`room_live_sessions.sql:51-64` [C]). Because `updated_at` is in an index, every upsert is a non-HOT update [E, from the index
definition; HOT behaviour not measured].

### 1.3 The existing S1 mode (what is already built)

- `isLiveSessionLogEntriesEnabled()` reads `process.env.LIVE_SESSION_LOG_ENTRIES === 'true'` per write (`roomLivePersistence.ts:949-951` [C]); it is
  registered in `envSchema.ts:94` as `flagTrue` [C].
- Per write, `buildLogEntriesSince` sends only log entries after the last confirmed index (`:1003-1017`), the snapshot goes without `events` and
  `ghostMoveLogs` (`omitLogs`, `:630-657`) and carries `logStorage: 'entries'`, `eventCount`, `ghostMoveLogCounts` (`:1132-1139`), all through the RPC
  `persist_room_live_session(p_session, p_entries, p_restore)` (one transaction; latest body in
  `supabase/migrations/2026-10-16_room_live_session_generation_fence.sql`, the `persist_room_live_session` definition [C]), into
  `room_live_session_entries (room_code, stream, idx, entry)` with primary key `(room_code, stream, idx)` and `on delete cascade` to the snapshot row
  (`2026-10-05_room_live_session_entries.sql:23-30` [C]).
- Hydration follows the row's own marker, not the flag (`loadLiveRoomSession`, `:1575-1578`; `attachLogEntries`, `:1179-1256`, which reads entries below the
  snapshot's counts and fails closed with `snapshot_log_entries_missing`). A failed entries write falls back to a full row for 60 s, a missing RPC
  for 10 min, and a fence refusal never falls back (`:1126-1165`).
- The finalize-and-delete path after a terminal state writes a **full row** whatever the flag says (`finalizeAndDeleteLiveRoomSession`,
  `:1393-1396` [C]). `docs/ops/hosting-cost-plan.md` section 7 says terminal rows also go through entries; the code at those lines does not. Flagged, not resolved.

### 1.4 Fencing today

All of it is in database triggers on `room_live_sessions`, installed by `2026-10-16_room_live_session_monotonic_fence.sql` and
`2026-10-16_room_live_session_generation_fence.sql` [C]:

- **Writer epoch.** `next_room_writer_epoch()` hands each process a unique increasing number at boot (`generation_fence.sql:56-65`;
  `allocateWriterEpochOnce`, `roomLivePersistence.ts:586-622`; fixed for the process lifetime, `:500-506`). It is stamped into
  `room_shell.writerEpoch` (`:662`). The trigger `enforce_room_live_session_monotonic` refuses a snapshot whose epoch is lower than the stored one
  (`room_live_session_stale_writer`) and one whose `(effective game sequence, last_event_sequence)` is lower than stored
  (`room_live_session_stale_write`) (`generation_fence.sql:155-199` [C]). It also refuses terminal-to-active regression and keeps `matchLogged`,
  `completionPending`, `completionRecovery` monotonic.
- **Room generation.** `room_live_session_generations` orders matches per room code and refuses a write for an older match or a recreate of a retired
  match except by the same writer epoch or an explicit `p_restore` (`generation_fence.sql:67-140`).
- `/ready` reports 503 while the epoch is still being allocated or failed (`registerHealthRoutes.ts:241-258` [C]).
- The process refuses to rate-write on an unproven claim: forfeit paths read the stored row's epoch first (`roomForfeit.ts:407-417` [C]).

### 1.5 Receipts today

- In memory: `cacheByRoomCode`, TTL 5 min, cap 128 per room (`gameActionIdempotency.ts:44-45, 47`). `withGameActionIdempotency` stores the ack after
  `execute()` returns and writes the `room_command_receipts` row **only after the snapshot write for that move is durable**
  (`deferReceiptPersistUntilDurable`, `:254-265, 305-338`; the handler passes `persistDurableGate`, `registerGameplayActionHandlers.ts:171, 277` [C]).
  The row is `(room_code, player_seat_id, request_id)` with `ack jsonb`, `expires_at` (`2026-08-01_room_command_receipts.sql:10-20`, applied by
  `2026-09-01_apply_room_command_receipts_and_mp_authority_events.sql` [C]); the POST is fire-and-forget (`roomCommandReceiptStore.ts:75-125`).
- Embedded in every snapshot as `room_shell.actionReceipts` (`serializeRoomShell`, `:392`), and re-loaded from both places on hydration
  (`applyLiveSessionRoom.ts:58-66`; `roomLivePersistence.ts:1716-1725`).
- A retry is answered from the receipt before any state check (`lookupGameActionReceipt`, `registerGameplayActionHandlers.ts:137-149`), and a reused
  request id with another payload fails closed through the fingerprint (`gameActionIdempotency.ts:62-76, 289-295`).
- **Reading, not reproduced:** the flush that the handler starts at `:231` builds its row synchronously (the build runs before the first `await`
  in `persistLiveRoomSessionNow` -> `persistLiveSessionForRoom` when the epoch is settled), and `storeCachedAck` runs only after `execute()` returns
  (`gameActionIdempotency.ts:306-309`). So the snapshot written for an action does not contain that action's own receipt; the next snapshot does. If
  the process dies after the snapshot is durable and before the receipt POST, a retried request id finds no receipt and is re-run against a state that
  already contains the move [C, reasoning only, no test]. Section 5 closes this window as a side effect.

### 1.6 Recovery today

- **Lazy, per room.** Nothing rehydrates rooms at boot. A room is rebuilt when a client re-attaches: `roomSocketAttach.ts:278-279` calls
  `ensureRoomHydrated`, which runs `loadLiveRoomSession`, `validateLiveRoomHydrationRow` (`roomLivePersistence.ts:777-866`: terminal rows are refused as
  `snapshot_terminal`; the commit fence must equal `(asyncStateVersion, state.sequence, last_event_sequence)`; status must match the state; etc.),
  `applyLiveSessionRow` (`applyLiveSessionRoom.ts:17-103`), and loads receipts (`:1716-1725`). After a hydration every absent seat gets a fresh
  disconnect grace (`roomSocketAttach.ts:283-309`, comment at `:296-303`). Hydration writes nothing.
- **Terminal rows owed completion** are found by a boot-time sweep (`terminalCompletionRecovery.ts:41-60`: 15 s boot delay, 15 min interval, 30 s
  minimum age), which reads the terminal row as evidence and never reopens the room.
- Capacity doc, section 5 [M]: graceful restart re-joins succeeded for every player at 800 players (p50 3.0 s, p95 4.8 s) and at 1600 took p95 24.5 s (max 50.1 s)
  with 418 acks refused as `server_shutting_down`.

### 1.7 S1 coverage matrix, and the plan is S1 first

This design builds on S1; it does not replace it. The journal (sections 2-8) is the **second** step and is only justified by what S1 leaves.

| Concern | What S1 does today | Gap left by S1 |
|---|---|---|
| Bytes | drops `events` and `ghostMoveLogs` from every snapshot, sends only new entries; 13.2 -> 2.3 MB per match with it on (`docs/perf-budget.md`, stub Supabase, different matches [M]) | Not measured in the capacity harness (it ran flag off, `runner.ts:78` [C]); the 2.3 MB residual is one full `game_state` + shell (incl. up to 128 receipts) rewritten per flush [E: that split is my reading, not measured] |
| Atomicity | snapshot upsert and entries in one RPC transaction (`2026-10-05_room_live_session_entries.sql`, replaced in `2026-10-16_room_live_session_generation_fence.sql` [C]) | none |
| Recovery proof | entries read below the snapshot's counts, fail closed on a missing index (`roomLivePersistence.ts:1179-1256`); tests in `roomLivePersistence.logEntries.test.ts`, `roomLivePersistence.flush.test.ts`, `durableStateMonotonicity.postgres.integration.test.ts`, `roomGenerationFence.postgres.integration.test.ts`; chaos `chaos:multiplayer-restart` / `chaos:ranked-restart` passed on the dev project flag off and on (`docs/ops/hosting-cost-plan.md:354`, `docs/audits/backend-lifecycle-reliability.md:133` [M, as reported there]) | No test compares the state recovered with the flag on against the state recovered with it off for every flush boundary of a game (section 9.3 item 3, run against S1 first); never run on production traffic; hosted-Supabase behaviour of the RPC not exercised by the harness (scratch Postgres) |
| Receipts | unchanged: embedded in the snapshot and a separate table row after durability | the section 1.5 window (reading only) |
| Epochs and fences | the RPC writes the snapshot, so every existing trigger (epoch, sequence, generation, terminal) applies unchanged | none for S1; a journal append would bypass those triggers and so needs its own check (section 6) |
| Terminal | final full row path unchanged (`:1393-1396`); doc/code disagree (section 1.3) | resolve the discrepancy before enabling |
| Retention | entries cascade with the row; 7-day reaper deletes rows (`roomRetentionReaper.ts`) | the entries table holds the whole log until completion; at most a few hundred KB per room [E] |
| Rollback | flag off at runtime; hydration follows the row marker; fallback to full rows on any non-fence failure (`:1126-1165`) | per the migration header, rows written in entries mode hydrate without logs on a binary that predates S1; current production already contains S1 code, so that boundary is already passed [C: S1 merged 2026-10-06, `hosting-cost-plan.md:31`] |

**Delta to reach at least 80 % fewer bytes with identical recovered state:** the 80 % bar (at most 2.3 MB per game against 11.5 MB [M]) is probably met by S1 alone [E, unmeasured in this harness]; the missing work is **validation**, not code. The journal is only needed if the validated S1-on run still shows the snapshot route dominating at 800-1600 players.

**Validate-and-enable plan for S1 (before any journal code).** Every result below is currently **NOT MEASURED**.

1. Harness, dev stack, flag off versus on, same machine, back to back: `writepath.ts` + `analyze-writepath.ts` (4 games at 30 points, one pair), then `runner.ts` at 400 / 800 / 1600 with the SIGTERM restart. Record bytes and requests per game, `pg_stat_statements` share of the snapshot route, p95 ack, "Move couldn't be saved" count, re-join success. Pass: at least 80 % fewer bytes per game than flag off; no new failed re-joins; no `snapshot_log_entries_missing`.
2. Add the missing equality test (section 3.4 / 9.3 item 3) for S1 versus classic and show it passes on `main`; resolve the section 1.3 terminal-row discrepancy.
3. Re-run `chaos:multiplayer-restart` and `chaos:ranked-restart`, flag off and on, on the dev project (never production), as the S1 PR required.
4. Owner enables `LIVE_SESSION_LOG_ENTRIES=true` on Render (the migration `2026-10-05_room_live_session_entries.sql` and the generation-fence migration are already in the chain; confirm both are applied in production first, read-only check by the owner). Watch the `LIVE_SESSION_LOG_ENTRIES write failed` log line and `/health` `liveSessionLogEntries`. Rollback: unset the flag; hydration follows the marker.
5. Only then decide the journal (sections 2-9) from the measured S1-on residual.

## 2. Data model

### 2.1 The journal row

One new table, `room_live_session_journal`, one row per **flush** (a flush covers the 1..k actions committed inside the 75 ms debounce window).

| Column | Type | Purpose |
|---|---|---|
| `room_code` | text, FK to `room_live_sessions(room_code)` on delete cascade | owner; cascade removes the tail when the live row is deleted, as S1's entries do |
| `jseq` | integer, check `>= 1` | per-room journal counter; 1, 2, 3...; contiguous; primary key with `room_code` |
| `match_id` | uuid | the match the row belongs to; a different `match_id` than the snapshot's is ignored and refused on append |
| `writer_epoch` | bigint, check `> 0` | the process epoch that wrote it (section 6) |
| `entry` | jsonb | see below |
| `created_at` | timestamptz default `now()` | diagnostics only |

`entry` (version 1):

```
{ "v": 1,
  "actions": [ { "seat", "type": "MOVE"|"DRAW"|"PASS", "tile": {"high","low"}?, "position"?, "requestId"?, "fp"? } ],
  "after":   { "stateSeq", "handNumber", "digest",            // digest of the canonical post-state, see 3.2
               "eventCount", "lastEventSeq", "ghostCounts": {seat: n},
               "ghostTurnIndex", "lastBroadcastScores", "leadTracker",
               "fence": { "asyncStateVersion", "stateSequence", "eventSequence", "commitId" } },
  "receipts": [ { "seat", "requestId", "fp", "ack": { "ok", "sequence", "forcedDraw"? }, "expiresAtMs" } ] }
```

The log entries themselves (events, ghost move log) are **not** in `entry`: the same RPC writes them to the existing `room_live_session_entries`
table with the existing `(stream, idx)` keys, exactly as S1 does today. That keeps one store for logs and makes the journal row thin.

Size per flush (all [E], not measured): the thin row about 0.5-1 KB (actions about 100 B each, the `after` block about 300-400 B, one receipt about 200 B);
the log entries about 2.5 KB per action (about 1 KB of events, about 1.5 KB for the ghost move entry, whose `board_state` and `hand_before` are
copied per move, `rooms.ts:1329-1340` [C]). **Per action about 3.2 KB, range 2-6 KB** [E], to be replaced by a harness figure (section 9.2).

### 2.2 What stays a snapshot

`room_live_sessions` keeps its exact schema and meaning. A snapshot row is written (full upsert, entries-mode as S1, through the existing RPC extended with the
journal arguments, section 8.2) at:

| Trigger | Why |
|---|---|
| Hand over, game over, abandoned (terminal) | already synchronous and the highest-stakes writes (`registerGameplayActionHandlers.ts:200-222`); terminal rows are the completion replay source (`terminalCompletion.ts:5-17`) |
| Hand start (the deal) | the only randomness in a game: `startNewHand` takes the deck as an argument and production passes a shuffled one (`packages/game-core/src/engine.ts:268-277` [C]); a shuffle cannot be replayed, so the dealt state is a snapshot |
| Every N-th journal flush (default N = 10 [E]) | bounds the replay length and the number of journal rows per room |
| Any commit that is not a pure action: ready marks, rematch, roster or seat changes, abandon, `matchLogged`, restore intent, first write after hydration | detected by the shell allowlist below |
| The first write after hydration | claims the room under the new epoch (section 6) |
| Graceful shutdown | compaction so the next process replays nothing (section 7.3) |
| Journal append refused or failed twice | fall back to snapshot, as S1 falls back to full rows (`:1153-1164`) |

**Allowlist rule (default-safe).** The journal may carry only state that is explicitly modelled: `game_state`, `events`, `ghostMoveLogs`, `ghostTurnIndex`,
`eventSequence`, `lastBroadcastScores`, `leadTracker`, and the receipts. At flush time the writer computes a short hash `H` over everything else in the
snapshot (config, the three ready sets, `lastHandEnded*`, abandon fields, `matchLogged`, `scheduledTournamentBotTier`, roster, status, `asyncStateVersion`)
and compares it with `H` at the last snapshot. Any difference, or `state.handNumber` changing, or `handOver`/`gameOver` becoming true, forces a snapshot. A
field added to the room later is therefore snapshotted by default, never silently dropped. `asyncStateVersion` changes only in lifecycle paths
(`rooms.ts:884, 963` [C]), not in `act`, which is what makes a pure-action flush recognisable.

### 2.3 What a snapshot contains versus what is reconstructable

| State | In the snapshot | In the journal tail | Reconstructed by replay |
|---|---|---|---|
| `game_state` (hands, boneyard order, board, scores, sequence) | yes | no (only the digest) | **yes**, through the engine transitions |
| `events` and `ghostMoveLogs` | counts only (entries mode); rows in `room_live_session_entries` | counts at the tail | **no**; read verbatim from the entries table (they carry wall-clock timestamps and uuids, `roomEvents.ts:19-31` [C], so they cannot be regenerated) |
| `ghostTurnIndex`, `lastBroadcastScores`, `leadTracker` | yes | yes (`after`) | no; read from the last tail entry. The last two are written at broadcast time (`roomSession.ts:970` and the lead tracker above it [C]), so the journal records what a snapshot taken at the same instant would have recorded |
| `lastHandEndedAtMs`, ready sets, abandon fields, `matchLogged`, config, roster | yes | no | no; any change forces a snapshot |
| Receipts | yes (`actionReceipts`) | yes (`receipts`) | no |
| `durabilityCommit` fence | yes | yes (`after.fence`) | no; the fence of the last tail entry is used, so `validateLiveRoomHydrationRow` runs unchanged on the folded row |

## 3. Recovery after a crash

### 3.1 Algorithm (per room, at the existing hydration point)

1. `loadLiveRoomSession` reads the snapshot row (unchanged). If `room_shell.journal` is absent the room is a classic or S1 room and nothing below applies.
2. Marker present (`room_shell.journal = { v:1, baseJseq, baseEventCount, baseGhostCounts }`): read journal rows
   `room_code = R and match_id = <snapshot match> and jseq > baseJseq order by jseq` (one request; or one RPC that returns the snapshot and the tail together,
   which saves a round trip per room during a restart storm, section 11 question 6).
3. **Contiguity.** Accept rows only while `jseq = baseJseq + 1, + 2, ...`. The first missing number ends the tail. A row for a different `match_id`
   ends the tail. Rows beyond a gap are not applied and are logged as an anomaly (section 3.3).
4. **Epoch monotonicity.** `writer_epoch` must be non-decreasing along the tail and `>=` the snapshot's `writerEpoch`; a violation ends the tail at the last good row.
5. **Replay.** Start from the snapshot `game_state`. For each tail row, apply its `actions` in order through `applyActionToState(state, seat, action)`
   (section 3.2), then compute the canonical digest of the resulting state and require it to equal `after.digest` and `after.stateSeq`. A mismatch ends
   the tail at the previous row (that row is not applied) and raises an alert.
6. **Fold.** Build the same `RoomLiveSessionRow` shape `parseLiveSessionRow` returns today, with `game_state` from the replay, `game_state_sequence` and `last_event_sequence`
   from the last applied row, the shell scalars and fence from its `after`, `events` / `ghostMoveLogs` read by `attachLogEntries` using the **tail's counts**
   (`eventCount`, `ghostCounts`) instead of the snapshot's, and receipts = snapshot receipts plus tail receipts.
7. Run the existing `validateLiveRoomHydrationRow` on the folded row (unchanged), then `applyLiveSessionRow`, then load the table receipts. From here on
   everything downstream is the existing code, which is how "same recovered state as today" is kept honest: the folded row must be indistinguishable from a
   row a legacy per-flush snapshot would have stored at the same flush.
8. **Claim.** The first persist of a hydrated room in journal mode is a snapshot with `baseJseq = head of the folded tail`; it carries the new process epoch and
   deletes journal rows `<= baseJseq` in the same transaction (section 6.2).

### 3.2 Determinism with game-core

- The engine is pure given its inputs. `applyMove`, `drawOne`, `getLegalMoves`, `finalizeMandatoryAutoPasses` take and return `GameState`
  (`packages/game-core/src/engine.ts:348-537`; the server re-exports them, `server/src/game/engine.ts:1` [C]). The boneyard order is stored in the state, so a forced
  draw chain is a function of the pre-state. The only randomness is the deal (`engine.ts:268-277`), which is a snapshot trigger, and bot choices, which are
  inputs: a bot's chosen move is journaled as an action like a human's (bots call the same `actIfCurrent` -> `actUnlocked` path, `rooms.ts:1208-1236` [C]).
- The state transition inside `actUnlocked` is: `DRAW` -> `resolveDrawUntilPlayableAtomically` then `commitResolvedGameState`; `MOVE` -> `applyMove`
  (+ `resolveForcedDrawAtomically`, which only computes animation metadata from the two states) then `commitResolvedGameState`; `PASS` -> `applyMove(pass)` then
  `commitResolvedGameState` (`rooms.ts:1262-1330, 1480-1520`; `:692-757`; `:1163-1171` [C]). Those helpers are module-private to `rooms.ts` and interleaved with event
  and ghost-log appends and wall-clock reads (`appendResolutionEvents` sets `lastHandEndedAtMs = Date.now()`, `:659-666`).
- **Required refactor (behaviour-neutral, own PR, golden tests first):** move the pure part into one function `applyActionToState(state, seat, action) -> state`
  in a module with no `Room`, no `io`, no clock, and make `actUnlocked` call it. Live play and replay then share the code by construction; a replay that
  differs from live play is then a bug in the shared function and shows up in every existing multiplayer test, not only in recovery tests.
- **Canonical digest.** `jsonb` stores object keys in its own order, so a snapshot read back from Postgres has different key order than the in-memory state.
  The digest is therefore SHA-256 over a key-sorted canonical JSON of the `GameState` (game-core already ships `sha256Hex.ts`), truncated to 128 bits [E: size
  choice]. Numbers and arrays are order-preserving. The digest is a cheap equality witness, not a security measure.
- **Why a digest and not trusting replay.** Replay must reproduce what the live process held, including through engine upgrades: the journal can outlive a
  deploy by up to N actions, and a deploy that changes game rules between the write and the replay (CLAUDE.md "Rules changes" gate) would silently produce a different
  state. The digest turns that into a detected, bounded failure (section 3.3) instead of a wrong game.

### 3.3 Torn tail, gaps, divergence

| Situation | Behaviour | What the player sees |
|---|---|---|
| Last append never committed (crash before the RPC returned) | Not in the table; the tail ends one row earlier. That is exactly today's MP-JIT-1 window (`registerGameplayActionHandlers.ts:226-230`), so no new loss class; the client's retry re-executes (no receipt, section 5) | the last move is re-sent |
| RPC committed, response lost | Row present; recovery applies it; the client's retry hits the rebuilt receipt and returns the recorded ack with `duplicate` | nothing lost |
| Gap in the middle (a row missing, later rows present) | Replay stops at the gap, later rows are ignored, `journal_tail_gap` is logged and counted; the room hydrates at the last contiguous state | up to N actions revert; same class as a lost snapshot write today, but detected |
| Digest mismatch on row j | Replay stops at row j-1, `journal_replay_divergence` is logged and counted (Sentry), room hydrates at j-1 | up to N actions revert; alert |
| Entries rows missing for the tail counts | `attachLogEntries` already fails closed with `snapshot_log_entries_missing` (`:1214-1216, 1246`); in journal mode the hydration retries with the previous tail row's counts before giving up | otherwise `snapshot_invalid`, as today |
| Folded row fails `validateLiveRoomHydrationRow` | the same `snapshot_stale` / `snapshot_invalid` outcomes as today | as today |

A truncated tail is only ever **shorter**, never different: the digest forbids serving a state the journal cannot prove.

### 3.4 Acceptance for "no change in recovered state" (stated precisely)

For every flush boundary k of a game, the room hydrated from `snapshot_j + journal(j+1..k)` must be field-for-field equal, after `JSON` round trip and key
normalisation, to the room hydrated from the legacy full row a classic writer stores at flush k. Compared fields: everything `populateRoomFromSession` assigns
(`applyLiveSessionRoom.ts:23-57`), the receipts map, and the durability fence. The per-room comparison is the test in section 9.3 and also the runtime check in `shadow` mode (section 7.1).

## 4. Cost of recovery

Replay of at most N = 10 [E] flushes is engine calls on a 28-55 tile state; microseconds to a few milliseconds [E, not measured]. The extra I/O per hydrated room
is one request for the tail (or zero with the combined RPC). At 1600 players 720 rooms re-hydrate on re-attach (capacity doc, section 2 [M]); one extra request
each is 720 requests spread over the 7.8 s p50 / 24.5 s p95 re-join window [M for the window, E for the effect]. Boot cost is unchanged (no eager hydration, section 1.6).

## 5. Idempotency and `room_command_receipts`

**Decision:** keep the receipt table and its fire-and-forget POST **unchanged in v1**, and make the journal row the authoritative record of the ack.

- Ordering (unchanged contract): the table row is written only after the journal append is durable, using the same `persistDurableGate` (`registerGameplayActionHandlers.ts:171-277`,
  `gameActionIdempotency.ts:326-337`). "The receipt table never leads the durable state" stays true.
- New: each journal entry carries `receipts` for the requests it contains. On hydration the tail's receipts are installed in the in-memory receipt cache
  exactly like snapshot receipts (`hydrateGameActionReceiptsForRoom`, `gameActionIdempotency.ts:213-252`), with the `expiresAtMs` the live path computed.
  A request retried after a crash then returns its recorded `{ok, sequence, forcedDraw, duplicate:true}`, **whether or not the table POST ever happened**. This closes the
  window in section 1.5 (which I read from the code but did not reproduce; the test in section 9.3 reproduces or refutes it on the old path first).
- A retry of a request that was **not** in a durable journal row finds no receipt and is re-executed, which is correct: the action is not in the recovered state.
  Failed and uncertain acks are never stored (`storeCachedAck`, `:151-153`; `hydrate...`, `:231-232`).
- Receipt capacity: today each snapshot embeds up to 128 receipts (`:45`), about 250 B each [E], so up to about 30 KB [E] of every snapshot. In journal mode
  the snapshot keeps them (no change in recovered state) but there are fewer snapshots. Dropping the embedded copy once the table is proven present would shrink
  every snapshot by a large share [E]; deferred (question 5).
- **v1.1 option, not in v1:** fold the receipt insert into the append RPC (`insert into room_command_receipts ... on conflict do nothing`, same transaction). One
  transaction then makes receipt and journal row atomic and removes about 90 requests per game (about 30 % of 298 [E from the capacity doc's counts]). It changes
  the receipt table's writer, so it waits for the base design to be proven. Atomic RPC versus two statements: **the journal row and its log entries are one RPC
  (one transaction); the receipt stays a separate, later statement in v1.**
- `mp_authority_events` (about 93 inserts per game, 256 B, capacity doc section 4 [M]) is untouched.

## 6. Writer epochs, fencing and multiple instances

### 6.1 The append RPC checks the fence in the same statement

`append_room_journal(p_room_code text, p_match_id uuid, p_writer_epoch bigint, p_expected_head integer, p_rows jsonb, p_log_entries jsonb)` runs in one transaction
(plpgsql, `security definer`, `set search_path = public, pg_temp`, execute granted to `service_role` only, as `persist_room_live_session` is) and:

1. `select ... from room_live_sessions where room_code = p_room_code for share` (serialises against a concurrent snapshot upsert, whose update takes a conflicting row lock).
2. Refuses, with a message in the existing family so `FENCED_LIVE_SESSION_WRITE` (`roomLivePersistence.ts:1024-1030`) classifies it as terminal-for-this-process:
   - no row, or `match_id` differs -> `room_live_session_stale_generation` (reuses the existing token);
   - status `game_over` or `abandoned` -> `room_live_session_terminal_regression`;
   - `p_writer_epoch < room_shell.writerEpoch` of the stored snapshot, or `< writer_epoch` of the last journal row -> `room_live_session_stale_writer`;
   - `p_expected_head <> coalesce(max(jseq), baseJseq)` (a gap or a concurrent writer) -> `room_journal_head_mismatch` (new token, added to the regex).
3. Inserts the rows with `writer_epoch = p_writer_epoch` on every row and upserts the log entries (`on conflict (room_code, stream, idx) do update`, as S1).

So **the epoch is in every journal row and is checked in the statement that inserts it.** A process whose epoch is not strictly the newest, or whose view of the head is
stale, cannot append. Writer epoch `0` (fence migration absent, or epoch allocation failed at boot, `roomLivePersistence.ts:602-617`) disables journal mode for that process: it
writes snapshots only, which is today's behaviour.

### 6.2 The snapshot RPC gains two checks

The extended `persist_room_live_session` takes `p_journal_base integer` and `p_expected_head integer`. In the same transaction as the upsert it (a) refuses when the
journal's current head is not `p_expected_head` (`room_journal_head_mismatch`: another epoch appended, so this process's view is stale), (b) refuses a snapshot
whose effective sequence is below the journal head's `stateSeq` (a pre-journal or flag-off writer must not regress a journal-advanced room), and (c) deletes journal rows
`jseq <= p_journal_base` for the room. The existing triggers keep running unchanged.

### 6.3 Multi-instance

Two processes can hold the same room only during a deploy overlap ("Old and new server processes overlap during a deploy", `docs/multiplayer-status.md:51` [C]). The new process
always has the higher epoch (boot-order allocation, `roomLivePersistence.ts:246-248`). After it hydrates a room its first write claims it (section 3.1 step 8): from then on
the old process's append or snapshot is refused (`stale_writer`) and the old process marks the room failed and stops serving it, as it does today. Between the new process
reading the tail and claiming, an append from the old process would change the head; the claim then fails with `room_journal_head_mismatch`, and the new process
**re-hydrates** (reads again) instead of overwriting. That is the one new retry loop in this design and it needs its own test.

Everything in this design assumes one logical writer per room at a time, as today. Sharding rooms across instances (capacity doc phase 4) is out of scope.

## 7. Terminal completion, idle forfeit, shutdown, kill switch

### 7.1 Terminal completion and game over (unchanged contract)

- A move that ends the hand or the game takes today's synchronous path (`registerGameplayActionHandlers.ts:200-222`), and in journal mode that persist is a **snapshot**
  (trigger list in 2.2). The terminal row is therefore a full snapshot with an empty tail, byte-for-byte the shape the completion code reads today
  (`materializeDetachedRoomFromSession` -> `populateRoomFromSession`, `applyLiveSessionRoom.ts:76-81`; `terminalCompletionRecovery.ts` scan). Appends to a terminal room are refused (6.1).
- `insertRankedGameIdempotent`, the rating writes (`gameOverPersistence.ts:386`, `ratedForfeitCompletion.ts:75, 91`), `completionPending` and `matchLogged` are not touched.
  `roomOwesTerminalCompletion` (`terminalCompletion.ts:56-64`) is evaluated at snapshot time as today and the monotonic trigger keeps it sticky.
- After completion is logged the row is deleted (`finalizeAndDeleteLiveRoomSession`, `:1379-1417`) and the cascade removes journal and entries rows. The finalize path already writes a full
  row (`:1393-1396`), so no new terminal code path exists.

### 7.2 Idle forfeit and the other forfeit paths

Idle forfeit is an in-memory clock (`idleForfeitClock.ts:21-35`, `IDLE_WARN_MS = 120 s`, `IDLE_FORFEIT_MS = 180 s` [C]) that ends in `applyActiveMatchForfeit`. That function writes its
**write-ahead intent as a normal snapshot** (`persistLiveRoomSessionNow` with `abandonedAt` set, `roomForfeit.ts:425-433`) before any ranked row, and aborts if the database
fence refuses it (`:434-455`). Under this design that write is a lifecycle write, hence a snapshot with the journal base and head, so the fence checks in 6.2 apply to
it. No forfeit code changes. After a restart the idle clock is re-armed by the next broadcast, not persisted; unchanged.

### 7.3 Graceful shutdown

`runGracefulShutdown` closes admission, flips `/ready`, emits `server:shutdown`, drains in-flight work, then calls `flushAllPendingLiveSessions` within a 25 s total budget
(`gracefulShutdown.ts:14, 31-81`; `flushAllPendingLiveSessions`, `roomLivePersistence.ts:1484-1549` [C]). In journal mode that flush first appends whatever is pending (cheap,
must complete), then **compacts**: writes a snapshot for every room with a non-empty tail, in bounded batches, until the remaining budget is spent. Compaction is an optimisation: a room
whose compaction did not finish still recovers from snapshot plus tail. At 1600 players the stop already took 3.5 s (capacity doc, section 5 [M]); compaction of 720 rooms at about 25 KB [E] is
about 18 MB [E] and might not fit, which is why it is best-effort and why the journal exists.

### 7.4 Kill switch, dual write, rollback

`LIVE_SESSION_JOURNAL`, enum `off` (default) | `shadow` | `on`, registered in `server/src/envSchema.ts` next to `LIVE_SESSION_LOG_ENTRIES` (`:94`) with an `enum` kind
(precedent `REQUEST_VALIDATION_MODE`, `:103` [C]); `/health` exposes it as it exposes `liveSessionLogEntries` (`registerHealthRoutes.ts:140`). Two companions, also in the schema:
`LIVE_SESSION_JOURNAL_SNAPSHOT_EVERY` (int, default 10, clamp 2-50) and `LIVE_SESSION_JOURNAL_CANARY_PERCENT` (int 0-100, default 0; a room is in the canary when
`hash(room_code) mod 100 < percent`, decided once at room creation and stored as the room's mode marker). The CLAUDE.md "Definition of done" item 4 is the requirement.

- **`off`:** today's behaviour (classic full row, or S1 entries rows if `LIVE_SESSION_LOG_ENTRIES` is on). Journal code is never reached.
- **`shadow` (the dual-write period):** the process writes exactly what it writes today (the authoritative snapshot per flush) **and** appends the journal row to a
  shadow location (same RPC, tagged `shadow = true`, rows kept apart from live tail logic). After each shadow append, for a sampled fraction of flushes, the process
  reads back snapshot-plus-tail through the real recovery code and compares the folded state with its own in-memory room (section 3.4), counting matches and mismatches. Reads never use the
  journal. This mode costs **more** bytes than today (both writes) and is for the dev project and for a small canary only. It proves recovery equality on production-shaped traffic
  without depending on it.
- **`on`:** journal is authoritative for rooms whose marker says journal.
- **Per-room marker.** `room_shell.journal` on the snapshot row. Hydration follows the marker, never the flag (as `logStorage` does, `:1575`), so a flag flip cannot strand a room.
- **Flag flips to `off` while rooms are in journal mode.** The process stops creating journal rooms and, at each in-flight journal room's next flush, writes a snapshot with
  `p_journal_base = head`, which makes the tail dead and deletes it. A crash before that flush still recovers (marker-driven, tail replay). A room never has its tail dropped
  without a snapshot that contains it. Rooms created while `off` have no marker and never use the journal.
- **Flag flips to `on` while rooms exist:** existing classic rooms stay classic until they end (marker absent); only new rooms or the canary percentage change.
- **Rollback of the binary (Render dashboard rollback, `docs/multiplayer-status.md:44-47`).** A binary that predates this change hydrates a journal-mode row from the snapshot only
  and **silently loses up to N actions**: its validation compares the snapshot with itself and passes, because the snapshot is self-consistent. I found no cheap fail-closed marker (see 11,
  question 3). Hence the rule: ship in two deploys, **reader first** (code that understands journal rows, flag `off`, left for at least one full deploy cycle so no
  older binary can be started by a rollback), **writer second** (flag `shadow`, canary, `on`). And the rollback runbook: set the flag to `off`, wait until the gauge
  `journal_tail_rows` is 0 (every journal room has compacted), only then roll the binary back.

## 8. Migration needs (a plan; nothing applied)

All forward-only and additive (`docs/multiplayer-status.md:44-47`), through their own PR, dev project first, new code behind the flag. These are **Tier C** (persistence, migrations) under CLAUDE.md.

### 8.1 New table

```
create table public.room_live_session_journal (
  room_code    text    not null references public.room_live_sessions (room_code) on delete cascade,
  jseq         integer not null check (jseq >= 1),
  match_id     uuid    not null,
  writer_epoch bigint  not null check (writer_epoch > 0),
  entry        jsonb   not null,
  created_at   timestamptz not null default now(),
  primary key (room_code, jseq)
);
alter table public.room_live_session_journal enable row level security;   -- no policies: server-only
revoke all on table public.room_live_session_journal from public, anon, authenticated;
grant select, insert, delete on table public.room_live_session_journal to service_role;
```

Consistent with the existing room tables: RLS on with no policies and client roles revoked, as `room_live_session_entries` (`2026-10-05_room_live_session_entries.sql:32-36` [C]); add an empty-policy entry to
`supabase/policy-manifest.json` like the one at `room_live_session_entries` (`:74-77` [C]) so the CI posture check passes; the self-asserting `do $$` block pattern from
`2026-09-01_room_tables_schema_and_grant_lockdown.sql` for privileges. No secondary index: the primary key serves the tail read (`room_code = R and jseq > b`) and the head check.

### 8.2 New and changed functions

- `append_room_journal(...)` as in 6.1; `revoke execute ... from public, anon, authenticated; grant execute ... to service_role`.
- `persist_room_live_session(p_session, p_entries, p_restore, p_journal_base default null, p_expected_head default null)`: **create or replace** with new defaulted trailing parameters. Because it is
  replaced (`generation_fence.sql` already did `drop function` + `create`), the migration must keep the old 3-argument signature working for the reader-first deploy; PostgREST resolves by named
  arguments, so adding defaulted ones is compatible with old callers [E, to be confirmed on the dev project].

### 8.3 Retention and cleanup

- Compaction deletes `jseq <= p_journal_base` inside each snapshot RPC (so steady state is at most N rows per live room).
- `on delete cascade` removes everything with the live row at completion, abandon, the 7-day reaper (`roomRetentionReaper.ts:7-24, 30-47` [C]) and `deleteLiveRoomSession` (`:1597-1621`). No orphan is possible while the FK exists.
- The reaper needs no change. A new gauge `journal_tail_rows` (rows beyond base across live rooms) and a counter of compactions that failed are added to the hourly usage log.

### 8.4 Size against the 500 MB limit

Facts: the database was 158 MB of 500 MB on 2026-10-04, growing about 40 MB a month (`docs/ops/hosting-cost-plan.md:44, 68, 196` [M], owner measurement; not re-measured here). All of the following is [E]:

| Quantity | Arithmetic | Result |
|---|---|---|
| Journal rows per live room, steady state | at most N = 10 thin rows of about 0.7 KB | about 7 KB per room |
| At the capacity doc's 1600-player level (720 rooms playing, [M]) | 720 x 7 KB | about 5 MB |
| Snapshot per room (entries mode) | about 25 KB (range 10-40) | 720 x 25 KB = about 18 MB, against 720 x 107 KB = about 77 MB if every row stayed as large as the mean flag-off upsert (stored size is smaller after TOAST compression, not measured) |
| Log entries (`room_live_session_entries`) | grows to about 90 x 2.5 KB = about 225 KB per room by game end; about half that on average | about 80 MB at 720 rooms; **the same bytes S1 puts there and that today live inside the single row**, so this is a move, not an addition |
| Net new footprint from the journal itself | | **about 5 MB at 1600 concurrent players**; a few hundred KB at the 50-100 player level |

The journal is deleted continuously, so the persistent growth is dead tuples until autovacuum runs; autovacuum behaviour under this churn is **NOT MEASURED** (capacity doc, section 4 [M]) and is a harness item (9.2).
Whether Supabase counts WAL or dead tuples toward the 500 MB limit was not checked.

## 9. Test plan and rollout

### 9.1 Estimated effect (all [E]; replaced by 9.2 results)

Baseline [M] (capacity doc, section 4): per game mean 298 requests, 11.5 MB; about 90 actions; 102.5 snapshot POSTs; game-end PATCH 161 KB; ghost RPCs 2 x 72 KB; `ghost_profiles` PATCH 127 KB; 90 receipts at 299 B; 93 authority events at 256 B.

| Component per game | Journal mode [E] |
|---|---|
| Appended actions, about 90 x 3.2 KB | about 290 KB |
| Snapshots: 9 periodic + about 8 at hand boundaries, x 25 KB | about 425 KB |
| Terminal full row (unchanged) | 161 KB [M] |
| Ghost RPCs and profile PATCH (unchanged) | about 271 KB [M] |
| Receipts + authority events (unchanged) | about 51 KB [M] |
| Everything else (under 0.3 % today [M]) | about 35 KB |
| **Total** | **about 1.2 MB, range 0.9-1.7 MB** (S 10-40 KB, per-action 2-6 KB) |
| Versus 11.5 MB flag-off [M] | **-89 % (range -85 % to -92 %)** |
| Versus 2.3 MB S1-on (perf-budget, different matches [M]) | about -46 % (range -24 % to -62 %) |

Requests per game stay about 298 (about 85 appends + about 17 snapshot flushes replace the 102 snapshot POSTs one for one [E]); with the v1.1 receipt fold about 208 (-30 %). The 1600-player
saturation was large-row TOAST writes (3.0 ms mean against 0.1-0.2 ms, capacity doc, section 3 [M]); if appends cost like the other small statements and snapshots shrink, the database time on this route
should fall by roughly an order of magnitude [E, hypothesis, to be tested]. Server CPU: the clone, serialise and encode work (about 40 % of busy time at 800 players, capacity doc section 3 [M]) is O(snapshot) today and
O(delta) on an append [E]; `captureRoomLifecycleSnapshot`'s `structuredClone` of the whole room for rollback (`rooms.ts:262-280` [C], capacity doc phase 1b) is **not** removed by this design.

### 9.2 Acceptance with the capacity harness (`server/scripts/loadtest/`)

All with the same stack and procedure as capacity doc, section 9, and the same machine class, one variable at a time. Raw results in the PR, not asserted here.

| Step | Run | Pass condition |
|---|---|---|
| 0 | `writepath.ts` + `analyze-writepath.ts`, 4 games at 30 points, **`LIVE_SESSION_LOG_ENTRIES=true`**, no code change | gives the real S1-on baseline in the same harness (the runner needs the env pass-through; it spreads `process.env`, `runner.ts:78` [C]) and the real snapshot size S and the share of `actionReceipts` in it |
| 1 | same, journal `on` | **at least 80 % fewer database request bytes per game than the flag-off 11.5 MB [M]** (that is at most 2.3 MB), and **at least 40 % fewer than the Step 0 figure** (the journal must earn its complexity over S1); `room_live_sessions` writes per game at most 25 [E target], versus 102.5 [M] |
| 2 | `runner.ts` at 400, 800, 1600 players, journal `on`, SIGTERM restart at 62 % as in phase 0 | at 1600: the `room_live_sessions` route no longer dominates `pg_stat_statements`; p95 ack and the count of "Move couldn't be saved" no worse than the 800-player row; **zero** `journal_replay_divergence` and `journal_tail_gap`; every re-join succeeds |
| 3 | `--restart sigkill` at 200 players (phase 0 ran one) | recovery from snapshot + tail, zero failed re-joins, `shadow` comparison shows zero mismatches |
| 4 | autovacuum and table size over a 30 min run at 800 | dead tuples on the journal table bounded (target: under 2x the live rows) |
| 5 | CPU profile at 800 (`--profile`, `analyze-profile.ts`) | `structuredClone` share from `buildLiveSessionRow` and persistence falls; report the new top consumer |

No change in recovered state is **not** measured by the harness; it is proven by 9.3, and the harness only supplies the volume.

### 9.3 Unit, property and database tests (written first, shown failing on the old code where one exists)

1. **Pure transition extraction.** Golden tests that `applyActionToState` equals what `actUnlocked` produced before the refactor for the seeded games in `packages/game-core/__tests__` (the existing golden digests), including forced-draw chains and mandatory auto-passes. Behaviour-neutral PR, tested first.
2. **Canonical digest.** Same state, different key order, round trip through `JSON` and through a real `jsonb` cast: equal digests; one tile moved: different digest.
3. **Crash-recovery property test.** Seeded random games (both seats, first-legal and random policies, draws, passes, forced draws, hand ends, game ends, rematch), run through the real `act` / `readyForNextHand` with a store that implements the RPC semantics. **Kill at every flush boundary** k (and at every sub-step: after the append and before the receipt POST, after the receipt POST and before the in-memory ack, between two coalesced commits), recover through `ensureRoomHydrated`, and assert the section 3.4 equality against the legacy full row written at the same flush, plus: receipts present for every request in the tail, the next legal action applies and produces the same next state as the uncrashed room, and a retried request id returns its recorded ack with `duplicate`.
4. **Torn tail and gap.** Delete row j of the tail, flip a digest byte, change a `match_id`, truncate entries rows: each case lands in the section 3.3 table (recovered state equals the last good prefix; alert counted; never a state the digest rejects).
5. **Mixed epochs.** Real PostgreSQL integration tests in the existing style (`roomGenerationFence.postgres.integration.test.ts`, `terminalCompletionRecovery.postgres.integration.test.ts`, opt-in env): lower epoch refused on append and on snapshot; equal epoch accepted; append to a terminal room refused; head mismatch refused; snapshot below the journal head refused; compaction deletes only rows `<= base`; the cascade removes the tail; `match_id` change retires old rows.
6. **Claim and re-hydrate loop.** Two simulated processes (old epoch, new epoch) hydrating the same room while the old one appends: the new process's claim is refused with `room_journal_head_mismatch` and it re-hydrates to include the old process's row.
7. **Kill switch.** Flip `on` -> `off` mid-game: next flush is a snapshot that deletes the tail; crash immediately after the flip still recovers; hydration with the flag `off` of a journal-marked room works; a classic room never gains a marker.
8. **Chaos scripts.** `npm run chaos:multiplayer-restart` and `npm run chaos:ranked-restart` (`server/package.json:19-20`, run on the dev project only, as the S1 PR did) with the journal `off`, `shadow` and `on`, and with `LIVE_SESSION_LOG_ENTRIES` on and off.
9. **Existing suites that must stay green unchanged:** `crashRestartReattach`, `roomLivePersistence*`, `gameActionPersistRollback.integration`, `durableStateMonotonicity.postgres.integration`, `terminalCompletionRecovery*`, `handBoundaryFast`. Run both client and server vitest from their own directories (memory: server tests import client source).

### 9.4 Rollout stages

| Stage | What | Gate to the next |
|---|---|---|
| 0 | **S1 validate and enable** (section 1.7): harness off vs on, equality test, dev chaos, owner enables the flag | numbers in the PR; no divergence; S1 on in production for a soak |
| A | PR 1: extract `applyActionToState` (no flag, no schema) | goldens identical; review |
| B | PR 2 (Tier C): migration on the **dev** project only; reader-first code, flag `off` | 9.3 green; dev chaos green |
| C | Dev: `shadow`, then `on`; Step 0-3 harness numbers into the PR | section 9.2 passes on dev |
| D | Production deploy of the reader (flag `off`), one full deploy cycle | `/health` shows the new release; no rollback needed |
| E | Production `shadow`, canary 5 % of rooms (`LIVE_SESSION_JOURNAL_CANARY_PERCENT`) for a week (private and matchmaking rooms only, no tournament rooms) | shadow mismatch count 0; no `journal_*` alerts |
| F | `on` for the canary, then 25 %, 100 % | each step: counters at 0, harness re-run |
| G | Remove the shadow path and decide on v1.1 (receipt fold) and on dropping the embedded receipts | owner decision |

Each production step is the owner's (Render and Supabase settings are ask-first, CLAUDE.md). Migrations are applied by the owner, not by an agent.

## 10. Risks

1. **Refactor risk (highest).** `actUnlocked` interleaves state change, events, ghost log and clock reads; the extraction has to be provably behaviour-neutral. Mitigation: goldens first, own PR, the digest as a runtime tripwire.
2. **A divergence that is detected but costs actions.** On a digest mismatch the room reverts to the last good row (up to N actions). That is the MP-JIT-1 loss class (`registerGameplayActionHandlers.ts:226-230`) but now caused by a bug rather than a crash. Counters and alerts from the first canary hour; N is the dial (smaller N, smaller worst case, more snapshots).
3. **Mixed versions (section 7.4).** An older binary can silently roll a journal room back by up to N actions. Controlled by the two-deploy rule and the rollback runbook, not by a technical guard.
4. **Rules changes between write and replay** change the replayed state; the digest catches it; the deploy rule "no rules change while any journal room can be in flight" is simpler: a rules PR (CLAUDE.md DoD item 5) gets compaction-on-shutdown plus a wait.
5. **Two sources for logs** (`room_live_session_entries` and counts in journal rows) must agree; the S1 fail-closed behaviour already protects the read side. The write side is one transaction.
6. **S1 is not proven in production.** The journal depends on its entries machinery and on the `persist_room_live_session` RPC. S1's chaos passed on the dev project only (`docs/ops/hosting-cost-plan.md:354`, `docs/audits/backend-lifecycle-reliability.md:133` [C]). Step 0 and a production S1 canary come first (question 1).
7. **Row-lock contention.** The append takes `for share` on the snapshot row; a concurrent snapshot upsert waits for it and vice versa. Both are per-room and short; not measured.
8. **Quadratic growth is removed for the snapshot but not for the log entries table**, which still holds the whole log until completion (about 225 KB per game [E]). Fine at the measured scale; revisit if games get longer.
9. **`shadow` costs more bytes** than today while it runs (both writes); it must not be left on at scale.
10. **Free-tier DB behaviour under insert-delete churn is unmeasured** (autovacuum, WAL), as in the capacity doc.

## 11. Open questions (decisions needed)

1. **Turn S1 on first?** It is a flag, already written and reviewed, and the harness has not measured it. Recommended: Step 0 now (harness, dev), then a production S1 canary, before any journal code. If Step 0 shows S1 alone leaves the database path comfortable at 1600, the journal could wait. Owner call.
2. **Journal in `private` and `matchmaking` rooms only, tournaments excluded** (as `roomOwesTerminalCompletion` already scopes completion, `terminalCompletion.ts:15-17, 33-39`)? Recommended yes for v1.
3. **Fail-closed marker for pre-journal binaries.** I looked for one: `logStorage` counts cannot track the head without rewriting the row, and an unknown `logStorage` value would hydrate with empty logs (`parseRoomShell`, `:472-478`), which is worse. Options: accept the two-deploy rule; or a database-level guard that refuses a *snapshot* write from a writer without the journal capability (needs a capability column and writer cooperation, i.e. the same deploy ordering). Open.
4. **N.** 10 is a guess [E]. The table in 9.1 depends on S (snapshot size, unmeasured); pick N after Step 0 (smaller S favours a smaller N).
5. **Embedded `actionReceipts` in snapshots.** Keep (identical recovered state) or drop once the table is the source? Dropping is probably the largest single cut to S [E] but changes recovered state from a rebuilt-from-shell to a rebuilt-from-table receipt cache.
6. **Combined load RPC** (`load_room_live_session` returning snapshot, tail and entries in one round trip) versus three reads. Saves requests during a restart storm; adds a function.
7. **Fold receipts into the append (v1.1)?** Saves about 30 % of requests; changes the writer of `room_command_receipts`.
8. **Ghost move log entries can be derived** from pre-state and action (`rooms.ts:1329-1340`), which would cut about half of the per-action bytes [E]; not done in v1 because the log must stay byte-identical for the ghost-completion verification (the RK-10 comment at `rooms.ts:1486-1492` shows how a single bad entry dropped a match's rated row).
9. **Request count.** This design does not reduce it. If PostgREST per-request overhead (not measured; capacity doc, section 3) turns out to matter at 1600, a longer debounce for mid-hand flushes would, at the price of a wider MP-JIT-1 window. Not proposed.
10. **Is the 300-room exclusion in the reaper (`ROOM_RETENTION_MAX_EXCLUDED_ROOMS`, `roomRetentionReaper.ts:41-47`) a problem at 1600 players?** Unrelated to this design but visible while reading: with more than 300 rooms in memory the live-session retention run is skipped.
11. **No docs index.** The repo keeps no docs index that lists the capacity doc (searched for `CAPACITY_2026-12`; the only referrer is the harness runner). This document is linked from the capacity doc, section 8, instead.

---

# Phase 2: drain-style deploys

Status: design sketch. Section P2.5 is the list of what is not known. Unmeasured claims are marked as in phase 1.

## P2.1 What happens today on a deploy (code)

1. Render sends SIGTERM to the old process (the code assumes this; the platform behaviour is in P2.4). `registerGracefulShutdownHandlers` installs SIGTERM and SIGINT handlers once (`gracefulShutdown.ts:83-89`, called at `index.ts:857` [C]).
2. `runGracefulShutdown` (`gracefulShutdown.ts:31-81` [C]), in this order:
   - `closeProcessAdmission()` synchronously (`processLifecycle.ts:36-47`): from this instant HTTP requests get `503 server_shutting_down` with `Connection: close` (`processLifecycle.ts:86-91`), new socket connections are refused (`io.use`, `index.ts:526-532`), every socket event is acked `server_shutting_down` (`index.ts:640-646`), already-attached handlers stop running (`trackSocketHandlers`: "Server replacement must not manufacture disconnect forfeits", `processLifecycle.ts:101-110`), and `processTimeout`/`processInterval` tasks stop firing (`:55-69`, so the disconnect grace, idle forfeit and turn timers all pause).
   - `setLiveRoomPersistenceShuttingDown(true)`: new `game:action` commits persist synchronously (`registerGameplayActionHandlers.ts:202`) and retries are not scheduled (`roomLivePersistence.ts:1304`).
   - emits `server:shutdown` to every socket (`:57`); the client shows "Server is updating. Reconnecting you to your match..." and keeps its recovery policy enabled (`registerMultiplayerConnectionSocketHandlers.ts:244-257` [C]).
   - `server.close`, drain tracked work, `flushAllPendingLiveSessions`, close sockets, `closeAllConnections`, exit 0 or 1 (`:59-78`); the whole budget is `DEFAULT_SHUTDOWN_SIGNAL_FLUSH_TIMEOUT_MS = 25 s` ("headroom inside the platform's termination grace", `:12-14`).
3. `/ready` returns 503 with `shuttingDown: true` from the moment admission closes (`registerHealthRoutes.ts:246-258`). `/ready` is also 503 while the writer epoch is pending or failed, with the comment "a deploy keeps the old instance serving and replaces this one" (`:241-243` [C]); the intent in the repo is that the new instance becomes ready before the old one is stopped.
4. The new process boots, allocates its epoch, becomes ready, and rebuilds rooms lazily as clients re-attach (section 1.6), granting each absent seat a fresh 30 s + 120 s grace.
5. Client: socket.io reconnect is on, 40 attempts, delay 1-5 s (`socketReconnectPolicy.ts:10-13` [C]). Measured with a graceful restart (capacity doc, section 5 [M]): re-join p50 about 3 s, p95 4.8 s at 800 players; p95 24.5 s, max 50 s, 418 refused acks and 4 failed re-joins at 1600 (2 `server_shutting_down`, 2 "Room is full"). Stop took 3.5 s and boot 11.6 s at 1600, warm cache, empty queue; a cold Render deploy was not measured.

So today **every live game is interrupted** by every deploy; it is recovered, not preserved, and the cost is paid at the moment of the deploy as a reconnect burst.

## P2.2 Proposal

Three independent pieces, each behind its own flag, smallest first. None needs phase 1, but piece C is much cheaper with it.

**A. Stop sending new work to a draining instance, early.** Split "closing" into `draining` and `closed` in `processLifecycle.ts` (today one boolean decides all of the gates above). On SIGTERM enter `draining`: `/ready` goes 503 immediately (so the platform stops routing new connections; the old `shuttingDown` field already exists), `room:create`, `queue:join`, matchmaking and tournament-match starts answer a new `server_draining` code (so the client can say "try again in a moment" and the matchmaker does not seat anyone here), while **existing rooms keep playing**: socket handlers, timers (disconnect grace, idle forfeit, turn clocks) and persistence run as normal. New joins to an *existing* room code stay allowed so a reconnecting player can return to a game that is still running.

**B. Let games finish up to a deadline.** Stay in `draining` until the live-room count reaches 0 or `DRAIN_DEADLINE_MS` passes, then run today's shutdown (`closed`) unchanged. `DRAIN_DEADLINE_MS` is bounded by the platform's termination grace, which is unknown to this repo (P2.4). Rooms that finish take the normal terminal path (completion, ranked rows) in this process, so nothing about completion changes. Rooms still live at the deadline are interrupted exactly as today. Games in the capacity harness lasted 60-139 s at a 0.3-1.8 s think time (capacity doc, section 4 [M]); human games with real think time are longer [E, not measured], so the fraction that finishes inside a deadline of a few minutes is **unknown** and must be measured from production telemetry (room age at start versus deadline) before B is worth building.

**C. Hand off by snapshot (plus journal), with a jittered return.** At the deadline, instead of dropping sockets all at once: (1) compact every live room (snapshot, phase 1 section 7.3), (2) emit `server:shutdown` carrying `reconnectAfterMs`, a per-socket random value spread over a window sized from the live-room count, (3) close sockets in that order. The new instance already rebuilds rooms on re-attach (section 1.6), and its epoch is higher by boot order, so the old process cannot write over the new one (section 6). This changes the 1600-player behaviour that hurt, a synchronised burst with a 24.5 s p95 and 418 refused acks [M], into a spread-out return [E, not measured]. It needs one client change (honour `reconnectAfterMs`, today the client uses its own backoff, `socketReconnectPolicy.ts`), which is Tier B.

Out of scope: moving a live room between instances without a reconnect (rooms are in-memory objects bound to sockets; that is the capacity doc's phase 4).

## P2.3 Kill switches and rollback

`DRAIN_ENABLED` (flag, default off), `DRAIN_DEADLINE_MS` (int, clamped, default 0 = today's behaviour exactly), `SHUTDOWN_RECONNECT_SPREAD_MS` (int, default 0 = today's). All registered in `envSchema.ts`. With the defaults the code path is byte-for-byte today's `runGracefulShutdown`. Rollback is unsetting them; there is no persisted state in A or B. C reuses the phase 1 compaction and so inherits its rollback.

Tests: unit tests for the state machine (`draining` refuses creation and queueing but not play or joining an existing room; timers keep firing; `closed` behaves as today); the existing `gracefulShutdown` tests unchanged with the flag off; extend `multiplayerProcessRestartChaos` with a drain run (SIGTERM, assert games in flight finish and rooms past the deadline recover); the capacity harness SIGTERM restart (`runner.ts --restart sigterm`) re-run with C on, comparing the p95 re-join and the refused-ack count against capacity doc, section 5 [M].

## P2.4 Render's behaviour (not in the repo; unverified)

The repo contains no `render.yaml` and no statement of Render's deploy mechanics beyond: deploy is automatic on merge (`docs/multiplayer-status.md:42-43`), old and new processes overlap (`:51`), rollback is the dashboard (`:44-47`), and the code's comment that the old instance keeps serving until the new one is ready (`registerHealthRoutes.ts:241-243`). Everything below is **from general knowledge of Render and unverified here; check the Render docs and the dashboard before relying on any of it**:

- that a new instance is started and health-checked before the old one is sent SIGTERM (zero-downtime deploys), and which path is checked (`/ready` or `/healthz`);
- the length of the grace between SIGTERM and SIGKILL, and whether it is configurable on the owner's plan (the code assumes more than 25 s);
- whether traffic is switched at the load balancer at the moment the old instance is signalled, and whether existing websocket connections to the old instance are kept open during the grace;
- whether the free or current plan permits two instances to run at once during a deploy (the capacity doc already lists "the overlap between old and new instances" as NOT MEASURED, section 5).

Piece A is only useful if the platform stops routing to an instance whose `/ready` is 503; B is only useful if the grace is long enough for games to finish. Both are therefore blocked on the owner confirming these facts.

## P2.5 What is not known

- Render's overlap, health-check path, grace length, and websocket behaviour during the grace (P2.4).
- Cold-deploy boot time and the overlap window; the capacity doc's boot times are warm `tsx` caches (section 5 [M]).
- The distribution of live-game remaining time at deploy time, hence the share B saves.
- Whether the reconnect spread in C reduces the 1600-player tail as estimated; it is a hypothesis for the harness.
- The cost of `draining` on correctness: timers that today deliberately pause in `closing` (disconnect grace, idle forfeit, turn clocks) would keep running while a deploy is pending; a player who disconnects during a drain gets the normal grace, which may outlive the deadline. The state machine needs a test per timer.
- Sequencing with phase 1: C benefits from compaction (cheap handoff); A and B do not need it.
