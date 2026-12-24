-- DRAFT. NOT APPLIED. Owner applies (SQL editor), after reading the pre-checks. Slice 2 of docs/design/matches-trust-tier-2026-12-23.md.
--
-- Adds a trust tier to public.matches. The server sets it when it writes a row; clients never supply it (every client write goes
-- through the server with the service role). Existing rows default to self_reported, then rows that carry the server-only
-- idempotency marker are promoted.
--
-- Pre-check (read only, owner runs first): how many existing rows carry the server marker, and do any of them look wrong (a marker on
-- a one-sided row, or a marker with no matching room code)? A row that fails this check was not written by the game-over path and
-- must not be promoted by the backfill below:
--   select count(*) filter (where metadata ? 'roomMatchId') as marked,
--          count(*) filter (where metadata ? 'roomMatchId' and (winner_user_id is null or loser_user_id is null)) as marked_one_sided,
--          count(*) filter (where metadata ? 'roomMatchId' and room_code is null) as marked_no_room
--   from public.matches;
-- If marked_one_sided or marked_no_room is not zero, stop and tell the engineering lead before running the rest.

begin;
set local lock_timeout = '3s';

alter table public.matches
  add column if not exists trust_tier text not null default 'self_reported';

alter table public.matches
  drop constraint if exists matches_trust_tier_check;
alter table public.matches
  add constraint matches_trust_tier_check
  check (trust_tier in ('server_authoritative', 'server_verified_replay', 'self_reported'));

-- Backfill: only rows the game-over path could have written (both participants and a room code).
update public.matches
   set trust_tier = 'server_authoritative'
 where metadata ? 'roomMatchId'
   and winner_user_id is not null
   and loser_user_id is not null
   and room_code is not null
   and trust_tier = 'self_reported';

commit;
