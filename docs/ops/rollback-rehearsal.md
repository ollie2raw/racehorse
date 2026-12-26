# Rollback runbook and rehearsal (launch gate: "rollback rehearsed")

Owner-run unless a step says otherwise. **No paid spend before the spend gate** (owner ruling 2026-12-24): every step here has a free path, and the paid ones are marked deferred. Nothing here is automated, and nothing in this file has been run against production. Every menu name is "verify on the day": dashboards change. After any rollback run `node client/scripts/postDeployCheck.mjs --expect-sha <commit you rolled back TO>` (`docs/ops/post-deploy-verification.md`).

## Order of preference (fastest and safest first)
1. **A server flag** (Render environment variable, one restart): seconds to minutes, no code moves, works for web and iOS alike.
2. **Promote the previous deployment** (Vercel) or **roll back the deploy** (Render).
3. **Forward fix** through a PR.
4. **Database rollback** only when a migration itself is the fault, and only with the owner (all SQL is owner-run; `CLAUDE.md`).
Migrations are forward-only in spirit (`docs/multiplayer-status.md` section 3): ship new code behind a flag that defaults off so layer 1 is available.

## Layer 1: web client (Vercel, project `racehorsedoms`)
When: a broken client build, a bad VITE_ flag, a blank screen, a CSP break.
1. Vercel dashboard, project, Deployments. Find the last deployment that was good (its commit is in the row). Open it, menu, **Promote to Production** (or Instant Rollback; verify the name). This re-points the domain without a rebuild.
2. Note: promoting does not undo environment variable changes; the old deployment keeps the values it was built with.
3. Verify: `postDeployCheck.mjs --expect-sha <that commit>`; open the site in a private window.
4. Afterwards revert the bad commit on `main` (a PR), or Vercel's next production build will redeploy it.
What is and is not rolled back: the served web assets and the `vercel.json` headers and rewrites of that deployment are; Vercel environment variables, the server, the database and every iOS binary are not. The client commit is baked into a script asset as `VITE_APP_VERSION` (`client/scripts/appVersion.mjs`): `postDeployCheck.mjs --expect-sha` finds it, so that is how to prove which build is live. Cost of rollback: players on the old tab keep the old assets until reload; the immutable `/assets/` files of both builds stay available.

## Layer 2: server (Render, service `racehorse`)
When: crash loop, `/ready` red after a deploy, regression in rooms or rating writes.
1. **Check `liveRooms`** on `https://racehorse.onrender.com/health` (`reviewYield.liveRooms`). **Rule: roll back at `liveRooms` 0 unless the server is already down.** Players in live rooms get a reconnect and a short burst of "Room not found." acks while rooms rehydrate (measured locally, `docs/S1_ENABLE_AND_ROLLBACK.md`); a restart outside a quiet window costs matches. Never during the 6 pm / 9 pm Eastern tournament windows unless down. Merge and deploy only at `liveRooms` 0 is the same rule for the forward direction.
2. Render dashboard, service, Events or Deploys, pick the previous successful deploy, **Rollback** (verify the name). Render redeploys that image or commit.
3. Old and new processes overlap during a deploy, and the previous code must be safe against any migration already applied. If the bad deploy came with a migration, read its rollback file first (layer 4); usually the old code works against the new schema because migrations ship additive and flag-gated.
4. Verify: `postDeployCheck.mjs --expect-server-sha <commit>` (`/health` `release` is the commit), `/healthz` `db: ok`, then watch Render memory for 15 minutes.
5. Finding the previous good commit: in the Render Events list, the deploy before the bad one shows its commit; cross-check with `git log --first-parent origin/main` and the last green post-deploy run (Actions, workflow `Post-deploy check`, a dispatch or a scheduled run). `/health` `release` is `RENDER_GIT_COMMIT`. After the rollback `release` must equal that commit and `uptimeSeconds` must be small (the process restarted).
6. Afterwards revert on `main`, or the next push deploys the bad commit again. Pause Render auto-deploy first only if the owner decides to (a setting: ask).

