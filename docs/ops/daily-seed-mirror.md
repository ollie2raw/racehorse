# Daily seed mirror (owner ruling 2026-12-23)

Tier A (CI and docs). Draft. Depends on PR #801 (Daily Fritz secret HMAC seed with a pre-day commitment: `docs/design/daily-seed-commitment.md` on that branch); until its endpoint is live the mirror does nothing.

## Why
The server publishes `GET /api/daily-fritz/seed-commitments` (a commitment for each day, the seed revealed after the Pacific day ends). Anyone who records the list before a day starts holds evidence the commitment was published first. The design names a mirror as the way to make that evidence independent of us: a copy in a separate public repository, timestamped by GitHub, that the server operator cannot quietly rewrite.

## What it does
`.github/workflows/daily-seed-mirror.yml` runs once a day at 08:10 UTC (00:10 Pacific in winter, 01:10 in summer) and on demand. `client/scripts/dailySeedMirror.mjs` (tests: `dailySeedMirror.test.ts`):

**Timing.** A day's seed reveal closes at Pacific end of day plus a 2 hour grace, which is 10:00 UTC in winter and 09:00 UTC in summer. The 08:10 UTC run therefore happens BEFORE that close in both seasons: it archives each commitment ahead of its day (the point of the mirror), and a given day's revealed seed first appears in the NEXT day's run, a lag of about one day. If the owner wants same-day reveals captured too, add a second cron line later than 10:10 UTC (for example `15 10 * * *`); every run writes its own new file, so extra runs are harmless.

1. GETs `https://racehorse.onrender.com/api/daily-fritz/seed-commitments`. Shape (from the route in #801): `{ ok: true, scheme: "hmac-sha256-v1", commitment_format, first_date, commitments: [{ date, commitment, seed }] }`, where `seed` is `null` until the day has ended. A 404 means the secret-seed switch is off (before the cutover): the job logs that and does nothing.
2. Wraps it as `{ fetched_at, source, http_status, response }` and writes it to a new file `snapshots/<year>/<UTC timestamp>.json` in the archive repo through the GitHub contents API. One new file per run; it can never overwrite an earlier one.
3. Also keeps the same snapshot as a workflow artifact (90 days), which needs no secret.

Safety properties (each has a test): exits 0 on every path (the job is also `continue-on-error`); no-op without the token or the archive repo variable (the artifact is still kept); refuses to push to the repository the workflow runs in; never prints the token (output is scrubbed and the token only goes into the `gh` call's environment); archives nothing for a 404, a 5xx, a network error or a body that is not the commitments list. The workflow carries `if: github.repository == 'ollie2raw/racehorse'` and only `contents: read` on this repo.

## Owner steps (about 10 minutes, free)
1. Create a new PUBLIC repository for the archive, e.g. `racehorse-daily-seeds`, with a README line saying what it is. Public so anyone can verify it.
2. Create a fine-grained personal access token: GitHub, Settings, Developer settings, Personal access tokens, Fine-grained tokens, Generate. Resource owner: you; Repository access: **Only select repositories**, choose the archive repo only; Repository permissions: **Contents: Read and write**, nothing else; expiry: the longest offered (set a calendar reminder, an expired token makes the mirror silently skip pushes, the artifact still works).
3. In THIS repository, Settings, Secrets and variables, Actions: add the secret `DAILY_SEED_MIRROR_TOKEN` (the token), and under Variables add `DAILY_SEED_MIRROR_REPO` = `<owner>/racehorse-daily-seeds`. Never paste the token to anyone.
4. After #801 is merged and its switch is on, run the workflow once by hand (Actions, Daily seed mirror, Run workflow) and confirm a file appears in the archive repo.

Do these before the cutover date: the value of the mirror is that the commitment for a day was recorded before that day, so it must be running for the first post-cutover day.

## Alternative with no secret
- The artifact fallback above is already on: each run's snapshot is downloadable from the run page for 90 days. Weaker evidence (it lives in this repository's Actions, which the owner controls) but free of setup.
- Or a GitHub issue per day in a public repo (opened by the workflow with `GITHUB_TOKEN`, `issues: write`): the issue's creation time is the timestamp. It would need this repo to be the host, so the evidence is again ours; only a separate repo (or a third party recording the list) is independent.

## Not verified
Workflows cannot be run from the author machine, and the endpoint does not exist on `main` yet; the script is tested with injected fetch and push. The first real run is the proof. The `ARCHIVE_REPO` variable and token are the owner's to create.
