-- DRAFT. NOT APPLIED. Owner applies (SQL editor) per the runbook in docs/design/matches-trust-tier-2026-12-23.md section 8, AFTER
-- 2026-12-23_matches_close_client_insert.sql. Slice 2 of that design.
--
-- Adds a trust tier to public.matches. The server sets it when it writes a row; clients never supply it. Existing rows default to
-- self_reported; rows carrying the server-set field are promoted. ONE RULE, used by this backfill, by the unique index
-- (2026-09-01_gameover_sideeffect_idempotency.sql) and by the server read filter: a row is server_authoritative when
-- (metadata->>'roomMatchId') is not null. (Do not use `metadata ? 'roomMatchId'`: it is also true for a JSON null.)
--
-- PRE-CHECK (read only, owner runs first). marked_one_sided and marked_no_room must be zero, and marked_rooms_with_several_rows must be
-- zero or reviewed by hand (a room code can be reused by a later game); if not, stop and tell the engineering lead (the backfill would
-- promote rows the game-over path did not write):
--   select
--     count(*) filter (where (metadata->>'roomMatchId') is not null and (winner_user_id is null or loser_user_id is null)) as marked_one_sided,
--     count(*) filter (where (metadata->>'roomMatchId') is not null and room_code is null)                                  as marked_no_room,
--     (select count(*) from (select room_code from public.matches where (metadata->>'roomMatchId') is not null
--                             group by room_code having count(*) > 1) d)                                                    as marked_rooms_with_several_rows
--   from public.matches;
-- Also, for rows with both ids, a game should have one marked row per roomMatchId; list marked twins whose scores differ:
--   select a.id, b.id from public.matches a join public.matches b
--     on a.room_code = b.room_code and a.id < b.id
--    and a.winner_user_id = b.winner_user_id and a.loser_user_id = b.loser_user_id
--    and (a.winner_score, a.loser_score) is distinct from (b.winner_score, b.loser_score)
--   where (a.metadata->>'roomMatchId') is not null or (b.metadata->>'roomMatchId') is not null;
-- (marked_rooms_with_several_rows can be non-zero when a room code was reused for a later game; review those rows by hand.)

begin;
set local lock_timeout = '3s';

alter table public.matches
  add column if not exists trust_tier text not null default 'self_reported';

-- Added NOT VALID, validated separately, so the table is not scanned under the ALTER's lock.
alter table public.matches
  drop constraint if exists matches_trust_tier_check;
alter table public.matches
  add constraint matches_trust_tier_check
  check (trust_tier in ('server_authoritative', 'server_verified_replay', 'self_reported')) not valid;

commit;

alter table public.matches validate constraint matches_trust_tier_check;

-- Backfill. The table is small today; if the row count is large (tens of thousands or more), run this in batches instead, for example
-- repeating the statement with `and id in (select id from public.matches where trust_tier = 'self_reported' and
-- (metadata->>'roomMatchId') is not null limit 5000)` until it updates zero rows.
update public.matches
   set trust_tier = 'server_authoritative'
 where (metadata->>'roomMatchId') is not null
   and trust_tier = 'self_reported';