## Layer 3: flags and kill switches
Server flags are Render environment variables: saving restarts the service (SIGTERM drain, about one second measured locally; do it at `liveRooms` 0). The authoritative list is `server/src/envSchema.ts` (the flag inventory, `docs/ops/flag-inventory.md`, lists every flag with its default; the rows added in this table for the integrity, Puzzle Rush, presence, admin and deletion modes were taken from the `envSchema.ts` doc lines, because the inventory predates them). Every `off`/`observe`/`enforce` mode reads once at server start, so each change is a Render restart. Rolling back a flag is: set it to the value in "Rollback", save, wait for the restart, run the post-deploy check.

| Flag | Rollback value | What the rollback does | Notes |
|---|---|---|---|
| `LIVE_SESSION_LOG_ENTRIES` (S1) | delete or `false` | rooms go back to full-row writes | Rooms written as entries are hydrated by the restarted server. Never delete `room_live_session_entries` rows by hand. `docs/S1_ENABLE_AND_ROLLBACK.md` |
| `REVIEW_SWEEP_ENABLED` | `false` | stops the review sweep (players see "Review unavailable") | The kill switch from the 2026-09 outages |
| `GHOST_UNLOCK_DAILY_FRITZ` | unset or not exactly `true` | unlock count returns to ranked-only; the marker is no longer read or written; a player unlocked only through Daily sets is re-locked | Reads only; writes no rating. A set marker is never cleared. `docs/ops/ghost-unlock-daily-owner-steps.md` |
| `DAILY_FRITZ_NEWCOMER_RAMP` | `false` | no new newcomer attempt is started; started ones can finish | Set it false BEFORE any migration rollback (`supabase/rollbacks/2026-12-22_daily_fritz_newcomer_ramp.sql`) |
| `RATED_BOT_POLICY_REPLAY` | `off` (`observe` to keep counting) | no bot-policy check on rated Fritz games | Registered in `envSchema.ts` on `main`. `enforce` refuses games (409, nothing rated), so step down `enforce` to `observe` to `off`. Do not enforce while the rated client plays a different bot policy |
| `MATCHES_TRUST_MODE` | `off` or `observe` | back to storing client metadata as before | Default (unset) is `observe`. `enforce` strips metadata on write and makes boards, profile records, rivals and streaks count only server-written rows, so rolling back from `enforce` changes what the boards count. The `trust_tier` column stays (layer 4) |
| `DAILY_FRITZ_HMAC_SEED_FROM` | unset | every date uses the legacy seed again; dates already on HMAC seeds are NOT recomputed | Set at least 3 days ahead of use. After unsetting, check today's challenge still verifies (owner steps: `docs/ops/daily-seed-owner-steps.md`). Keep `DAILY_FRITZ_SEED_SECRET` set (it is the server-only secret for those dates; confirm in the design doc that already-played HMAC days still verify before unsetting) |
| `RUSH_PER_PUZZLE_CLOCK_UPPER` | `observe` (default) or `off` | `enforce` invalidates a Puzzle Rush run with `report_after_clock`; `observe` only logs the ordinal and margin; `off` does not evaluate | Players see no change on `observe` or `off`. Runs already invalidated stay invalidated |
| `RUSH_PER_PUZZLE_CLOCK_ENABLED` | `false` | drops the per-puzzle LOWER bound (a report earlier than its moves could be played); whole-run checks only | Default on (off only when exactly `false`) |
| `PRESENCE_ONLINE_FRIENDS_ONLY` | `false` | `presence:online` answers any id list from any socket again (the old behaviour); the rate limit stays | Default on. Rolling back widens what a socket can learn: use only if friends lose presence wrongly |
| `ADMIN_STEPUP_MODE` | `observe` (default) or `off` | `enforce` answers 403 `confirmation_required` for destructive admin actions without a valid confirmation token; `observe` logs would-refuse and proceeds | Needs `ADMIN_STEPUP_SECRET` (server-only, 32+ characters) before `enforce`. Admin only: no player-visible effect |
| `ADMIN_AUDIT_ENABLED` | `false` | stops one audit log line per admin attempt | Default on. The `admin_audit_log` table and its rollback are layer 4 |
| `ACCOUNT_DELETE_REAUTH_MODE` | `observe` (default) or `off` | `enforce` answers 403 `reauth_required` for a sign-in older than `ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN` and throttles to 5 attempts per hour per account | A player with an old session cannot delete the account until they sign in again under `enforce` |
| `ANONYMISE_ON_ACCOUNT_DELETE` | `false` | account deletion no longer calls `anonymise_deleted_user(uuid)` first | Default on. Rows already anonymised stay anonymised |
| `SPECTATE_ROOM_VERIFIED_MODE` | `observe` or `off` | `enforce` (default) needs a verified account id to spectate a rated room; `observe` logs and allows | Spectating itself is OUT of v1 and off unless `ENABLE_SPECTATOR_MODE=true` |
| `SPECTATOR_FEED_VERIFIED_MODE` | `observe` (default) or `off` | `enforce` requires an identified socket for the spectator discovery feed | Same note |
| `SPECTATOR_RATED_DELAY_MS` | `0` | spectators of a rated room see the live game again (default 60000) | Clamped 0 to 600000. Same note |
| `ENABLE_SPECTATOR_MODE` | unset or not exactly `true` | spectating is off | Default off |
| `VITE_*` (for example `VITE_ENABLE_HAND_READY_RETRY`) | remove the variable | NOTHING until you **redeploy**: they are read at build time | Vercel: remove, then Redeploy (or promote a deployment built without it). iOS: rebuild and resubmit. `docs/ops/flag-runbook-and-b1-two-device-test.md` |

