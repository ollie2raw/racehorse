# Daily Fritz secret seed: owner steps

Agents never create or set any of this. The owner applies it. The only database change is the drafted migration in section 5.

## 1. Create the secret (never paste it anywhere)

Generate a random 32-byte value on your own machine, for example with a command that prints 64 hex characters, and copy it straight
to the clipboard. Do not paste it into chat, an issue, a PR, a commit or a file in the repo. Clipboard managers may keep history: clear
the clipboard history afterwards.

## 2. Set it on the server (Render)

Render dashboard, the server service, Environment: add `DAILY_FRITZ_SEED_SECRET` and paste from the clipboard. Also set
`ENV_VALIDATION_MODE=enforce` (belt and braces). Do not set `DAILY_FRITZ_HMAC_SEED_FROM` yet. Save and let it deploy.

### 2b. Back up the secret (required)

Create ONE password-manager entry for it, in a vault only you (and whoever you name as recovery contact) can open; paste from the
clipboard, never type it into chat, a ticket, the repo or a note. Record which Render service holds it and the date it was set.

If the secret is lost:
- Recoverable: days already generated. The seed of every day that has ended is revealed by the endpoint, and stored runs and published
  challenges hold their deals, so past days still verify and review as stored.
- Not recoverable: days not yet generated cannot be derived, and the same value cannot be re-created. New days fail closed until a new
  secret is set as a rotation (new `DAILY_FRITZ_SEED_SECRET`, `DAILY_FRITZ_SEED_ROTATED_FROM` at least 3 days ahead).
- Never remove `DAILY_FRITZ_SEED_SECRET_PREVIOUS` once set: the server refuses to boot if stored days would no longer derive.

## 3. Check, then choose the cutover date

With the new code deployed and the switch still empty, nothing changes (legacy seeds). Pick a cutover date C at least 3 Pacific days after
today, in `YYYY-MM-DD` form, so no stored run is at or after it; at boot the server checks that stored runs still derive to their own seed
and refuses to start if not. Apply the migration in section 5 first. Add `DAILY_FRITZ_HMAC_SEED_FROM=<C>` and deploy.

## 4. Verify

- `GET /api/daily-fritz/seed-commitments` answers with `first_date` equal to C and returns entries from C onward with `seed: null` for
  today and ahead. The endpoint is cached for up to about 6 minutes, so a reveal can appear that much late, never early.
- Grace window: a day closes, and its seed is revealed, 2 hours after its Pacific midnight (one constant in the server code). Players
  already mid-attempt can finish until then; after it that attempt is not advanced (uncounted, like any unfinished attempt). The close is
  10:00 UTC in winter and 09:00 UTC in summer, so a mirror run at 08:10 UTC is BEFORE the close in both seasons: it captures each day's
  commitment ahead of the day, and sees that day's seed on the following day's run (about a day later). That is intended.
- On the first day after a cutover day has closed, an entry has a seed, and `sha256("rh-daily-fritz-commit-v1|" + date + "|" + seed)`
  equals its commitment.
- Daily Fritz start and a verified game work on day C as on any other day.
- External mirror of the endpoint (recommended): `docs/ops/daily-seed-mirror.md` (lane L4).

## 5. Database access (owner applies; no agent runs it)

Found in the repo: row level security is on, with a select policy for the `authenticated` role over all rows of the Daily runs and
published-challenge tables. Apply `supabase/migrations/2026-12-24_daily_fritz_runs_server_only_read.sql` (rollback in
`supabase/rollbacks/`) BEFORE setting the cutover; the server uses the service role and no client reads these tables. Read-only check,
before and after (after: no select policy and no grants for anon or authenticated):

    select tablename, policyname, cmd, roles from pg_policies
     where schemaname = 'public' and tablename in ('daily_fritz_runs', 'daily_fritz_published_challenges') order by 1, 2;
    select grantee, table_name, privilege_type from information_schema.role_table_grants
     where table_schema = 'public' and table_name in ('daily_fritz_runs', 'daily_fritz_published_challenges')
       and grantee in ('anon', 'authenticated') order by 2, 1, 3;

## Rollback

Remove `DAILY_FRITZ_HMAC_SEED_FROM` (or move it later) and deploy. Do this before C if you can; see the design doc for what happens after.

### Rollback rehearsal (throwaway or development environment, never production)

1. Start the server with the switch set to a date a few days back and a test secret.
2. Check legacy days (before the date) still verify, and an HMAC day starts and verifies.
3. Remove the secret: HMAC days must fail closed (the endpoint answers 503 and a production-mode boot refuses to start); legacy days still work.
4. Unset the switch: everything is legacy again and the endpoint answers 404; days generated under the new scheme fail the seed check, as documented.
5. Restore the settings and repeat the first checks.

## Rotation

Move the current value to `DAILY_FRITZ_SEED_SECRET_PREVIOUS`, put the new value in `DAILY_FRITZ_SEED_SECRET`, and set
`DAILY_FRITZ_SEED_ROTATED_FROM` to a date at least 3 days ahead. Days before that date keep their key and never change.
