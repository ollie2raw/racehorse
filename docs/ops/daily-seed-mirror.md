# Daily seed mirror (owner ruling 2026-12-23)

Tier A (CI and docs). Live and running. It mirrors the endpoint from the Daily Fritz secret HMAC seed with a pre-day commitment (design: `docs/design/daily-seed-commitment.md`). The endpoint is live and publishes the 2026-12-27 commitment (`first_date` 2026-12-27); the cutover is armed for 2026-12-27 00:00 America/Los_Angeles (08:00 UTC).

## Why
The server publishes `GET /api/daily-fritz/seed-commitments` (a commitment for each day, the seed revealed after the Pacific day ends). Anyone who records the list before a day starts holds evidence the commitment was published first. The design names a mirror as the way to make that evidence independent of us: a copy in a separate public repository, timestamped by GitHub, that the server operator cannot quietly rewrite.

## What it does
`.github/workflows/daily-seed-mirror.yml` is scheduled once a day at 08:10 UTC (`10 8 * * *`; 00:10 Pacific in winter, 01:10 in summer) and on demand. GitHub delays scheduled runs: the actual runs land around 15:40 UTC (observed 2026-12-24 and 2026-12-25), so the scheduled run is not before the daily close in practice and a reveal snapshot may land after 10:00 UTC. That is fine: every run writes its own new file, and a reveal is checked against the commitment whenever it appears. `client/scripts/dailySeedMirror.mjs` (tests: `dailySeedMirror.test.ts`):

**Timing.** A day's seed reveal closes at Pacific end of day plus a 2 hour grace, which is 10:00 UTC in winter and 09:00 UTC in summer. The 08:10 UTC run therefore happens BEFORE that close in both seasons: it archives each commitment ahead of its day (the point of the mirror), and a given day's revealed seed first appears in the NEXT day's run, a lag of about one day. If the owner wants same-day reveals captured too, add a second cron line later than 10:10 UTC (for example `15 10 * * *`); every run writes its own new file, so extra runs are harmless.

1. GETs `https://racehorse.onrender.com/api/daily-fritz/seed-commitments`. Shape (from the route in #801): `{ ok: true, scheme: "hmac-sha256-v1", commitment_format, first_date, commitments: [{ date, commitment, seed }] }`, where `seed` is `null` until the day has ended. A 404 means the secret-seed switch is off: the job logs that and does nothing.
2. Wraps it as `{ fetched_at, source, http_status, response }` and writes it to a new file `snapshots/<year>/<UTC timestamp>.json` in the archive repo (SSH git with the deploy key; see Setup). One new file per run; it can never overwrite an earlier one.
3. Also keeps the same snapshot as a workflow artifact (90 days), which needs no secret.

Safety properties (each has a test): exits 0 on every path (the job is also `continue-on-error`); no-op without the deploy key (or token) or the archive repo variable (the artifact is still kept); refuses to push to the repository the workflow runs in; never prints the key or token (output is scrubbed, including each key line and its base64); archives nothing for a 404, a 5xx, a network error or a body that is not the commitments list. The workflow carries `if: github.repository == 'ollie2raw/racehorse'` and only `contents: read` on this repo.

## Setup (done by the coordinator on 2026-12-23; nothing left for the owner)
A deploy key replaced the personal access token, so no token is needed.
- Archive repository: `ollie2raw/racehorse-daily-seeds` (public). It has a WRITE deploy key (Settings, Deploy keys), scoped to that one repository.
- In this repository: Actions secret `DAILY_SEED_MIRROR_DEPLOY_KEY` (the private half; never printed, no local copy) and Actions variable `DAILY_SEED_MIRROR_REPO` = `ollie2raw/racehorse-daily-seeds`.
- How it pushes: the script writes the key to a mode-600 file under `RUNNER_TEMP`, pins GitHub's SSH host keys from `https://api.github.com/meta` (fetched over HTTPS, so no trust-on-first-use; if that fetch fails nothing is pushed), shallow-clones `git@github.com:<repo>.git`, adds ONE new file `snapshots/<year>/<UTC timestamp>.json`, commits as `github-actions[bot]` (the CI job's identity) and pushes. The key file is removed by the script and again by an `always()` workflow step. The old token path (`DAILY_SEED_MIRROR_TOKEN`) still works as an optional fallback when no deploy key is set.
- First proof: done. Manual runs on 2026-12-24 and the scheduled runs on 2026-12-24 and 2026-12-25 succeeded, and the archive repo holds snapshots of the published list.

### Archive repository protection
The archive repo has an append-only ruleset on its default branch (block force-push and deletion, no bypass; created by the coordinator 2026-12-24), so a leaked key could add files but not rewrite or remove earlier snapshots.

### Rotating the key (new key first, so there is never a gap)
1. Create a new ed25519 key pair locally (`ssh-keygen -t ed25519 -N "" -f <file>`).
2. Archive repo, Settings, Deploy keys: add the public half as a NEW deploy key with **Allow write access**.
3. Paste the private half into the `DAILY_SEED_MIRROR_DEPLOY_KEY` secret (Settings, Secrets and variables, Actions), then delete the local files.
4. Run the workflow by hand to confirm a push works.
5. Only then delete the OLD deploy key in the archive repo.

### Input checks
`DAILY_SEED_MIRROR_REPO` must be plain `owner/name` (letters, digits, `_`, `.`, `-`): no URL, no `.git` suffix, no `..`. It is lowercased before the own-repo comparison; anything else logs a `::warning::` and pushes nothing. A failed push also surfaces as a `::warning::` annotation on the run (the job still succeeds). The git and ssh child processes receive no key, token or secret variable, and ssh runs with `-F /dev/null` and `BatchMode=yes`.

## Alternative with no secret
- The artifact fallback above is already on: each run's snapshot is downloadable from the run page for 90 days. Weaker evidence (it lives in this repository's Actions, which the owner controls) but free of setup.
- Or a GitHub issue per day in a public repo (opened by the workflow with `GITHUB_TOKEN`, `issues: write`): the issue's creation time is the timestamp. It would need this repo to be the host, so the evidence is again ours; only a separate repo (or a third party recording the list) is independent.

## Not verified
Not yet seen: a snapshot in which a `seed` is non-null (the first reveal is after 2026-12-28 10:00 UTC). The script itself is tested with injected fetch and push.
