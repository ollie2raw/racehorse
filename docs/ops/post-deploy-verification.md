# Post-deploy verification

One command, read-only, no credential. It automates the "health checks once per batch" rule in `CLAUDE.md` (definition of done item 7).

```
node client/scripts/postDeployCheck.mjs [--base-url <client>] [--server-url <server>] [--expect-sha <commit>] [--expect-server-sha <commit>]
```

Defaults: client `https://playracehorse.com`, server `https://racehorse.onrender.com`. It sends read-only requests (GET, plus two CORS `OPTIONS` preflights, one request per path, a descriptive User-Agent), writes nothing, needs no dependency, prints a PASS / FAIL / SKIP table and exits 1 if any row is FAIL (2 on a bad argument). In GitHub Actions it also appends the table to the job summary.

## What it checks

| Row | Pass condition | Why |
|---|---|---|
| server `/health` | 200, `ok` true, `reviewYield.liveRooms` is a number (printed with the release) | server up; `liveRooms` tells you whether a restart or a rollback is safe right now |
| server release (only with `--expect-server-sha`) | `/health` `release` equals (or prefixes) the given commit | the server deploy is the one you merged |
| server `/healthz` | 200, `status: ok`, `db: ok` | database reachable |
| server `/ready` | 200 | required settings and persistence probes pass |
| daily endpoint signed out is 401 | `GET /api/daily-fritz/today` answers 401 | auth gate still closed |
| ghost progress signed out is 401 | `GET /api/ghost/unlock-progress` answers 401 | same |
| client `index.html` | 200 and HTML | Vercel deploy serving |
| client assets | every same-origin `modulepreload`, `stylesheet` and `script` URL in `index.html` answers 200 | a half-published deploy or a stale cached index shows up here |
| client commit (only with `--expect-sha`) | the commit string is inside a script asset (the build bakes `VITE_APP_VERSION`, see `client/scripts/appVersion.mjs`) | the live client is the commit you merged, not the previous one |
| security headers and CSP | `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, HSTS, `Permissions-Policy`, and a CSP with `default-src 'self'`, `frame-ancestors 'none'` and no `unsafe-inline`/`unsafe-eval` in `script-src` | the headers `vercel.json` sets are actually served (`client/public/_headers` is not read by Vercel; `vercel.json` is the source) |
| public pages | `/privacy`, `/terms`, `/support` answer 200 | App Review links |
| more rows (full-loop smoke) | uptime and process fields, five signed-out 401s, seed-commitments shape, CORS preflight, Socket.IO engine handshake, bundle names the API origin | see `docs/ops/prod-smoke.md` |
| `robots.txt`, `sitemap.xml` | 200 and the right kind of file (not the SPA fallback) | prerender output shipped |

It does NOT sign in, play a game, or touch the database. The Daily Fritz and multiplayer smoke tests stay separate (`smoke-test.yml`).

## When to run it

- **After every merge batch that deploys the client or the server**, once, on the last merge of the batch, with the merged commit:
  `node client/scripts/postDeployCheck.mjs --expect-sha $(git rev-parse origin/main)`
  Vercel needs a minute or two after the merge; Render longer. A stale-commit FAIL in the first minutes is normal: wait and run once more. A FAIL that persists stops the queue and goes to the owner.
- After a rollback (`docs/ops/rollback-rehearsal.md`): pass the commit you rolled back TO.
- Against staging: `--base-url <staging client> --server-url <staging server>` (`docs/ops/staging-smoke.md`).
- Docs-only and tests-only merges need none.

## Scheduled copy

`.github/workflows/post-deploy-check.yml` runs the same command against production every 6 hours and on demand (inputs: URLs, optional commit). It is NOT in CI Gate and cannot block a merge. It needs no secret. A failure on main is picked up by the red-main alert (`docs/ops/alerting.md`): one issue per workflow, so at most four comments a day. The Render free instance may be asleep; each request waits up to 20 s and a network error is retried once, so a cold start passes but a very slow one will show as a FAIL, which is also worth knowing.

## Reading a FAIL

| FAIL row | First look |
|---|---|
| `/health` network or 5xx | Render dashboard, Events and Logs; was a deploy in progress |
| `/healthz` degraded | Supabase status; the server answers 503 with `db_unavailable` |
| `/ready` non-200 | a required setting is missing after an env change |
| daily or ghost not 401 | stop: an auth change shipped; tell the owner |
| asset not 200 | the index references a build that is not (yet) published; wait one minute, then redeploy from Vercel |
| commit not found | Vercel still serving the previous deployment, or the build lacked `VITE_APP_VERSION` |
| headers or CSP | compare `vercel.json` with the deployment; a header rule was dropped |

## Not verified

Run once manually against production on 2026-12-23 (all rows PASS, commit row SKIP, `liveRooms=0`). Not run in GitHub Actions yet: the workflow wiring is checked by reading, and the first real run is the first manual dispatch after merge.
