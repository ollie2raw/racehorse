# Atomic terminal-outcome claim and durable "match aborted" marker

Status: DRAFT proposal. NOT APPLIED to any dev or production database. The SQL below lives only in this document and
was run only on a throwaway local PostgreSQL 16 (results in the last section). It is deliberately not
under `supabase/migrations` or `server/sql`. Applying it needs owner approval and the contract/migration PR process.

This extends `docs/design/terminal-outcome-fence.md` (which designed the claim, merged in #566) with two things that
doc left open: the durable abort marker (closes the restart-resurrection gap left by #568/#569) and the exact rollout,
rollback, missing-migration and recovery-sweep behaviour for both.

## Problems this closes

1. **Split terminal outcome across processes.** Two processes (a stale instance in a deploy overlap and the live one) can
   both finish the same match. Each insert is atomic, but the two ranked rows can disagree and no rating applies. The
   in-process claim (`terminalOutcomeClaim.ts`) cannot see another process.
2. **Aborted match resurrected after a restart.** The aborted-room tombstone (`abortedMatches.ts`) is in memory. If the
   best-effort delete of the `room_live_sessions` row failed and the process restarts, the room can be rebuilt from the
   surviving row.
3. **Late writes after an abort across processes.** A debounced or in-flight live-session write from another
   instance can put an aborted room back.

## Part A: terminal claim

Unchanged in intent from the fence doc. Keyed on the ROOM's match id (`room_live_sessions.match_id`, `uuid`), with every
id column a `uuid`.

```sql
-- DRAFT. NOT APPLIED to dev or prod. Tested on scratch PostgreSQL 16 only.
create table if not exists public.room_terminal_outcomes (
  match_id     uuid primary key,             -- room_live_sessions.match_id (the ROOM's match id)
  kind         text not null check (kind in ('game_over','forfeit')),
  winner_seat  text,
  winner_user  uuid,
  writer_epoch bigint not null default 0,
  reason       text,
  created_at   timestamptz not null default now()
);
alter table public.room_terminal_outcomes enable row level security;
revoke all on public.room_terminal_outcomes from public, anon, authenticated;

create or replace function public.claim_room_terminal(
  p_match_id uuid, p_kind text, p_winner_seat text, p_winner_user uuid,
  p_writer_epoch bigint, p_reason text
) returns public.room_terminal_outcomes
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.room_terminal_outcomes;
begin
  insert into public.room_terminal_outcomes as t (match_id, kind, winner_seat, winner_user, writer_epoch, reason)
  values (p_match_id, p_kind, p_winner_seat, p_winner_user, p_writer_epoch, p_reason)
  on conflict (match_id) do nothing
  returning t.* into r;
  if r.match_id is null then
    select * into r from public.room_terminal_outcomes where match_id = p_match_id;
  end if;
  return r;
end $$;
revoke execute on function public.claim_room_terminal(uuid, text, text, uuid, bigint, text) from public, anon, authenticated;
grant execute on function public.claim_room_terminal(uuid, text, text, uuid, bigint, text) to service_role;
```

Writer protocol: claim first; adopt the returned row if it differs from what this writer meant to write (a forfeit that
lost archives and rates nothing; a game over that lost to a forfeit completes the forfeit's rows). Ranked rows, rating
and archive are all derived from the single claimed row.

## Part B: durable abort marker

A match that was cancelled before it started ("never dealt") gets a permanent row, the durable counterpart of the
in-memory tombstone.

**Which id.** `room_live_sessions.match_id` is the ROOM's own match id (unique, regenerated for a rematch).
`room_live_sessions.matchmaking_match_id` is the id of the `matchmaking_matches` row (`matchmaking_matches.id`), and it is
what `abandonRow`, `recordMatchEnd` and `room.matchmakingMatchId` already use. The marker, `abort_match`, the trigger and the
restart hydration check are all keyed on **`matchmaking_match_id`**. Rows with a null `matchmaking_match_id` (private and
tournament rooms) never touch any of this.

```sql
-- DRAFT. NOT APPLIED to dev or prod. Tested on scratch PostgreSQL 16 only.
create table if not exists public.match_abort_markers (
  matchmaking_match_id uuid primary key,     -- matchmaking_matches.id = room_live_sessions.matchmaking_match_id
  room_code  text not null,
  reason     text not null check (reason in ('seat_timeout','decline','sync_failed','other')),
  aborted_at timestamptz not null default now()
);
create index if not exists match_abort_markers_aborted_at_idx on public.match_abort_markers (aborted_at);
alter table public.match_abort_markers enable row level security;
revoke all on public.match_abort_markers from public, anon, authenticated;

create or replace function public.abort_match(
  p_matchmaking_match_id uuid, p_room_code text, p_reason text
) returns text
-- 'aborted'              this call created the marker (and removed the never-dealt row, if any)
-- 'already_aborted'      the marker already existed; nothing further changed
-- 'refused_dealt'        a live row exists that is playing, in hand_over, or is a lobby that holds game state
-- 'refused_terminal'     a live row exists that is game_over or abandoned (including one still owing its completion)
-- 'refused_match_ended'  the matchmaking row already finished (completed / forfeit)
-- A refusal changes NOTHING: no marker, no delete, no status update.
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  n integer;
  v_row public.room_live_sessions;
  v_mm text;
begin
  -- Same lock the trigger takes, so an upsert of this match either commits before us (and we judge the row it wrote)
  -- or waits for us and then finds the marker.
  perform pg_advisory_xact_lock(hashtextextended('match_abort:' || p_matchmaking_match_id::text, 0));

  select * into v_row from public.room_live_sessions where matchmaking_match_id = p_matchmaking_match_id for update;
  if found then
    if v_row.status in ('game_over', 'abandoned') then return 'refused_terminal'; end if;
    if v_row.status <> 'lobby' or v_row.game_state is not null then return 'refused_dealt'; end if;
  end if;

  select status into v_mm from public.matchmaking_matches where id = p_matchmaking_match_id;
  if v_mm in ('completed', 'forfeit') then return 'refused_match_ended'; end if;

  insert into public.match_abort_markers (matchmaking_match_id, room_code, reason)
  values (p_matchmaking_match_id, p_room_code, p_reason)
  on conflict (matchmaking_match_id) do nothing;
  get diagnostics n = row_count;        -- immediately after the insert: 1 = created, 0 = already existed

  delete from public.room_live_sessions where matchmaking_match_id = p_matchmaking_match_id;
  update public.matchmaking_matches set status = 'abandoned'
   where id = p_matchmaking_match_id and status = 'in_progress';
  return case when n = 1 then 'aborted' else 'already_aborted' end;
end $$;
revoke execute on function public.abort_match(uuid, text, text) from public, anon, authenticated;
grant execute on function public.abort_match(uuid, text, text) to service_role;

create or replace function public.guard_room_live_session_aborted()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.matchmaking_match_id is null then return new; end if;      -- private / tournament rooms: untouched
  perform pg_advisory_xact_lock(hashtextextended('match_abort:' || new.matchmaking_match_id::text, 0));
  if exists (select 1 from public.match_abort_markers m where m.matchmaking_match_id = new.matchmaking_match_id) then
    raise exception 'room_live_session_match_aborted: room % matchmaking match % was aborted',
      new.room_code, new.matchmaking_match_id using errcode = 'P0001';
  end if;
  return new;
end $$;
revoke execute on function public.guard_room_live_session_aborted() from public, anon, authenticated;

drop trigger if exists room_live_sessions_abort_marker_guard on public.room_live_sessions;
create trigger room_live_sessions_abort_marker_guard before insert or update on public.room_live_sessions
  for each row execute function public.guard_room_live_session_aborted();
```

**`abort_match` only ever aborts a match that never dealt.** It looks at the live row first and refuses, changing nothing
(no marker, no delete, no matchmaking update), unless the row is a lobby with no game state. It returns a distinct result:

| Result | Meaning | Changes anything? |
|---|---|---|
| `aborted` | this call created the marker (and removed the never-dealt row, if there was one) | yes |
| `already_aborted` | the marker already existed | no |
| `refused_dealt` | a row exists that is `playing`, `hand_over`, or a `lobby` that already holds game state | no |
| `refused_terminal` | a row exists that is `game_over` or `abandoned`, including one still owing its completion | no |
| `refused_match_ended` | the matchmaking row is already `completed` or `forfeit` | no |

The server treats any `refused_*` as an invariant alarm (error log, telemetry) and keeps the room: it must not delete it,
tombstone it, or tell players it was cancelled. A match with **no** live row at all is aborted (nothing to protect, and a
marker stops a late first save); the database cannot tell whether a game is being played in memory but never saved, so the
caller must only invoke `abort_match` from the offer-abort path, where nothing was dealt. The recovery sweep must call
`abort_match` too, never a raw delete, so it gets the same refusals.

**Why the advisory lock.** Both `abort_match` and the trigger take the same transaction-scoped advisory lock keyed on the
matchmaking id. Without it, an upsert that has already passed its marker check but not yet committed could land after
`abort_match` deleted, and resurrect the room. With it, the two serialise (tested below, both orders).

**Why the trigger raises.** A trigger that returns NULL would skip the room row but let `persist_room_live_session` go on to
write its `room_live_session_entries` rows and return success. Raising aborts the whole statement, entries included, and
is visible to the server.

### Server mapping of the new error
`room_live_session_match_aborted` is added to the existing `FENCED_LIVE_SESSION_WRITE` pattern in
`roomLivePersistence.ts`. A fenced write already maps to `{ ok: false, status: 'failed' }`, which means:
- **no retry:** `liveSaveRetry` cancels on a fence refusal (`cancelLiveSaveRetry`);
- **no degraded marking:** `failed` is the fence status, not the `degraded` (retryable) status;
- **never reported as saved:** the result is `ok: false`, so `rememberWrittenSession` and `noteLiveSaveSuccess` do not run.
If the room still exists in memory when this happens, the in-process abort path should already have deleted it; the
error is logged at error level (`room_live_sessions write refused by the database fence`) and is an invariant alarm.

### Existing triggers and RPCs on `room_live_sessions`
Read from the migrations and confirmed on the scratch database after applying them in order
(`2026-09-01` room tables, `2026-10-05` entries, `2026-10-16` monotonic fence, `2026-10-16` generation fence):

| Object | When | What it does on refusal |
|---|---|---|
| `room_live_sessions_generation_guard` | BEFORE INSERT OR UPDATE | raises `room_live_session_stale_generation` / `room_live_session_retired_match` (P0001). Skips same-match updates. Records a generation row per match. |
| `room_live_sessions_monotonic_fence` | BEFORE UPDATE | raises `room_live_session_stale_writer` / `_stale_write` / `_terminal_regression` / `_owes_completion` (P0001); otherwise rewrites `room_shell` to keep completion flags. |
| `room_live_sessions_retire_generation` | AFTER DELETE | marks the match retired and records the deleted snapshot's writer epoch. |
| `persist_room_live_session(jsonb, jsonb, boolean)` | RPC | sets `racehorse.room_restore`, upserts the row, then upserts `room_live_session_entries`. It has **no explicit 0-row check**: every refusal is a raised exception that aborts the whole call, entries included. A 0-row result is impossible because the upsert always inserts or updates. |
| `next_room_writer_epoch()` and the two `room_live_session_*` helper functions | RPC / helpers | no refusal behaviour. |

The server writes through two paths: the RPC, and a direct PostgREST `POST /rest/v1/room_live_sessions?on_conflict=room_code`.
Both fire the same triggers, and both surface a raised exception as an HTTP error whose message carries the error name,
which is what `FENCED_LIVE_SESSION_WRITE` matches.

### New trigger and its order
PostgreSQL fires triggers of the same timing in **alphabetical order by name**. The new trigger is named
`room_live_sessions_abort_marker_guard`, so on INSERT and UPDATE the order is:

1. `room_live_sessions_abort_marker_guard` (new): cheapest check, and it refuses before any generation row is created
2. `room_live_sessions_generation_guard`
3. `room_live_sessions_monotonic_fence` (UPDATE only)

An abort refusal therefore never leaves a generation record behind. (The whole statement rolls back anyway.) On DELETE the
only trigger is `room_live_sessions_retire_generation`, so `abort_match` deleting a row retires its generation exactly like
today's archive delete. Renaming the new trigger would change this order, so the name is part of the design.

### What the existing fence already covers, and what the marker adds
The generation fence already retires a match when its row is deleted and then refuses to recreate it from a different
writer (a different process has a different writer epoch). So today, after a **successful** delete, a late write from
another instance is already refused. The marker closes what is left:
- the delete **failed** (database blip) and the process then restarts: the row survives, nothing is retired, and a restore
  can rebuild the room;
- a same-epoch in-flight write racing the delete (handled in-process by #569, and made cross-process-safe here by the lock);
- the matchmaking row staying `in_progress` if every abandon retry is exhausted (`abort_match` closes it in the same
  transaction).

Retention: markers are tiny. A daily job (or the recovery sweep) may delete rows older than 30 days. A deleted marker
only matters if a stale row for that match still exists, and the sweep removes such rows first.

## Rollout with old and new processes running together

Principle: schema first, behaviour behind flags, each step safe on its own.

1. **Apply the migration** (both tables, both functions, the trigger). Old code never references them, so it is
   unaffected. The trigger is the only thing old code can touch. It runs on every write of a matchmaking room (rows with a
   null `matchmaking_match_id` return at once) and does one primary-key lookup that finds nothing until a marker exists.
   Ship the whole migration in ONE transaction so the trigger can never exist without its table.
2. **Deploy code with both flags off** (`ROOM_TERMINAL_CLAIM=off`, `MATCH_ABORT_MARKER=off`). Old and new processes
   behave identically.
3. **`observe`.** The new code calls `claim_room_terminal` / `abort_match` but keeps today's behaviour, and logs
   `claim_won`, `claim_lost`, `claim_disagreement`, `marker_created`. During the next deploy overlap, expect zero
   `claim_lost` where the local writer then still wrote.
4. **`enforce`.** Writers follow the claim; aborts go through `abort_match`.

Mixed fleet details:
- An old process does not claim. If it finishes a match that a new process already claimed, the guards from #566 still
  narrow the window, and the `observe` log shows the disagreement. This is why `observe` runs a full overlap first
  and why the in-process guards stay.
- An old process aborting through the old path (delete row, abandon) creates no marker. The new process cannot know. The
  old path is only reachable until the overlap ends, and the existing in-memory tombstone still covers that process.
- A new process aborting writes the marker. An old process's late save then hits the trigger and is **refused with
  `room_live_session_match_aborted`**. The trigger protects against old code too, which is the main benefit of doing it in
  the database. Old code does not know the error name, so it files it as a retryable `degraded` failure: before #569 that
  is one logged warning, and with #569 a bounded retry (at most 20 attempts, 30 s apart at most) that stops when the room is
  removed. Neither writes anything. Deploy the new error mapping BEFORE `enforce` so new processes treat it as a fence
  refusal at once.

## Rollback

- **Code:** set the flags to `off`, or roll back the deploy (Render dashboard). Behaviour returns to today's.
- **Schema:** forward-only by the repo's rule, and nothing needs undoing. If a drop is ever required, in this order:
  drop the trigger first (so saves are never blocked), then the functions, then the tables. Dropping the trigger is the
  one step that restores old save behaviour immediately.
- **Data:** markers and claims are append-only facts about finished matches. Leaving them is harmless.

## Behaviour if the migration is missing

The application must never depend on the migration being present.

- Flags default to `off`, so a missing migration changes nothing.
- With a flag on and the object absent, PostgREST answers PGRST202 (function not found), PGRST205 or SQLSTATE 42P01 (table
  not found). The client maps these to `unavailable_schema`, logs once per minute, and caches "unavailable" for 60 s so it
  does not hammer the database (same shape as `puzzleRush/schemaMismatch.ts`).
- Claim, `enforce` mode: **forfeit fails closed** (throws into the existing bounded retry, then recovery). **Game over
  never blocks:** it falls back to today's behaviour and logs `claim_unavailable`, because losing a legitimately won
  game is worse than the narrow split-row window.
- Abort, `enforce` mode: falls back to today's path (in-memory tombstone, best-effort row delete, `abandonRow` retry) and
  logs `marker_unavailable`. This is exactly what production does now.
- `/ready` should report both objects under `checks` so a missing migration is visible before a flag is flipped.

## How the recovery sweep uses it

`terminalCompletionRecovery.ts` scans `room_live_sessions` oldest first at boot and replays unlogged terminal
completions. With this change:

1. **Skip and clean aborted rows.** Any scanned row whose `matchmaking_match_id` has a marker is cleaned up by calling `abort_match` (never a raw delete, so a dealt or terminal row is refused and kept, and the refusal is alarmed), and is never materialized.
   This closes the restart-resurrection gap even when the abort-time delete failed.
2. **Replay from the claim.** For a scanned terminal row with a claim, the winner and kind come from
   `room_terminal_outcomes`, not from whichever process happened to write last. A claim whose writer died before
   archiving is completed from the claim row.
3. **Heal split rows.** For `ranked_games` pairs that disagree about the winner, the sweep rewrites both to the
   claimed outcome and applies rating once (ranked idempotency already guarantees at most once).
4. **Close stray matchmaking rows.** `matchmaking_matches` still `in_progress` with a marker are set `abandoned`.
5. **Hydration.** Restart restore and `tryHydrateMatchmakingRoomShell` refuse to rebuild a marked match.

Every step is a no-op when the objects are absent (see above).

## Test plan

- Fake store with real unique-claim semantics and manual gates before every call (model: `terminalOutcomeFence.test.ts`):
  every interleaving of claim, insert and archive across two process rooms yields one winner and one rating. Flip the
  `RESIDUAL` test to assert agreement under `enforce`.
- Abort: marker plus a late write from a second process leaves no row; a failed delete followed by a restart does not
  rebuild the room (the case #569 documents as uncovered).
- Missing objects: each flag state with the schema absent behaves as today and logs once.
- Postgres integration (pattern: `roomGenerationFence.postgres.integration.test.ts`, which already runs the real migrations
  against an owned local instance): the scenarios in the next section become permanent tests in that style, plus a check that
  the new trigger fires first and that the existing fence errors still win for an unmarked match.
- Mixed fleet: an "old" process model that ignores both tables, run against enforcing processes.

## Decisions needed from the owner

1. Approve the migration through the contract/migration PR process, applied to dev first.
2. Marker retention (30 days proposed).
(Settled in this revision: the trigger raises a distinctive error rather than skipping silently.)

## Results of running the SQL (scratch PostgreSQL 16, local only)

Environment: a temporary PostgreSQL 16.15 cluster in a scratch directory, loopback only, port 55471, deleted afterwards.
No dev or production database, Supabase project, or credential was used. The real migrations were applied in order
(`2026-09-01` room tables, `2026-10-05` entries, `2026-10-16` monotonic fence, `2026-10-16` generation fence,
`2026-05-13` matchmaking), with stub `anon`/`authenticated`/`service_role` roles and `auth.users`/`auth.uid()` stand-ins.
The SQL in this document was then applied unchanged.

| # | Test | Result |
|---|---|---|
| 1 | Apply the SQL after the real migrations | no errors. Triggers on `room_live_sessions`: `abort_marker_guard`, `generation_guard`, `monotonic_fence`, `retire_generation` |
| 2 | 20 concurrent `claim_room_terminal` calls for one match, alternating `game_over`/`forfeit` with different winners | all 20 returned the **same** row (`forfeit`, one winner); 1 row in the table |
| 3 | `abort_match` on a never-dealt row (lobby, no game state) that has an entries row | `aborted`: marker created, row and entries removed, `matchmaking_matches.status` = `abandoned`. A second call returned `already_aborted` |
| 4 | Late `persist_room_live_session` (with an entries write) for the aborted match | refused: `room_live_session_match_aborted: room ABC001 matchmaking match ... was aborted`. Zero rows, zero entries |
| 5 | Late plain upsert (the PostgREST path) for the aborted match | refused with the same error. Zero rows |
| 6 | `abort_match` holds its transaction open for 3 s while an upsert for the same match arrives | the upsert **waited** about 2 s, then failed with `room_live_session_match_aborted`. Zero rows left |
| 7 | A never-dealt upsert holds its transaction open for 3 s while `abort_match` arrives | `abort_match` **waited** about 2 s, then removed the just-committed row. Zero rows left, marker present, matchmaking row `abandoned` |
| 8 | Private room (null `matchmaking_match_id`) | written normally (1 row) |
| 9 | Unaborted matchmaking room: insert at sequence 5, update at 6, stale write at 2 | insert and update succeed; the stale write is still refused by the existing fence (`room_live_session_stale_write`). One row at sequence 6 |

Refusal tests for the guarded `abort_match` (fresh scratch cluster, unique room per case; every refused case left the
row, its entries, the matchmaking status and the marker table exactly as they were):

| # | Existing state | Result | Row survives | Marker | Matchmaking status |
|---|---|---|---|---|---|
| R1 | lobby, no game state | `aborted` | removed | yes | `abandoned` |
| R2 | live game (`playing`, has game state) | `refused_dealt` | yes | no | `in_progress` |
| R3 | `hand_over` | `refused_dealt` | yes | no | `in_progress` |
| R4 | `lobby` that already holds game state | `refused_dealt` | yes | no | `in_progress` |
| R5 | `game_over` **owing completion** (`completionPending` true, not logged) | `refused_terminal` | yes | no | `in_progress` |
| R6 | `game_over`, completion logged | `refused_terminal` | yes | no | `completed` |
| R7 | live-session status `abandoned` | `refused_terminal` | yes | no | `in_progress` |
| R8 | no row, matchmaking already `completed` | `refused_match_ended` | n/a | no | `completed` |
| R9 | no row, matchmaking `in_progress` | `aborted` | n/a | yes | `abandoned` |
| R10 | after R2's refusal, the live game writes sequence 2 | write succeeds, row at sequence 2 | yes | no | unchanged |
| R11 | `abort_match` arrives while a dealt `playing` write is mid-transaction | waited, then `refused_dealt`; the committed game survives | yes | no | `in_progress` |
| R12 | `abort_match` holds its transaction; a late lobby upsert arrives | the upsert waited about 2 s, then failed with `room_live_session_match_aborted`; zero rows, zero entries | no | yes | `abandoned` |

SQL errors found and fixed while testing:
- The first run of these refusal tests reused one room code across cases and produced misleading errors. That was a
  test-harness slip, not a defect in the SQL; the numbers above are from a clean rerun with a unique room per case.
- The first draft did `get diagnostics created = row_count` into a **boolean**. `ROW_COUNT` is an integer, so it is now read
  into an `integer` and compared (`n = 1`). Test 3 confirms both return values.
- The first draft keyed the marker on `room_live_sessions.match_id`, which is the room's own id, not the matchmaking id.
  Fixed above.
- The first draft's trigger skipped the write silently, which would still have let the RPC write its entries. It now raises.
- `claim_room_terminal` used `text` ids; all ids are now `uuid`, and the SECURITY DEFINER functions set
  `search_path = public, pg_temp` like the existing fence functions.

Not tested here: the application-side changes (error mapping, `observe`/`enforce` flags, sweep changes), the full existing
`roomGenerationFence.postgres.integration.test.ts` suite against the new trigger, and behaviour on real Supabase/PostgREST.
Those belong to the migration PR.
