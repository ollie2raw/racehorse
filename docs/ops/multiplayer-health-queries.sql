-- Multiplayer health queries. READ-ONLY: every statement below is a plain SELECT.
--
-- For pasting into the Supabase SQL editor, one query at a time. Written and reviewed by reading the migrations
-- (supabase/migrations/*); they have NOT been run by the author against any database, so check the first result
-- of each one for sense before relying on it. None of them write, lock or change anything. All are bounded by a
-- LIMIT or an aggregate, so they are safe on a busy table.
--
-- Columns used (from the migrations):
--   ranked_games(player_id, opponent_id, player_score, opponent_score, game_type, played_at, source_match_id text)
--   matchmaking_matches(id, room_code, status in_progress|completed|abandoned|forfeit, created_at, started_at, ended_at)
--   room_live_sessions(room_code, match_id, status lobby|playing|hand_over|game_over|abandoned, source_type, updated_at)


-- (a) ranked_games pairs that disagree about the result ------------------------------------------------------------
-- Every finished rated match should leave TWO mirrored rows (one per player) sharing a source_match_id: A's score for
-- and against must equal B's against and for. A pair where they do not, or where both players "won" or both "lost",
-- is the split-outcome case from the terminal-outcome fence design. Any row here deserves a look; zero rows is healthy.
with pairs as (
  select a.source_match_id,
         a.player_id   as player_a, b.player_id as player_b,
         a.player_score as a_for, a.opponent_score as a_against,
         b.player_score as b_for, b.opponent_score as b_against,
         greatest(a.played_at, b.played_at) as played_at
    from public.ranked_games a
    join public.ranked_games b
      on b.source_match_id = a.source_match_id
     and a.player_id < b.player_id
     and a.opponent_id = b.player_id
     and b.opponent_id = a.player_id
   where a.source_match_id is not null
     and a.game_type = 'multiplayer'
)
select source_match_id, player_a, player_b, a_for, a_against, b_for, b_against, played_at,
       case when sign(a_for - a_against) = sign(b_for - b_against) and a_for <> a_against
            then 'both claim the same result'
            else 'scores are not mirrored' end as problem
  from pairs
 where (a_for, a_against) <> (b_against, b_for)
 order by played_at desc
 limit 200;


-- (b) matchmaking_matches stuck in_progress for more than an hour --------------------------------------------------
-- A match that never reached completed/abandoned/forfeit. Usually an abandon write that failed, or a process that
-- restarted mid-match. Compare room_code against query (c): a matching live row means a real game may still exist.
select id, room_code, status, created_at, started_at,
       now() - coalesce(started_at, created_at) as age
  from public.matchmaking_matches
 where status = 'in_progress'
   and coalesce(started_at, created_at) < now() - interval '1 hour'
 order by coalesce(started_at, created_at)
 limit 200;


-- (c) room_live_sessions stuck playing or hand_over for more than 24 hours -----------------------------------------
-- A saved room whose last write is over a day old and which never reached game_over. These are the rows a restart
-- would try to restore; a rated one nobody returns to is never resolved. updated_at is the last successful save.
select room_code, match_id, status, source_type, updated_at,
       now() - updated_at as since_last_save
  from public.room_live_sessions
 where status in ('playing', 'hand_over')
   and updated_at < now() - interval '24 hours'
 order by updated_at
 limit 200;


-- (d) abandoned matches per day, last 30 days -----------------------------------------------------------------------
-- A sudden jump after a deploy points at matchmaking offers failing to seat, or forfeits firing wrongly. The second
-- column counts saved rooms currently marked abandoned (only rooms still present in room_live_sessions, so it is a
-- floor, not a history).
with mm as (
  select date_trunc('day', coalesce(ended_at, created_at))::date as day, count(*) as abandoned_matches
    from public.matchmaking_matches
   where status = 'abandoned'
     and coalesce(ended_at, created_at) >= now() - interval '30 days'
   group by 1
), live as (
  select date_trunc('day', updated_at)::date as day, count(*) as abandoned_saved_rooms
    from public.room_live_sessions
   where status = 'abandoned'
     and updated_at >= now() - interval '30 days'
   group by 1
)
select coalesce(mm.day, live.day) as day,
       coalesce(mm.abandoned_matches, 0)     as abandoned_matches,
       coalesce(live.abandoned_saved_rooms, 0) as abandoned_saved_rooms
  from mm full join live on live.day = mm.day
 order by day desc;