Reading a flag back: `/health` shows `reviewSweep`, `liveSessionLogEntries` and the other published switches; `/ready` shows persistence probes. A flag without a public read-back needs the Render environment page.

## Layer 4: database migrations (Supabase; owner-run SQL only)
Policy: forward-only. Roll a migration back only when the migration is the fault. Every file below is in `supabase/rollbacks/`, runs in one transaction with a 3 s lock timeout (a timeout means nothing changed: retry later), and has a verify query in its header. Back up first where the "data lost" column says so.

| Rollback file | Undoes | Data lost or not restored | Do first |
|---|---|---|---|
| `2026-12-17_review_completion_jobs_user_cascade.sql` | FK back to `ON DELETE SET NULL` | rows already cascade-deleted are not restored; the weekly security posture check fails again (known pre-migration state) | nothing |
| `2026-12-20_mp_authority_events_drop_event_check.sql` | restores the 14-name CHECK | none; later event names are rejected again (server logs and drops them) | do NOT run on production (its table never had the CHECK) |
| `2026-12-22_anonymise_deleted_user.sql` | drops trigger and functions | rows already anonymised stay anonymised, originals unrecoverable | none; account deletion still works (one warning per deletion) |
| `2026-12-22_daily_fritz_newcomer_ramp.sql` | drops `newcomer_ramp`, restores the earlier function bodies and index | marker values lost; no row deleted; published variant challenges stay | `DAILY_FRITZ_NEWCOMER_RAMP=false` and restart first |
| `2026-12-23_profiles_ghost_unlocked_at.sql` | drops `profiles.ghost_unlocked_at` | the grandfather marker values | back up the markers (`docs/ops/ghost-unlock-grandfather-owner-steps.md`); remove the server code that reads it first (it degrades silently if you do not) |
| `2026-12-23_user_reports_handled_status.sql` | drops index, checks and the status columns | handled marks only; no report deleted | save the marks (`docs/ops/reports-handled-status-owner-steps.md`, Undo) |
| `2026-12-23_matches_close_client_insert.sql` | restores the 2026-09-05 guest-only participant insert policy on `matches` | none | DRAFT: read the live policy first (`select policyname, cmd, qual, with_check from pg_policies where tablename = 'matches'`) and confirm it is what the migration dropped |
| `2026-12-23_matches_trust_tier.sql` | drops `matches.trust_tier` and its check | none the server relies on (derivable from the metadata marker) | DRAFT: `MATCHES_TRUST_MODE=off` and remove server code that writes or filters on `trust_tier` first |
| `2026-12-24_admin_audit_log.sql` | drops the audit table, trigger and function | the audit rows go with it: export first | `ADMIN_AUDIT_ENABLED=false` first |
| `2026-12-24_daily_fritz_runs_server_only_read.sql` | restores signed-in read grants and `using (true)` policies on the Daily Fritz run and published-challenge tables | none; it re-opens reads the migration closed | only when the migration broke a legitimate read; prefer a forward fix |

