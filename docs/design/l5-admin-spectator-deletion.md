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
| C recent sign-in and throttle for deletion | `ACCOUNT_DELETE_REAUTH_MODE` (+ `ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN`) | `observe` | `observe` or `off` |

Where enforcing could lock out a legitimate person the default is observe: the code logs what it would have refused, the owner reads the
counts, then flips to enforce. Some enforcement needs a client change first (see "Owner steps").

## A. Admin identity

### Required properties
1. Operator routes accept only the dedicated operator secret, in a header. A user session token, a query parameter or a body field never opens one.
2. The comparison is constant-time and does not depend on the length of the supplied value.
3. The secret is accepted only on the routes that need it, through one shared gate (no copy of the check per route).
4. No human admin identity exists on these routes (they are operator calls, not signed-in admin screens), so there is no user-id allowlist to keep.
   If an admin screen is ever added it must use a server-side allowlist of account ids (`ADMIN_USER_IDS`) in the same gate.
5. A destructive action needs a second factor: a short-lived token bound to the action, the target and an expiry, keyed by a different secret (at least 32 characters and not equal to the operator secret; otherwise it counts as unset and enforce refuses).
6. Every attempt leaves an audit record: when, which action, a target reference (hashed when it is a person), outcome and final status. No secrets.

### Routes under the gate (`server/src/platform/auth/adminGuard.ts`)
Read-only operator routes need the secret alone. Destructive operator routes also need the step-up token. Each route declares its action name and
target in one place (the gate call at the top of its handler).

### Step-up token
`x-admin-confirm: <expiresAtSec>.<hex hmac>` where the HMAC (SHA-256, key `ADMIN_STEPUP_SECRET`) covers
`rh-admin-confirm-v1|<action>|<target>|<expiresAtSec>`. The expiry must be in the future and at most 15 minutes ahead. The target is the thing acted on, as the route declares it. The operator mints the
token on their own machine; `mintAdminConfirmToken` in `adminGuard.ts` is the reference. The token is not single-use; it is bound to one action on
one target for at most 15 minutes.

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
2. The delay covers the board-state feeds: the live socket feed (`state:update`, `state:spectate`), the snapshot sent when a spectator joins
   (the newest recorded frame that is at least the delay old, so there is no empty board and rejoining never shows a fresher view), and the
   discovery/session feed. Room-wide lifecycle notices are not part of the board-state feed.
   A spectator who joins mid-window is sent the older frame at once and every later recorded frame when it turns the delay old (a finished game's last frame included).
   Recorded frames are copies, so a stored frame never changes after the fact; they are small (about 0.5 KB at the deal, a few KB mid-game), bounded to
   40 per room and 200 rooms, and dropped when the room is deleted.
   Delayed frames follow the socket: leaving, switching rooms or disconnecting cancels them, and at the bounded queue the oldest non-final frame is dropped, never the newest or a finished game.
3. Spectators of a rated game are verified accounts.
4. A spectator never receives hidden information: no hand, no boneyard tiles, no seat or reconnect tokens, no seeds.
5. A seated player is never delayed.

### Where
`server/src/spectator/spectatorDelay.ts` (delay, rated test, verified-id test, modes), wired in `multiplayer/roomSession.ts` (`state:update` and
`state:spectate` to non-seated sockets), `multiplayer/registerRoomSpectateHandlers.ts` (`room:spectate`) and `spectator/spectatorRegistry.ts` (`spectator:*`).
Only a socket that joined through `room:spectate` carries `data.isSpectator`; nothing else is ever delayed.

### Hidden information
Tests assert that the spectator projection exposes no hidden state or credentials, in the discovery feed and in every frame a socket spectator
receives, now or after the delay.

### Tests
`spectator/ratedSpectatorDelay.test.ts`, `multiplayer/spectatorBroadcastDelay.test.ts`, `multiplayer/registerRoomSpectateHandlers.test.ts` (fake timers, far-future dates).

### Limits
Delay timers are in memory, so a restart drops frames not yet released; the next update carries the full public state. Further limits of the
spectator surfaces are tracked privately.

## C. Account deletion step-up

### Required properties
1. Deletion needs more than a bearer token: the typed username (already required, checked on the server) and a recent sign-in.
2. Idempotent: repeating a completed deletion answers success and deletes nothing twice; a second request while one runs is refused. This holds in every mode.
3. Rate limited per account (5 attempts per hour) when enforcing.
4. Auditable without personal data: one line per attempt with an outcome (`deleted`, `reauth_required`, `rate_limited`, `confirmation_mismatch`, ...) and no id or name.
5. No personal data left behind beyond what the privacy text says.

### Recent sign-in
The server reads the newest sign-in time from the already verified access token (not the token issue time, which moves on refresh). A token
without one counts as stale. Window: `ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN`, default 10.

| Mode | Stale sign-in | Throttle | Always, in every mode |
|---|---|---|---|
| `off` | allowed | none | in-flight guard (409), repeat answers ok, outcome-only audit line |
| `observe` (default) | allowed, `would_refuse` logged | none | same |
| `enforce` | `403 reauth_required` | 5 per hour, then 429 | same |

Observe changes nothing but the log (and the always-on guards above).

### What the privacy text promises
See `docs/audits/user-data-after-deletion-2026-12-22.md` for what is removed, what remains and the wording status. This change adds no new data
and removes none; remaining items are tracked privately.

### Tests
`server/src/account/deleteAccountStepUp.test.ts` (stale and missing sign-in under enforce, window setting, observe logs and proceeds, off is the old
behaviour, throttle with Retry-After, repeat and concurrent requests, audit lines carry neither id nor username).

## Owner steps
Held in the owner-private checklist (not in this repository): setting the step-up secret, minting a confirmation token, when to move each mode from
observe to enforce, and the optional audit-table migration.

## Not verified
Production behaviour of any flag; log retention for the audit lines; real two-client spectating on a device (the default delay stays on only
after a device check by the owner).
