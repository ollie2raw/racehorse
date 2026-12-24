# Daily Fritz secret seed: owner steps

Agents never create or set any of this. The owner applies it. No migration is involved.

## 1. Create the secret (never paste it anywhere)

Generate a random value on your own machine and copy it straight to the clipboard, for example:

    openssl rand -hex 32 | pbcopy

Do not paste it into chat, an issue, a PR, a commit or a file in the repo.

## 2. Set it on the server (Render)

Render dashboard, the server service, Environment: add `DAILY_FRITZ_SEED_SECRET` and paste from the clipboard. Do not set
`DAILY_FRITZ_HMAC_SEED_FROM` yet. Save and let it deploy. Keep a copy in your password manager: if it is lost, days already generated
cannot be re-derived after a restart.

## 3. Check, then choose the cutover date

With the new code deployed and the switch still empty, nothing changes (legacy seeds). Pick a cutover date C at least 3 Pacific days after
today, in `YYYY-MM-DD` form. Add `DAILY_FRITZ_HMAC_SEED_FROM=<C>` and deploy.

## 4. Verify

- `GET /api/daily-fritz/seed-commitments` returns entries from C onward with `seed: null` for today and ahead.
- On the first day after a cutover day has ended, an entry has a seed, and `sha256("rh-daily-fritz-commit-v1|" + date + "|" + seed)`
  equals its commitment.
- Daily Fritz start and a verified game work on day C as on any other day.

## Rollback

Remove `DAILY_FRITZ_HMAC_SEED_FROM` (or move it later) and deploy. Do this before C if you can; see the design doc for what happens after.

## Rotation

Move the current value to `DAILY_FRITZ_SEED_SECRET_PREVIOUS`, put the new value in `DAILY_FRITZ_SEED_SECRET`, and set
`DAILY_FRITZ_SEED_ROTATED_FROM` to a date at least 3 days ahead.
