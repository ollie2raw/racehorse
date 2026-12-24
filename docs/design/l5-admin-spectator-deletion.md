# L5: admin identity, rated spectating, account deletion step-up (2026-12-24)

Tier C (auth, persistence). The owner merges. Every server change is behind a kill switch registered in `server/src/envSchema.ts`.
No migration is applied by this change; the one migration is a draft the owner applies. No rating rule changes.

## 0. Rollout summary

| Item | Flag | Default | Rollback |
|---|---|---|---|
| A step-up for destructive admin actions | `ADMIN_STEPUP_MODE` (+ secret `ADMIN_STEPUP_SECRET`) | `observe`: logs, never blocks | `observe` or `off` |
| A audit lines | `ADMIN_AUDIT_ENABLED` | on | `false` |
| B delay of the rated spectator feed | `SPECTATOR_RATED_DELAY_MS` | 60000 | `0` |
| B verified identity, `room:spectate` | `SPECTATE_ROOM_VERIFIED_MODE` | `enforce` | `observe` or `off` |
| B verified identity, `spectator:join` | `SPECTATOR_FEED_VERIFIED_MODE` | `observe` | `off` |
| C recent sign-in for deletion, throttle | `ACCOUNT_DELETE_REAUTH_MODE` (+ `ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN`) | `observe` | `off` |

Where enforcing could lock out a legitimate person the default is observe: the code logs what it would have refused, the owner reads the
counts, then flips to enforce. Enforcing needs the client to cooperate in two places (listed under "Owner steps").

## A. Admin identity

### Required properties
1. Operator routes accept only the dedicated operator secret, in a header. A user session token, a query parameter or a body field never opens one.
2. The comparison is constant-time and does not depend on the length of the supplied value.
3. The secret is accepted only on the routes that need it, through one shared gate (no copy of the check per route).
4. No human admin identity exists on these routes (they are operator calls, not signed-in admin screens), so there is no user-id allowlist to keep.
   If an admin screen is ever added it must use a server-side allowlist of account ids (`ADMIN_USER_IDS`) in the same gate.
5. A destructive action needs a second factor: a short-lived token bound to the action, the target and an expiry, keyed by a different secret.
6. Every attempt leaves an audit record: when, which action, a target reference (hashed when it is a person), outcome and final status. No secrets.

### Routes under the gate (`server/src/platform/auth/adminGuard.ts`)
Read-only (secret only): `GET /api/ops/rating-cutover/status`, `GET /api/daily-fritz/metrics`, `/health`, `/events/:attemptId`.
Destructive (secret plus step-up): `POST /api/ops/rating-cutover/quiesce`, `POST /api/ranking/process/:userId`, `POST /bot-matches/cleanup-stale`,
`POST /api/daily-fritz/generate`, `/invalidate`, `/reset-attempt`.
`DAILY_PUZZLE_CRON_SECRET` is registered but no route reads it today, so no cron-only route exists to gate.

### Step-up token
`x-admin-confirm: <expiresAtSec>.<hex hmac>` where the HMAC (SHA-256, key `ADMIN_STEPUP_SECRET`) covers
`rh-admin-confirm-v1|<action>|<target>|<expiresAtSec>`. The expiry must be in the future and at most 15 minutes ahead. The target is the thing acted
on: `true`/`false` for quiesce; the user id for ranking process; the run date for generate and invalidate; `<run date>:<user id>` for reset-attempt;
`-` when there is none. The operator mints it on their own machine; `mintAdminConfirmToken` in `adminGuard.ts` is the reference, and the owner
runbook below gives a shell equivalent. The token is not single-use; it is bound to one action on one target for at most 15 minutes.

### Audit
Structured log lines (`context: admin-audit`, `event: admin_action`): `authorized`, `denied_secret`, `denied_stepup`, `stepup_would_refuse`, `completed` with status.
A draft append-only table is in `supabase/migrations/2026-12-24_admin_audit_log.sql` (row level security on, no client policies, update and delete
refused by a trigger); rollback `supabase/rollbacks/2026-12-24_admin_audit_log.sql`. The server does not write the table yet: log lines first, writer after the owner applies it.

### Tests
`server/src/platform/auth/adminGuard.test.ts` (secret-only identity, status codes kept, token bound to action/target/expiry/secret, maximum window,
fail-closed without a step-up secret, observe and off, audit lines carry no secret and no raw target) and
`server/src/http/routes/adminRoutesStepUp.test.ts`, `ratingCutoverRoutes.test.ts` (every destructive route refuses the secret alone under enforce).

## B. Spectating rated games

### Required properties
1. A spectator of a rated game sees it N seconds behind (configurable, default 60 s). Rated here means any room that is not private; a private room
   that opted in to spectators is not delayed.
2. The delay holds for the live socket feed, for the snapshot sent when a spectator joins (rejoining never shows a fresher view), and for the
   discovery/session feed.
3. Spectators of a rated game are verified accounts. A client-claimed id is not an identity.
4. A spectator never receives hidden information: no hand, no boneyard tiles, no seat or reconnect tokens, no seeds.
5. A seated player is never delayed.

