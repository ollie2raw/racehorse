# Synthetic health check: owner steps

**What it is.** A GitHub Actions job (`.github/workflows/synthetic-health-check.yml`) that runs every 15 minutes against production. It checks, in order: `/healthz` (database reachable), `/ready` (game engine consistent, strict invariants on), `/health` (answers), Daily Fritz `/today` without sign-in (must be 401), the website (200 and its CSP names the game server). With the four secrets below it also signs in as a dedicated test account, reads Daily Fritz `/today`, and does the server half of a Fritz match (start, then resolve). A failed check is retried once after 20 seconds; a second failure fails the workflow, and GitHub emails the people who watch the repository (Settings, Notifications, Actions: failed workflows).

**What it does not do.** It does not play moves, so it never writes a rated game and never touches the test account's rating. It does not read any player's data. The Fritz step writes two small rows per run; see "What it writes" below.

## What it writes, and why it cannot touch ratings or leaderboards (checked in the code on 2026-12-22)
Each run, once the four secrets exist, does exactly this as the test account: a Daily Fritz read (writes nothing), then it starts a Fritz match (the server writes **one row** to `verified_single_player_matches` with status "started", and **one row** to `bot_match_pending`) and immediately resolves it (the `bot_match_pending` row is marked resolved). It never sends a move, never completes the match and never calls the abandon route, so no `ranked_games` row is written and the account's rating never moves. At 15-minute intervals that is about **96 rows a day in each of the two tables (about 190 rows a day, roughly 40 KB)**.
- **Unrated:** ratings are written from `ranked_games`, and nothing in this flow creates one.
- **Not on any public leaderboard or stat:** the ranked leaderboard reads players with a settled rating and the test account stays "provisional" with no games; the Daily Fritz and Puzzle Rush boards read attempts, and the account makes none. The two tables above are read only by their own match code, never by a profile stat or a leaderboard.
- **One visible trace:** the account has a profile, so it can be found by username search and friend search. Name it clearly (for example `synthetic_probe`) and never accept friend requests on it.
- **Tidy-up (monthly, or when you like):** run this in the Supabase SQL editor after replacing the email in the first line with the test account's email (it deletes only that account's old, unfinished synthetic rows):
```sql
with probe as (select id from auth.users where email = 'REPLACE-WITH-THE-TEST-ACCOUNT-EMAIL')
delete from public.bot_match_pending where user_id in (select id from probe) and resolved = true and started_at < now() - interval '2 days';
with probe as (select id from auth.users where email = 'REPLACE-WITH-THE-TEST-ACCOUNT-EMAIL')
delete from public.verified_single_player_matches where user_id in (select id from probe) and status = 'started' and started_at < now() - interval '2 days';
```
Check the row counts the editor reports (a few thousand at most after a month) and that nothing else was deleted. If the editor complains about the two statements, run them one at a time. If you would rather not write any rows, say so and the Fritz step can be removed: the public and Daily Fritz read checks stay.

## Steps (you do these; the agent never sees the values)
1. **Create the test account** in the app like a normal player (a throwaway email you control, a long random password from a password manager). Give it a username such as `synthetic_probe`. Do not use your own account.
2. **Add four repository secrets** (GitHub, Settings, Secrets and variables, Actions, New repository secret):
   - `SYNTHETIC_SUPABASE_URL`: the production Supabase project URL (Supabase dashboard, Project Settings, API).
   - `SYNTHETIC_SUPABASE_ANON_KEY`: the project's `anon` public key (same page). It is the key the website already ships; a secret here only keeps it out of logs.
   - `SYNTHETIC_EMAIL` and `SYNTHETIC_PASSWORD`: the test account's login.
3. **Run it once by hand**: Actions, "Synthetic health check (production)", Run workflow. Read the job summary: every line should say PASS. Before the secrets exist the job passes and prints a warning that the signed-in checks were skipped; after you add them that warning must be gone.
4. **Make sure you get the email**: GitHub, Settings, Notifications, Actions, tick "Send notifications for failed workflows only". To test it, temporarily change the password secret to a wrong value, run the workflow, expect a failure email, then restore it.

## Limits to know
- GitHub scheduled runs can be delayed by several minutes under load, and GitHub disables schedules on a repository with no activity for 60 days. A run that never arrives is not reported by this job.
- Render's free plan sleeps an idle service; the check itself keeps it awake every 15 minutes. If you move to a plan that sleeps differently, re-read this.
- Alert noise: one failure sends one email per failed run. If production is down for an hour that is about four emails.
- If the test account is rate limited or its password changes, the check fails with "sign-in status 4xx": fix the secret, it is not a production fault.

## Cost (verify before relying on it)
GitHub-hosted runners are free for public repositories at the time of writing (verify in GitHub's billing page). Each run is about one minute. The Fritz step adds about 190 small rows a day across two tables; use the tidy-up SQL above now and then.

## Turn it off
Disable the workflow (Actions, the workflow, the three dots, Disable workflow), or delete the four secrets (it then runs only the public checks).
