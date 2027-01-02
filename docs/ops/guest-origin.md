# Guest results stay unranked: your steps before and after the SQL

A result played as a guest never counts for a leaderboard or a streak, even after the guest makes an account. You decided (2027-01-01) that an older
result with no proof that it came from an account is unranked too. **The SQL applies that to old results the moment you run it, even though guest play
stays off.** Players still see those results; they just stop counting.

Do the steps in order. All SQL goes in: Supabase → the project the live game uses → **SQL Editor** → **New query** → paste → **Run**.
For a file: open it on GitHub, press **Copy raw file**, paste.

## 1. Count (changes nothing)

Run `docs/ops/guest-origin-count.sql`. You get one line per game. No names, ids or emails.

| Column | Meaning |
|---|---|
| `all_results` | finished results so far |
| `would_be_unranked` | how many of them stop counting (`from_guests` + `from_accounts`) |
| `from_guests` | played by someone who is a guest now. Expected 0 |
| `from_accounts` | played by an account with no proof it existed when the game started. **Real players** |
| `accounts_affected` | how many players those belong to, for that game |

**Send back:** a screenshot of the result. Then:

- `from_guests` and `from_accounts` are 0 on every line: go on.
- Either one is above 0: **stop**. Claude says what is affected. Go on only after you say "go".
- A game has no line: it has no finished results. No lines at all, or a red error: **stop** and send it (check you are in the right project).

## 2. Before you apply

1. Keep the screenshot from step 1. It is your "before" picture.
2. The SQL deletes no rows. It marks results, and the undo is at the bottom of this page.
3. Check the earlier guest SQL is in:

```sql
select count(*) as ready from information_schema.columns where table_schema = 'public' and table_name = 'profiles' and column_name = 'is_guest';
```

`ready` = 1: go on. `ready` = 0: **stop** and say so. Never run `2026-11-02_guest_play_g2b.sql` after step 3: it would replace a newer leaderboard rule.

## 3. Apply

Run the whole file `supabase/migrations/2027-01-01_daily_guest_origin.sql`. If Supabase asks you to confirm because of the word `drop`, that is expected.
"Success" means done. On any error **stop** and send it: the file is all or nothing. The server notices within a minute; no restart.

## 4. Check it

```sql
select 'daily_fritz' as game, count(*) filter (where guest_origin) as marked from public.daily_fritz_attempts where status = 'completed'
union all
select 'puzzle_rush', count(*) filter (where guest_origin) from public.rush_runs where status = 'completed'
order by game;
```

Each `marked` should equal that game's `would_be_unranked` (0 if the game had no line). Then open both leaderboards in the app: they should load. If a
number differs or a board does not load, **stop** and send a screenshot.

## 5. Leave the switches off

Change nothing on Render or Supabase settings. Guest play stays off until the phone test (`docs/ops/guest-device-pass.md`) and your yes.

## Undo

Only if guest play was **never** switched on: run `supabase/rollbacks/2027-01-01_daily_guest_origin.sql`. Every result counts again.
Once guests have played, do not run it: switch `GUEST_DAILY_PLAY_ENABLED` off instead, and do not roll the server back to an older build.

## Good to know

- A game started as a guest and finished after signing up is still a guest result. The next one counts.
- While guest play is off, a guest's unfinished Puzzle Rush run cannot be resumed (a Daily Fritz set can be finished).
- Automated tests already apply this SQL, undo it and apply it again on a throwaway database. You do not need to.