### Where
`server/src/spectator/spectatorDelay.ts` (delay, rated test, verified-id test, modes), wired in `multiplayer/roomSession.ts` (`state:update` and
`state:spectate` to non-seated sockets), `multiplayer/registerRoomSpectateHandlers.ts` (`room:spectate`) and `spectator/spectatorRegistry.ts` (`spectator:*`).
Only a socket that joined through `room:spectate` carries `data.isSpectator`; nothing else is ever delayed.

### Hidden information
The spectator projection already carried hand counts only. The tests pin it: `ratedSpectatorDelay.test.ts` asserts the serialized snapshot contains none of
`hand`, `boneyard`, `socketId`, `authToken`, `recoveryToken`, `inviteCode`, `verificationToken`, `randomSeed`, `plannedMove`, and
`spectatorBroadcastDelay.test.ts` asserts every hand is empty and the boneyard is anonymised in each frame a spectator receives, now or after the delay.
At a hand end the engine reveals both hands to everyone (a public result); with the delay that reveal arrives N seconds late.

### Tests
`spectator/ratedSpectatorDelay.test.ts`, `multiplayer/spectatorBroadcastDelay.test.ts`, `multiplayer/registerRoomSpectateHandlers.test.ts` (fake timers, far-future dates).

### Limits
- Delay timers are in memory: a restart drops frames not yet released; the next update carries the full public state. Pending frames are bounded
  (200 per spectator socket, 20 per room for the discovery feed; a finished game is never skipped).
- `spectator:join` cannot yet verify identity: the Live Now screen does not identify its socket, so the default is observe. Enforce needs a small client change.
- `ENABLE_SPECTATOR_MODE` still gates the discovery feed; `room:spectate` (friends and profile "watch") is not behind it.

## C. Account deletion step-up

### Required properties
1. Deletion needs more than a bearer token: the typed username (already required, checked on the server) and a recent sign-in.
2. Idempotent: repeating a completed deletion answers success and deletes nothing twice; a second request while one runs is refused.
3. Rate limited per account (5 attempts per hour).
4. Auditable without personal data: one line per attempt with an outcome (`deleted`, `reauth_required`, `rate_limited`, `confirmation_mismatch`, ...) and no id or name.
5. No personal data left behind beyond what the privacy text says.

### Recent sign-in
The server reads the newest `amr` timestamp from the already verified access token. It does not use `iat` (refreshed hourly, so it would call an old
session fresh). A token with no `amr` time counts as stale. Window: `ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN`, default 10. In `observe` a stale session still
deletes and `account_delete_reauth_would_refuse` is logged; in `enforce` it answers `403 reauth_required`.

### Idempotency scope
The "already deleted" answer is kept per server process for 10 minutes (bounded to 1,000 ids). After a restart a repeat gets the existing 404.

### What the privacy text promises, and the gaps
Source of truth: `docs/audits/user-data-after-deletion-2026-12-22.md` (not re-derived here). The one unmet promise, usernames and ids in archived match logs,
is addressed by `anonymise_deleted_user` and `ANONYMISE_ON_ACCOUNT_DELETE`. Residuals still listed there: `ranked_games.opponent_id`,
`verified_single_player_matches.opponent_user_id`, activity-feed usernames (disclosed), transient `room_live_sessions`, event `payload` JSON not exhaustively
audited, database backups. This change adds none and removes none.

### Tests
`server/src/account/deleteAccountStepUp.test.ts` (stale and missing sign-in under enforce, window setting, observe logs and proceeds, off is the old
behaviour, throttle with Retry-After, repeat and concurrent requests, audit lines carry neither id nor username).

## Owner steps
1. Set `ADMIN_STEPUP_SECRET` (32+ characters, not equal to `ADMIN_SECRET`) on Render. Mint a token for an action, for example for
   `cutover.quiesce` with target `true`: `exp=$(( $(date +%s) + 300 )); sig=$(printf 'rh-admin-confirm-v1|cutover.quiesce|true|%s' "$exp" | openssl dgst -sha256 -hmac "$ADMIN_STEPUP_SECRET" -hex | awk '{print $NF}'); echo "$exp.$sig"`
   and send it as `x-admin-confirm`. Run the daily operator calls in observe for a few days, then set `ADMIN_STEPUP_MODE=enforce`.
2. Optional: apply `supabase/migrations/2026-12-24_admin_audit_log.sql` (rollback in `supabase/rollbacks/`). Nothing depends on it yet.
3. Read the `would_refuse` counts in the logs. `ACCOUNT_DELETE_REAUTH_MODE=enforce` only after the app can send a person to sign in again when the
   server answers `reauth_required` (today it would show a generic error). `SPECTATOR_FEED_VERIFIED_MODE=enforce` only after the Live Now screen identifies its socket.

## Not verified
Production behaviour of any flag; Render logging retention for the audit lines; that the Supabase access token in production carries the `amr` claim on
every sign-in method (the code fails closed under enforce, so check the `would_refuse` rate in observe first); real two-client spectating on a device.
