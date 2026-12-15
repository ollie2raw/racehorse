# Atomic terminal-outcome claim and durable "match aborted" marker

Status: DRAFT proposal. NOT APPLIED to any database. The SQL below lives only in this document. It is deliberately not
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

Unchanged in intent from the fence doc; refined here so it can be rolled out safely.

```sql
-- DRAFT. NOT APPLIED.
create table if not exists public.room_terminal_outcomes (
  match_id     text primary key,
  kind         text not null check (kind in ('game_over','forfeit')),
  winner_seat  text,
  winner_user  uuid,
  writer_epoch bigint not null default 0,
  reason       text,
  created_at   timestamptz not null default now()
);
alter table public.room_terminal_outcomes enable row level security;  -- service role only, no policies
revoke all on public.room_terminal_outcomes from public, anon, authenticated;

create or replace function public.claim_room_terminal(
  p_match_id text, p_kind text, p_winner_seat text, p_winner_user uuid,
  p_writer_epoch bigint, p_reason text
) returns public.room_terminal_outcomes
language plpgsql security definer set search_path = public as $$
declare r public.room_terminal_outcomes;
begin
  insert into public.room_terminal_outcomes as t
    (match_id, kind, winner_seat, winner_user, writer_epoch, reason)
  values (p_match_id, p_kind, p_winner_seat, p_winner_user, p_writer_epoch, p_reason)
  on conflict (match_id) do nothing
  returning t.* into r;
  if r.match_id is null then
    select * into r from public.room_terminal_outcomes where match_id = p_match_id;
  end if;
  return r;  -- the winning row, ours or an earlier one
end $$;
revoke all on function public.claim_room_terminal(text, text, text, uuid, bigint, text)
  from public, anon, authenticated;
grant execute on function public.claim_room_terminal(text, text, text, uuid, bigint, text) to service_role;
```

Writer protocol: claim first; adopt the returned row if it differs from what this writer meant to write (a forfeit that
lost archives and rates nothing; a game over that lost to a forfeit completes the forfeit's rows). Ranked rows, rating
and archive are all derived from the single claimed row.

## Part B: durable abort marker

A match that was cancelled before it started ("never dealt") gets a permanent row. It is the durable counterpart of the
in-memory tombstone.

```sql
-- DRAFT. NOT APPLIED.
create table if not exists public.match_abort_markers (
  match_id   uuid primary key,
  room_code  text not null,
  reason     text not null check (reason in ('seat_timeout','decline','sync_failed','other')),
  aborted_at timestamptz not null default now()
);
create index if not exists match_abort_markers_aborted_at_idx on public.match_abort_markers (aborted_at);
alter table public.match_abort_markers enable row level security;  -- service role only, no policies
revoke all on public.match_abort_markers from public, anon, authenticated;

-- One transaction: mark, remove any saved room, close the matchmaking row. Idempotent.
create or replace function public.abort_match(
  p_match_id uuid, p_room_code text, p_reason text
) returns boolean            -- true when this call created the marker, false when it already existed
language plpgsql security definer set search_path = public as $$
declare created boolean;
begin
  insert into public.match_abort_markers (match_id, room_code, reason)
  values (p_match_id, p_room_code, p_reason)
  on conflict (match_id) do nothing;
  get diagnostics created = row_count;   -- 1 when inserted

  delete from public.room_live_sessions where match_id = p_match_id;
  update public.matchmaking_matches set status = 'abandoned'
   where id = p_match_id and status = 'in_progress';
  return created;
end $$;
revoke all on function public.abort_match(uuid, text, text) from public, anon, authenticated;
grant execute on function public.abort_match(uuid, text, text) to service_role;

-- Cross-process guard: a marked match can never be written back to room_live_sessions.
create or replace function public.room_live_sessions_refuse_aborted()
returns trigger language plpgsql as $$
begin
  if exists (select 1 from public.match_abort_markers m where m.match_id = new.match_id) then
    return null;             -- silently skip the write (0 rows affected)
  end if;
  return new;
end $$;
drop trigger if exists room_live_sessions_refuse_aborted on public.room_live_sessions;
create trigger room_live_sessions_refuse_aborted
  before insert or update on public.room_live_sessions
  for each row execute function public.room_live_sessions_refuse_aborted();
```

Application side: `abortOffer` calls `abort_match` through the service role instead of today's separate
`deleteLiveRoomSession` plus `abandonRow`. The in-memory tombstone stays as a fast cache. A write that affects 0 rows
because of the trigger is treated like a fence refusal: no retry (`cancelLiveSaveRetry`), no `degraded` marking.
`tryHydrateMatchmakingRoomShell` and the restart restore both consult the marker first.

Retention: markers are tiny. A daily job (or the recovery sweep) may delete rows older than 30 days. A deleted marker
only matters if a stale row for that match still exists, and the sweep removes such rows first.

## Rollout with old and new processes running together

Principle: schema first, behaviour behind flags, each step safe on its own.

1. **Apply the migration** (both tables, both functions, the trigger). Old code never references them, so it is
   unaffected. The trigger is the only thing old code can touch, and it only fires for matches that have a marker;
   no marker exists yet, so it is a no-op.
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
- A new process aborting writes the marker. An old process's late save then hits the trigger and is skipped. The trigger
  protects against old code too, which is the main benefit of doing it in the database.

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

1. **Skip and clean aborted rows.** Any scanned row whose `match_id` has a marker is deleted and never materialized.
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
- Postgres integration (pattern: `terminalCompletionRecovery.postgres.integration.test.ts`): concurrent
  `claim_room_terminal` calls return the same row; concurrent `abort_match` plus a live-session upsert never leaves a row.
- Mixed fleet: an "old" process model that ignores both tables, run against enforcing processes.

## Decisions needed from the owner

1. Approve the migration through the contract/migration PR process, applied to dev first.
2. Whether the trigger should skip silently (as drafted) or raise. Raising is louder but makes old processes log errors.
3. Marker retention (30 days proposed).
