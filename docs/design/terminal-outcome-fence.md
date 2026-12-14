# Terminal outcome fence (cross-process)

Status: application-side guards SHIPPED in this change; the atomic fix below is a PROPOSAL that needs a migration
and owner approval. Nothing in the SQL section has been applied or written to any migrations directory.

## Why

Production is one Render instance, but a deploy overlaps old and new processes on the same Supabase database
(docs/ops/senior-audit-rating-rush-cutover.md:149) and there is no room lease (roomForfeit.ts header). In-process
arbitration is solid (terminalOutcomeClaim.ts: synchronous per-matchId claim, in memory only). Across processes the
database must arbitrate, and it only partly does.

## Terminal writers and their cross-process guards

| Writer | Writes | Cross-process guard today | Gap |
| --- | --- | --- | --- |
| Rated game over (gameOverPersistence) | ranked_games x2, rating commit, archive, live row game_over | ranked_games unique (player_id, source_match_id) ignore-duplicates (insertRankedGameIdempotent); rating only when BOTH inserts new; commit RPC locks + `ranked_already_processed` | split rows (see residual) |
| Rated forfeit (roomForfeit + completeRatedForfeit) | live row abandoned (intent), ranked_games x2, rating, archive | same ranked guard; intent write fenced by writer epoch trigger; NEW: ownership reads (below) | stale forfeit can still win one ranked insert |
| Unrated matchmaking forfeit | matchmaking_matches end | PostgREST CAS `id=eq.X&status=eq.in_progress` | none |
| Tournament completion | RPC | FOR UPDATE, idempotent conflict reporting | none |
| Archive (roomMatchLogPersistence) | room_match_logs | WAS: unconditional merge-duplicates upsert (last writer wins, could flip completed -> abandoned). NOW: completed beats abandoned, never the reverse (below) | none for kind flips |
| Recovery sweep (terminalCompletionRecovery) | replays a durable terminal row | ignore-duplicates archive, idempotent ranked | replays whatever row is stored |
| room_live_sessions trigger | rejects lower epoch/sequence, terminal -> non-terminal | database | allows game_over <-> abandoned and a different winner |

## What this change adds (application side, no migration)

A. Archive monotonic (completed beats abandoned) (`roomMatchLogPersistence.ts`). Step 1: `POST ...?on_conflict=match_id` with
`resolution=ignore-duplicates,return=representation` (an empty array means a row already existed). Step 2, only on a
conflict, a PATCH filtered on the stored status replaces the row: a `completed` writer uses
`status=in.(abandoned,completed)`, an `abandoned` writer `status=eq.abandoned`. So abandoned -> completed is allowed
(room cleanup archives abandoned, a reconnect finishes the game), completed -> abandoned matches zero rows and is
refused; the refused abandoned writer does not write `abandoned` over the live row (the completed writer finalizes the
shared row itself). Each statement is atomic; there is no read-modify-write. A same-kind re-archive (enrichment, cleanup
after game over) still replaces the row exactly as before.

