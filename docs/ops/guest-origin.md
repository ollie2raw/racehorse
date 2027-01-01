# Guest results stay unranked (Daily Fritz and Puzzle Rush)

A guest can play the dailies only when all of this is true: the SQL below is applied, `GUEST_DAILY_PLAY_ENABLED=true` on the server, and the app was built with
`VITE_ENABLE_GUEST_PLAY=true`. All three are off or missing today, so nothing changes for players when this merges.

What is guaranteed once the SQL is applied:

- The database marks each set or run as guest play at the moment it starts. Nobody can change the mark later, including the server.
- Marked results never count for a leaderboard, a rank, a player count, a personal best, a streak, the friends feed or an unlock, before or after the guest
  makes an account. The player can still see their own result.
- A set started as a guest and finished after signing up is still guest play. The next set or run, started with the account, counts.
- Turning guest play off stops new guest starts. It never brings old guest results back onto a board.

- Good to know: a Puzzle Rush run left open by a guest cannot be resumed while guest play is off (a Daily Fritz set can be finished). A guest who signs up
  during a run finishes that run unranked; while the guest play flag is on in the app, the hub shows it as their last guest run.
- Once guests have played, do not roll the server back to a build older than this one: it does not know the mark and would rank those results.

## Owner decision: results from before this change

Older rows have no mark, so the SQL has to choose. It is written the careful way: a row counts as an account result only if the account was confirmed before
the play started. No proof means private: still visible to the player, but off the boards and streaks.

Run this first in the Supabase SQL editor. It only counts and changes nothing:

```sql
with plays as (
  select 'daily_fritz' as game, user_id, started_at from public.daily_fritz_attempts where status = 'completed'
  union all
  select 'puzzle_rush', user_id, started_at from public.rush_runs where status = 'completed'
)
select game,
       count(*) as completed,
       count(*) filter (where u.is_anonymous) as guest_now,
       count(*) filter (where not u.is_anonymous and u.confirmed_at is null) as account_without_confirmation_date,
       count(*) filter (where not u.is_anonymous and u.confirmed_at >= started_at) as played_before_confirming
from plays join auth.users u on u.id = plays.user_id
group by game;
```

If the last two columns are 0, the careful way takes nothing from anyone. If not, real players would lose those results from the boards, and the SQL should be
changed before it is applied so that only `guest_now` rows are marked. Guest play has never been switched on for players, so that choice is safe too.

## Steps, in order

1. Run the count above and decide.
2. On a disposable copy, apply the migrations and run `supabase/tests/daily_guest_origin.sql` (it rolls itself back).
3. Apply `supabase/migrations/2027-01-01_daily_guest_origin.sql`. The server notices within a minute; no restart.
4. Only after a device pass and the owner's go: `GUEST_DAILY_PLAY_ENABLED=true` on Render, then an app build with `VITE_ENABLE_GUEST_PLAY=true`.

Undo: switch `GUEST_DAILY_PLAY_ENABLED` off. `supabase/rollbacks/2027-01-01_daily_guest_origin.sql` is only for the case where guests never played.
