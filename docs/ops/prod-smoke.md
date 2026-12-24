# Production smoke (full loop without an account)

The "full loop" the launch gate asks for, cut to what can be proven with no secret, no account and no write. It is the same command as the post-deploy check (`docs/ops/post-deploy-verification.md`), extended:

```
node client/scripts/postDeployCheck.mjs [--base-url <client>] [--server-url <server>] [--expect-sha <commit>]
```

Run it from GitHub Actions (`Post-deploy check`: every 6 hours and on manual dispatch), not from a laptop: Vercel's bot challenge blocks an address that polls it. It makes one request per path (no loops), sends `User-Agent: racehorse-post-deploy-check/2 (GitHub Actions; read-only; one request per path)`, and ends with a PASS / FAIL / SKIP table, also written to the job summary.

## What it proves

| Area | Rows |
|---|---|
| Public pages | `/`, `/privacy`, `/terms`, `/support` answer 200; `robots.txt` and `sitemap.xml` are the real files; index assets all answer 200; security headers and CSP are served |
| Bundle to API | the built scripts name the API origin the run was pointed at. Limit: the production origin is also the in-code fallback, so this catches a wrong or foreign origin, not a missing `VITE_SERVER_URL` |
| Server health | `/health` (release, `uptimeSeconds`, `process` memory fields, `liveRooms`), `/healthz` (database ok, release, uptime), `/ready` |
| Auth gate | signed out, five protected routes (daily, daily history, ghost progress, journey progress, game reviews) answer 401 |
| Daily seed commitments | the public endpoint answers 200 with the documented shape (64-hex commitments, seed null or a string), or 404 only before the required-from date (default 2026-12-27 Pacific; `--seed-required-from` or `SEED_REQUIRED_FROM`), a FAIL on or after it; 503 or a malformed body fails |
| CORS | preflights from `https://playracehorse.com`, `https://www.playracehorse.com` and the iOS WebView origin `capacitor://localhost` are echoed; a preflight from a reserved `.invalid` origin is not |
| Realtime transport | the Socket.IO engine handshake (`/socket.io/?EIO=4&transport=polling`) returns its open packet. This is the engine level only: no connect packet, no room, no seat |
| Release | with `--expect-sha` / `--expect-server-sha`, the live client and server carry the merged commit |

## What it does NOT prove

- **A guest game loop.** Not built, on purpose. Starting a bot match (`POST /api/bot-matches/local/start`) needs a signed-in account (401 otherwise) and writes verified-match rows. The only account-free path, a guest `room:create`, makes a private multiplayer room that is persisted as a live session while it exists and is not a bot match; it also needs the socket client library on the runner. Neither is a no-write check, so the gap is documented rather than closed. The signed-in loop is the held synthetic-check work (PR #676, four owner secrets) and the manual real-phone gate.
- Sign-in, matchmaking, a rated or unrated game to completion, Daily Fritz play or verification, tournaments, push, payments.
- Anything only a phone shows: touch, keyboard, safe areas, WebView and App Review behaviour. **This is not a substitute for the real-phone gate in `docs/LAUNCH_V1.md`.**
- That the database holds the right data (`/healthz` proves a read works), or that RLS and migrations are applied.
- Load, latency under traffic, or Render cold-start time beyond the 20 s per-request timeout.

## Reading a FAIL

See the table in `docs/ops/post-deploy-verification.md`. New rows: a 401 row failing means an auth change shipped, stop and tell the owner; a CORS row failing means `CLIENT_URL` or `CORS_ALLOWED_ORIGINS` changed; the stranger-origin row failing means CORS opened wider than intended; the seed row 503 means the secret-seed switch is on but misconfigured.

## Not verified

Run once from a development machine against production on 2026-12-24 (every row PASS, commit row SKIP). Not yet run from a GitHub runner: the first manual dispatch after merge is that evidence.