B. Stale-instance guard on forfeit (`forfeitOwnershipGuard.ts`, called from `roomForfeit.ts`). For rated
`disconnect_timeout`/`missed_turns` forfeits (not `manual`, which is the player's own action), the stored
room_live_sessions row is read twice: after the abandon latch and before the intent write (`pre_intent`), and after
the intent write and profile reads, immediately before the first ranked insert (`pre_ranked`, via
`completeRatedForfeit({ beforeRankedInsert })`). Superseded means: a different match_id, a stored writer epoch above
this process's, a stored `game_over`, or (pre-intent only) any terminal row. Superseded: abort exactly like the
existing fenced abort (unlatch, release the claim, `private_forfeit_fenced_abort` funnel, no event, no archive).
A missing row or missing table is treated as "nothing contradicts us" (a finished match is covered by the ranked
idempotency key). An unreadable row fails closed:
- pre-intent: nothing written yet, so unlatch and THROW. disconnectGrace already retries a thrown final forfeit with
  bounded backoff (10s, 30s, then 60s, 11 attempts, ~10 min) and then re-arms on the next attach. No wrong rated
  result is possible; at worst the forfeit is late.
- pre-ranked: the durable intent row exists, so the existing owed-completion path applies: no ranked write now,
  `matchLogged` stays false, the abandoned row is retained, and the recovery sweep (boot + every 15 min) replays it
  from the stored row.

## Known limits (accepted)

- pre_ranked read unprovable => completion owed, replayed by terminalCompletionRecovery (boot + every 15 min, rows older than 30 s).
- A legitimate re-forfeit after this process's own intent write (stored `abandoned`, same epoch) is not blocked by pre_ranked, but a second forfeit attempt in a unlatched room aborts at pre_intent (stored row terminal) and relies on the same replay sweep.

## Residual race after A and B (exact)

1. Between the `pre_ranked` read and the two ranked inserts (one DB round trip plus the parallel inserts), the other
   process can finish its game over. If P1 (stale forfeit) wins seat A's insert and P2 (normal game over) wins seat
   B's, the two rows disagree and neither side sees both `isNew`, so no rating is applied. Pinned by the test
   `RESIDUAL` in `terminalOutcomeFence.test.ts` (rating 0, rows A:loss/B:loss).
2. The two archive statements are each atomic, but they race the other process's statements: a stale forfeit's
   `abandoned` can commit before the real `completed`, but `completed` then replaces it; `completed` is never downgraded.
3. The guard reads are not part of the write transaction: pure narrowing, not exclusion.
4. Ranked catch-up: it applies rating to unrated ranked_games rows; it does not detect a row pair that disagrees
   about the winner. Not changed here (needs the claim table to prevent, or a reconciler to repair).

## Proposed atomic fix (DRAFT, NOT APPLIED, needs owner approval + the contract/migration PR process)

Every terminal writer claims the match in ONE statement before any ranked/archive write, then follows the winner.

```sql
-- DRAFT. NOT APPLIED. Do not place under server/sql or any migrations directory without approval.
create table public.room_terminal_outcomes (
  match_id     text primary key,
  kind         text not null check (kind in ('game_over','forfeit')),
  winner_seat  text,
  winner_user  uuid,
  writer_epoch bigint not null default 0,
  reason       text,
  created_at   timestamptz not null default now()
);
alter table public.room_terminal_outcomes enable row level security; -- service role only, no policies

create or replace function public.claim_room_terminal(
  p_match_id text, p_kind text, p_winner_seat text, p_winner_user uuid, p_writer_epoch bigint, p_reason text
) returns public.room_terminal_outcomes
language plpgsql security definer set search_path = public as $$
declare r public.room_terminal_outcomes;
begin
  insert into public.room_terminal_outcomes as t (match_id, kind, winner_seat, winner_user, writer_epoch, reason)
  values (p_match_id, p_kind, p_winner_seat, p_winner_user, p_writer_epoch, p_reason)
  on conflict (match_id) do nothing
  returning t.* into r;
  if r.match_id is null then
    select * into r from public.room_terminal_outcomes where match_id = p_match_id;
  end if;
  return r;  -- the winning row, whether ours or an earlier one
end $$;
revoke all on function public.claim_room_terminal from public, anon, authenticated;
```

Writer protocol: call `claim_room_terminal` first; if the returned `kind`/`winner_user` is not what this writer was
about to write, adopt it (a forfeit that lost archives nothing and rates nothing; a game over that lost to a forfeit
completes the forfeit's rows). Ranked rows, rating and archive are then all derived from the single claimed row, so
the split-row race is impossible.

## Rollout

1. Migration (claim table + RPC) through the contract/migration PR; no backfill (only new matches claim).
2. Flag `ROOM_TERMINAL_CLAIM` = `off` | `observe` | `enforce`. `observe`: call the RPC, log
   `claim_won`/`claim_lost` and any disagreement with the in-process outcome, but keep today's behaviour. Run one
   deploy overlap in `observe`, expect zero `claim_lost` where the local writer then still wrote.
3. `enforce`: writers follow the claim. Keep guards A and B (cheap, cover the flag-off window).

## Failure modes

- Claim RPC unavailable or errors: forfeit paths FAIL CLOSED (throw into the existing bounded retry, then recovery
  sweep). Normal game over must not be blocked by a flaky claim call: it falls back to today's behaviour (ranked
  idempotency still gives at-most-once rating) and logs `claim_unavailable`, because dropping a legitimately won
  game is worse than the narrow split-row window.
- Claim exists but its writer died before writing: the sweep replays from the claim row (winner is already decided).
- Old process without the code (mid-deploy): not bound by the claim, which is why `observe` first and why A/B stay.

## Test plan

- Fake store with a real unique-claim semantic, two process rooms, manual gates before every call (model:
  `terminalOutcomeFence.test.ts`): every interleaving of claim/insert/archive yields one winner and one rating.
- Flip `RESIDUAL` test to assert agreement + exactly one rating under `enforce`.
- Claim RPC unavailable: forfeit retries then recovers; game over proceeds and logs.
- Postgres integration (existing harness pattern in `terminalCompletionRecovery.postgres.integration.test.ts`):
  concurrent `claim_room_terminal` calls return the same row to both callers.
