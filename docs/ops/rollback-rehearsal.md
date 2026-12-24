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
Cost of rollback: players on the old tab keep the old assets until reload; the immutable `/assets/` files of both builds stay available.

## Layer 2: server (Render, service `racehorse`)
When: crash loop, `/ready` red after a deploy, regression in rooms or rating writes.
1. **Check `liveRooms`** on `https://racehorse.onrender.com/health` (`reviewYield.liveRooms`). **Rule: roll back at `liveRooms` 0 unless the server is already down.** Players in live rooms get a reconnect and a short burst of "Room not found." acks while rooms rehydrate (measured locally, `docs/S1_ENABLE_AND_ROLLBACK.md`); a restart outside a quiet window costs matches. Never during the 6 pm / 9 pm Eastern tournament windows unless down.
2. Render dashboard, service, Events or Deploys, pick the previous successful deploy, **Rollback** (verify the name). Render redeploys that image or commit.
3. Old and new processes overlap during a deploy, and the previous code must be safe against any migration already applied. If the bad deploy came with a migration, read its rollback file first (layer 4); usually the old code works against the new schema because migrations ship additive and flag-gated.
4. Verify: `postDeployCheck.mjs --expect-server-sha <commit>` (`/health` `release` is the commit), `/healthz` `db: ok`, then watch Render memory for 15 minutes.
5. Afterwards revert on `main`, or the next push deploys the bad commit again. Pause Render auto-deploy first only if the owner decides to (a setting: ask).

## Layer 3: flags and kill switches
Server flags are Render environment variables: saving restarts the service (SIGTERM drain, about one second measured locally; do it at `liveRooms` 0). The authoritative list is `server/src/envSchema.ts`; the table is for the launch-week flags. Rolling back a flag is: set it to the value in "Rollback", save, wait for the restart, run the post-deploy check.

| Flag | Rollback value | What the rollback does | Notes |
|---|---|---|---|
| `LIVE_SESSION_LOG_ENTRIES` (S1) | delete or `false` | rooms go back to full-row writes | Rooms written as entries are hydrated by the restarted server. Never delete `room_live_session_entries` rows by hand. `docs/S1_ENABLE_AND_ROLLBACK.md` |
| `REVIEW_SWEEP_ENABLED` | `false` | stops the review sweep (players see "Review unavailable") | The kill switch from the 2026-09 outages |
| `GHOST_UNLOCK_DAILY_FRITZ` | unset or not exactly `true` | unlock count returns to ranked-only; the marker is no longer read or written; a player unlocked only through Daily sets is re-locked | Reads only; writes no rating. A set marker is never cleared. `docs/ops/ghost-unlock-daily-owner-steps.md` |
| `DAILY_FRITZ_NEWCOMER_RAMP` | `false` | no new newcomer attempt is started; started ones can finish | Set it false BEFORE any migration rollback (`supabase/rollbacks/2026-12-22_daily_fritz_newcomer_ramp.sql`) |
| `RATED_BOT_POLICY_REPLAY` | `off` (`observe` to keep counting) | no bot-policy check on rated Fritz games | On the integrity branch, not on `main` when this was written: verify it exists in `envSchema.ts` before relying on it. `enforce` refuses games, so step down `enforce` to `observe` to `off` |
| `MATCHES_TRUST_MODE` | `off` or `observe` | back to storing client metadata as before | Same caveat: integrity branch. `enforce` strips metadata and changes what boards count |
| `DAILY_FRITZ_HMAC_SEED_FROM` | unset | every date uses the legacy seed again; dates already on HMAC seeds are NOT recomputed | Same caveat. Set at least 3 days ahead of use. After unsetting, check today's challenge still verifies (owner steps live with the seed-commitment branch, `docs/ops/daily-seed-owner-steps.md`, not on `main` when this was written). keep `DAILY_FRITZ_SEED_SECRET` set (it is the server-only secret for those dates; confirm in the design doc that already-played HMAC days still verify before unsetting) |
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

Migrations without a file in `supabase/rollbacks/` have no rollback: ask before touching them, and prefer a flag or a forward fix. Verify after each: run the query in the file's header, then `/ready`, then the post-deploy check.

## Layer 5: iOS
A shipped iOS binary cannot be rolled back. The app bundles its web assets (`webDir: dist`), so a web rollback does not change the app; the app talks to the same server, so the server and its flags ARE the lever. Hence the policy: **every behaviour that could need undoing ships behind a server flag first**, and a client-only defect that needs a binary change goes to the forward-fix route.
What Apple allows (verify on Apple's pages the day you need it):
- **Phased release for automatic updates** (7 days, can be paused for up to 30 days; new downloads and manual updates are not phased). Choose it for every update after 1.0.
- **Expedited review request** for a critical fix (not guaranteed).
- **Remove from sale** (the app stays on devices already installed) or a new build with the broken surface disabled.
- Before release: a build waiting for release can be replaced; a build in review can be rejected by the developer.
- The first release (1.0) has no phasing: the flag-first policy is the only safety net.
Not possible: reverting devices to a previous binary.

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
No step above was run. Menu names, Apple's rules and Render's rollback semantics are from memory of the vendor tools: read each on the day. Flags marked "integrity branch" were not on `main` when this was written.

## Spend gate
Paid items are deferred until the code is best and the product is marketing-ready (owner ruling 2026-12-24): a throwaway staging Render service and Supabase project (US$25 ceiling, `docs/ops/staging-measurement-plan.md`) and R3. Larger hosting plans are listed once, in `docs/ops/hosting-cost-plan.md`, as post-marketing-ready decisions. Nothing in this runbook requires them.