**The OWNER applies every rollback file, in the Supabase SQL editor; Claude never does.** Order when more than one is needed: (1) set the matching flag to its rollback value and wait for the restart; (2) deploy or roll back the server code that stops using the column or table; (3) run the rollback files newest migration first (reverse of apply order); (4) run each file's verify query; (5) `/ready` and the post-deploy check. Migrations without a file in `supabase/rollbacks/` have no rollback: ask before touching them, and prefer a flag or a forward fix. Verify after each: run the query in the file's header, then `/ready`, then the post-deploy check.

## Layer 5: iOS
A shipped iOS binary cannot be rolled back. The app bundles its web assets (`webDir: dist`), so a web rollback does not change the app; the app talks to the same server, so the server and its flags ARE the lever. Hence the policy: **every behaviour that could need undoing ships behind a server flag first**, and a client-only defect that needs a binary change goes to the forward-fix route.
What Apple allows (verify on Apple's pages the day you need it):
- **Phased release for automatic updates** (7 days, can be paused for up to 30 days; new downloads and manual updates are not phased). Choose it for every update after 1.0.
- **Expedited review request** for a critical fix (not guaranteed).
- **Remove from sale** (the app stays on devices already installed) or a new build with the broken surface disabled.
- Before release: a build waiting for release can be replaced; a build in review can be rejected by the developer.
- The first release (1.0) has no phasing: the flag-first policy is the only safety net.
Not possible: reverting devices to a previous binary.

Consequence for v1: a bad bundled-web defect in a shipped build stays on every installed device until a new store build is approved and installed (days, not minutes; phased release slows the spread both ways). What covers it meanwhile: the server kill switches in layer 3 (all take effect for iOS and web alike on the next connection), plus the build-time `VITE_*` switches only for the NEXT build. Anything that exists only in the bundle with no server switch has no fast undo on iOS: that is why the iOS 1.0 build keeps risky surfaces compiled out (`.env.ios.example`).

## Timed rehearsal script (owner-run, production left unchanged)
Needs no credential from Claude and no paid feature. Pick a quiet moment: `node scripts/rollbackRehearsalCheck.mjs --require-quiet` must PASS (`liveRooms` 0) and it must not be near a 6 pm or 9 pm Eastern tournament window. Total about 40 minutes. Evidence goes in a dated note and screenshots OUTSIDE the repo. Steps marked OPTIONAL look destructive (they restart or redeploy production): skip them and write "skipped" if the owner is not comfortable; the gate needs the read-only and the flag steps plus a written decision on the optional ones.

The helper (`scripts/rollbackRehearsalCheck.mjs`, read-only, three GETs, no credential) prints `release`, `uptimeSeconds` and `liveRooms` and a PASS/FAIL table. Run it from the owner's machine or the `Post-deploy check` workflow; it is not run by Claude against production. The repo's own `postDeployCheck.mjs` is the wider check.

### Dry-run mode (reads only, run this first and any time)
Steps D1 to D6 change nothing. If every one passes, the rollback paths are known to exist.

| Step | Who | Command or click path | Expected result | Evidence | Abort if |
|---|---|---|---|---|---|
| D1 | Owner | `node scripts/rollbackRehearsalCheck.mjs --require-quiet` | PASS on `/health`, `/healthz`, `/ready`, quiet; note `release` as COMMIT_NOW and `uptimeSeconds` as UPTIME_0 | the printed table, saved outside the repo | any FAIL, or `liveRooms` above 0 (wait and retry; do not proceed to R-steps) |
| D2 | Owner | Render, service, Events: find the deploy before the current one | the previous successful deploy is listed with its commit (COMMIT_PREV); a Rollback action is offered (do NOT click) | screenshot | no earlier successful deploy listed |
| D3 | Owner | Vercel, project, Deployments (Production): find the previous production deployment | listed with its commit; Promote or Instant Rollback is offered (do NOT click) | screenshot | none listed |
| D4 | Owner | GitHub, Actions, `Post-deploy check`, Run workflow, input the production URLs and `COMMIT_NOW` | green; the table shows the client commit row PASS | link to the run | FAIL: stop and read the table first (`docs/ops/post-deploy-verification.md`) |
| D5 | Owner | Render, Environment: confirm each flag in layer 3 can be edited (look, do not save); for each flag you rely on, write the current value down | list of current values | the list | none |
| D6 | Owner | Supabase SQL editor is NOT opened. Read `supabase/rollbacks/` in the repo and confirm each file's header names its verify query | all files have a header and a verify note | none | a file without a header: tell the lead |

### Live rehearsal (changes production and reverts it)
| Step | Who | Command or click path | Expected result | Evidence | Abort if |
|---|---|---|---|---|---|
| R-1 | Owner | `node scripts/rollbackRehearsalCheck.mjs --require-quiet` immediately before | PASS, `liveRooms` 0 | table | `liveRooms` above 0 |
| R-2 flag flip and revert | Owner | Render, Environment: set `ADMIN_STEPUP_MODE` from its current value to the other of `observe` or `off`, Save (restarts the service); wait; run the check with `--expect-release COMMIT_NOW` | `release` unchanged, `uptimeSeconds` small (under 120), all PASS; time from Save to green is the measured restart | table plus the two times | `/ready` not 200 after 5 minutes: put the value back at once |
| R-3 | Owner | Set `ADMIN_STEPUP_MODE` back to the value written in D5, Save, check again | same as R-2; the value matches D5 | table | as R-2 |
| R-4 OPTIONAL server redeploy-previous | Owner | Render, Events, previous deploy (COMMIT_PREV), Rollback; wait; `node scripts/rollbackRehearsalCheck.mjs --expect-release COMMIT_PREV --require-quiet` | `release` equals COMMIT_PREV, `uptimeSeconds` small, PASS | table, the minutes it took | `/ready` red for more than 5 minutes: go straight to R-5 |
| R-5 OPTIONAL server redeploy-latest | Owner | Render, redeploy the latest commit (the deploy that was current before R-4, COMMIT_NOW) | `release` equals COMMIT_NOW, PASS | table | the check will not go green: stop, tell the lead, do not experiment |
| R-6 OPTIONAL web promote-previous | Owner | Vercel, previous production deployment, Promote or Instant Rollback; then `node client/scripts/postDeployCheck.mjs --expect-sha COMMIT_WEB_PREV` | client commit row PASS for the older commit, all other rows PASS | table | any client asset FAIL |
| R-7 OPTIONAL web promote-latest | Owner | Vercel, promote the deployment that was current before R-6 back to production; `postDeployCheck.mjs --expect-sha COMMIT_WEB_NOW` | PASS for the newer commit | table | as R-6 |
| R-8 final state | Owner | `node scripts/rollbackRehearsalCheck.mjs --expect-release COMMIT_NOW` and `node client/scripts/postDeployCheck.mjs --expect-sha COMMIT_NOW` | production serves COMMIT_NOW, flag values equal D5, all PASS | both tables, the D5 list compared to Render by eye | any difference: fix it before you stop |

Auto-deploy: pushing to `main` while R-4 to R-7 are open would redeploy the newer commit. Do the rehearsal when no merge is pending, and do not merge during it. Whether to pause Render auto-deploy is the owner's decision (a service setting; the lead does not touch it).

What a rehearsal does not prove: restarts with live rooms, a migration rollback on production data, or an iOS rollback (none exists). Migration rollback rehearsal stays on a local stack (R8 below).

### Evidence note template (keep outside the repo)
`date, who, COMMIT_NOW, COMMIT_PREV, steps run or skipped, restart time (R-2), server rollback minutes (R-4/R-5), web promote minutes (R-6/R-7), final-state tables, anything surprising`. Then tell the lead so the launch gate row can be updated.

## Rehearsal checklist
Rehearse without production risk. Record evidence in a dated note (screenshots go outside the repo). "Owner" is the person who runs it; the lead can run the read-only checks.

| # | Step | Who | Expected result | Evidence to record | Date |
|---|---|---|---|---|---|
| R1 | Web rollback rehearsal on a PREVIEW deployment: push a throwaway branch (git deployments are limited to `main` in `vercel.json`, so use `vercel deploy` from the owner's CLI or a manual preview, verify), then promote or redeploy an older preview to the preview alias | Owner | The alias serves the older commit; the page loads; no production domain touched | Both deployment URLs and commits; the check output with `--base-url <preview>` | |
| R2 | Read the Vercel rollback screen on production WITHOUT clicking: confirm the previous production deployment is listed and promotable | Owner | A previous good deployment exists and shows its commit | Screenshot of the list | |
| R3 | **DEFERRED to the spend gate (owner ruling 2026-12-24).** Server rollback on a throwaway Render service, ONLY if the staging plan is approved (`docs/ops/staging-measurement-plan.md`, US$25 ceiling): deploy two commits, roll back one, check `/health` `release` | Owner | `release` equals the older commit; `liveRooms` 0 before | `/health` output before and after | |
| R4 | Read Render's deploy history on production WITHOUT clicking: confirm Rollback is offered for the previous deploy | Owner | Previous deploy listed | Screenshot | |
| R5 | `liveRooms` rule drill: read `/health` three times over a day, note when it is 0 | Lead | A quiet window is identified and written down | Three readings with times | |
| R6 | Flag rollback on a LOCAL server against the local stack (free; the hosted staging service is deferred to the spend gate): set `LIVE_SESSION_LOG_ENTRIES=true`, restart, play one match, delete the variable, restart, finish a match | Owner | Match continues after each restart; two ranked rows | `rankedRestartChaos` output (local stack) or the manual note | |
| R7 | VITE flag rollback on a preview: build with a flag, redeploy without it | Owner | The behaviour is gone only after the redeploy | Two preview URLs | |
| R8 | Migration rollback on a LOCAL stack or throwaway Supabase project: apply a migration, run its file from `supabase/rollbacks/`, run the verify query | Owner or lead (local only) | Verify query returns the value in the file header | Query output | |
| R9 | `server/scripts/verifyMigrationsApplyClean.sh` against a loopback PostgreSQL (needs local PostgreSQL; it refuses anything else) to confirm migrations apply from scratch and the posture check reports 0 hard failures | Lead | Exit 0 | Output tail | |
| R10 | iOS: open App Store Connect, read where Phased Release, Expedited Review and Remove from Sale live (no changes) | Owner | The three controls found | Screenshot of each location | |
| R11 | After R1 to R8: run `postDeployCheck.mjs` against production once, expecting all PASS | Lead | PASS table, exit 0 | The table | |

The launch gate row "rollback rehearsed" is satisfied when R1, R2, R4, R6 and R8 have evidence and R3 is recorded as "deferred to the spend gate (owner ruling 2026-12-24)". Free path first: R1, R2, R4 to R11 need no paid service (preview deployment, local stack, read-only dashboard looks).

## Not verified
No step above was run. Menu names, Apple's rules and Render's rollback semantics are from memory of the vendor tools: read each on the day. The integrity, Puzzle Rush, presence, admin and deletion modes were read from `server/src/envSchema.ts` on `main` at the time of the prep PR; production values were not read. The timed script and `scripts/rollbackRehearsalCheck.mjs` were not run against production: the script is covered by a unit test with a fake fetch only.

## Spend gate
Paid items are deferred until the code is best and the product is marketing-ready (owner ruling 2026-12-24): a throwaway staging Render service and Supabase project (US$25 ceiling, `docs/ops/staging-measurement-plan.md`) and R3. Larger hosting plans are listed once, in `docs/ops/hosting-cost-plan.md`, as post-marketing-ready decisions. Nothing in this runbook requires them.
