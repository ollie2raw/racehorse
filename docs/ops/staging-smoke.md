# Staging smoke (one page)

**DEFERRED to the spend gate (owner ruling 2026-12-24).** No hosted staging project or service is created before the product is marketing-ready. The free path is below; S1 to S3 also work against any preview deployment or a local server (`--server-url http://127.0.0.1:3001`), and that is the primary use today.

Purpose: after the throwaway staging project and service exist (`docs/ops/staging-measurement-plan.md`, Part 1, US$25 ceiling, deleted within 24 hours), prove the stack is alive before any load run, using only what is already in the repo. No new infrastructure.

Prerequisite: the owner says the staging URL is up. Staging has no client unless the owner also created a preview deployment; if not, the client rows are skipped by pointing `--base-url` at production and ignoring them (read the table, do not trust client rows for staging).

| # | Step | Command or action | Expected | Record |
|---|---|---|---|---|
| S1 | Server up and reads the throwaway database | `node client/scripts/postDeployCheck.mjs --server-url https://<staging-service>.onrender.com --base-url <staging client or production>` | Server rows PASS: `/health` with `liveRooms=0`, `/healthz` `db: ok`, `/ready` 200, both signed-out 401s. Client rows are about the client you pointed at | The table |
| S2 | Release is the commit you intended | add `--expect-server-sha <commit>` | PASS | The table |
| S3 | A preview client (if made) is the intended commit | `--base-url <preview> --expect-sha <commit>` | PASS (preview deployments may lack `vercel.json` production headers if protected: note any FAIL) | The table |
| S4 | Socket protocol smoke | `SMOKE_SERVER_URL=https://<staging-service>.onrender.com SMOKE_REQUIRE_CERT=1 node client/scripts/socketSmoke.mjs` (it creates rooms: staging only) | Waves green, with `MP_PRIVATE_CERT_MODE=1` set on the staging service | Output tail |
| S5 | Restart read | Render dashboard, Manual Deploy or restart of the STAGING service; run S1 again until PASS | Time to green recorded (the plan's "restart under load" number) | Seconds to PASS |
| S6 | Teardown | measurement plan Part 3 | Both deleted, invoices checked | Cost |

Rules: S1, S2, S3 and S5's reads are GET only. S4 creates rooms, so it is for the throwaway staging service only and never takes a production URL.

## Free path now
- S1, S2: run against a local server (`npm run dev` in `server/`, dev stack) with `--server-url http://127.0.0.1:3001` and a local client or preview as `--base-url`.
- S4: `SMOKE_SERVER_URL=http://127.0.0.1:3001 SMOKE_REQUIRE_CERT=1` with `MP_PRIVATE_CERT_MODE=1` on the local server.
- S5: restart the local server and time it to green.
- S6 is not needed: nothing hosted exists.

## Spend gate
S1 to S6 against hosted staging, after the gate. Cost ceiling and teardown stay as in the measurement plan.
