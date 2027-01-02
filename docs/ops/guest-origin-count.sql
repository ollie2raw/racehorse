-- Guest results from before the guest-origin change: how many would become unranked, and do any belong to a real player?
-- For the owner, in the Supabase SQL editor, BEFORE applying 2027-01-01_daily_guest_origin.sql. One SELECT: it only counts, changes nothing and shows no
-- names, ids or emails. What the numbers mean and what to do next: docs/ops/guest-origin.md. The rule is the same as in that migration: no proof of an account before the play started means unranked (owner decision 2027-01-01).
with plays as (
  select 'daily_fritz' as game, user_id, started_at from public.daily_fritz_attempts where status = 'completed'
  union all
  select 'puzzle_rush', user_id, started_at from public.rush_runs where status = 'completed'
),
marked as (
  select p.game, p.user_id,
         u.is_anonymous is not false as is_guest,
         coalesce(u.confirmed_at >= p.started_at, true) as unproven
  from plays p join auth.users u on u.id = p.user_id
)
select game,
       count(*) as all_results,
       count(*) filter (where is_guest or unproven) as would_be_unranked,
       count(*) filter (where is_guest) as from_guests,
       count(*) filter (where not is_guest and unproven) as from_accounts,
       count(distinct user_id) filter (where not is_guest and unproven) as accounts_affected
from marked
group by game
order by game;
