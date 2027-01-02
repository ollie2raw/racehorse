# Multiplayer status (for future sessions)

Written 2026-12-15 at `main` = `5f92fd78`. Read this before touching multiplayer, matchmaking, auth or live-room
persistence. It records what is merged, what is still risky, and how to check health. It deliberately contains no
step-by-step detail on how any gap could be abused.


## 0. Daily Fritz secret seed (L2 INTEGRITY-B, Tier C, owner merges)

Required property: a day's deals cannot be computed before the day. Behind
`DAILY_FRITZ_HMAC_SEED_FROM` (unset = off = unchanged behaviour) dates from the cutover use an HMAC of a server-only secret, a
commitment per day is published at `GET /api/daily-fritz/seed-commitments` and the seed is revealed only after the Pacific day ends.
The verifier is unchanged. Design, cutover and rollback: `docs/design/daily-seed-commitment.md`; owner steps (secret, cutover date):
`docs/ops/daily-seed-owner-steps.md`. Default off until the owner sets the secret and the date.

## 1. What shipped, and where

| PR | What | Notes |
|---|---|---|
| #565 | First regular Play vs Fritz continuation | client only |
| #566 | Sprint 1: seat-attach race fix; archive "completed beats abandoned"; rated disconnect forfeit ownership guard | also added `docs/design/terminal-outcome-fence.md` |
| #567 | Sprint 2: a temporary Supabase auth failure never turns a signed-in player into a guest | `auth_unavailable` is never cached or an identity; `AUTH_UPSTREAM_*` env knobs |
| #568 | Sprint 3: matchmaking integrity (one ticket per account, abort, decline, 30 s seat deadline, abort tombstone, "match cancelled" copy) | server `matchmaking/`, client `matchmaking/` |
| #569 | Bounded per-room retry for failed live-session saves; an aborted room cancels its pending save | `liveSaveRetry.ts` |
| #570 | Design only: atomic terminal claim + durable abort marker | SQL is text in the doc, **not applied anywhere** |
| #571 | Housekeeping: two `prefer-const` errors, two dead npm scripts | no behaviour change |
| #572 | `docs/ops/multiplayer-health-queries.sql` | read-only queries, see section 4 |

Not pushed: local branch `feat/journey-loss-review` (Journey loss review), kept in its own worktree.

## 2. Remaining risks, and what should trigger work on each

1. **Split ranked rows when two server versions overlap in a deploy.** Trigger: query 4a returns any row. Fix: the claim
   in `docs/design/terminal-claim-and-abort-marker.md` (needs an approved migration).
2. **Moves are acknowledged before they are durable.** A crash can lose the last move. Trigger: reports of a move
   "undoing" after a reconnect, or repeated degraded-save logs.
3. **A rated room in progress that nobody returns to after a restart is never resolved.** Trigger: query 4c returns
   rows older than a day on rated rooms.
4. **An aborted matchmaking room can come back after a restart** if the best-effort row delete failed. Only the
   in-memory tombstone protects it today. Trigger: a "cancelled" match reappearing, or query 4b rows. Fix: the abort
   marker in the same design doc.
5. **A distributed flood of auth checks could delay reconnects.** Single-flight, a concurrency cap and a 429 cool-down
   limit the damage. Trigger: spikes in `auth_unavailable` logs.
6. **Half-open or ghost matchmaking entries.** Trigger: queue sizes that do not match the connected players.
7. **Security posture workflow fails weekly** (since late September): `review_completion_jobs.user_id` is
   `ON DELETE SET NULL`, the check wants `CASCADE` or an allow-list entry. Fix needs an approved migration or an
   allow-list entry with a reason. It is not a multiplayer defect.

8. **Rated Play vs Fritz and Ghost: server authority is being added in slices** (`docs/design/rated-bot-authority.md`).
   Slice 1 (2026-12-23) adds `RATED_BOT_POLICY_REPLAY` (default off; `observe` before `enforce`). Do not enforce until
   the design's ordering condition holds. Operational counts are the aggregated `[rated-bot-policy] summary` log lines (one per 10 minutes or 200 games, by tier, plus a few samples).

## 3. Release and rollback

- Merging to `main` auto-deploys the server on Render and the client on Vercel. A "Smoke Test: Production" workflow
  runs after each push.
- Confirm a release: `https://racehorse.onrender.com/healthz`, `/ready` and `/health` return 200 and report the new
  commit in `release`. Then check the site (`https://playracehorse.com/`) and that the daily endpoints answer
  (`/api/daily-fritz/today` returns 401 when unauthenticated, as the smoke test expects; `/api/puzzle-rush/today` 200).
- Rollback: Render dashboard rollback to the previous deploy, and promote the previous deployment in the Vercel project
  `racehorsedoms`. Migrations are **forward-only**: never plan a rollback that depends on dropping a column or table.
- A new migration goes through its own PR, dev database first, with the new code behind a flag that defaults off.
- Never edit `client/bundle-ratchet-baseline.json`. Make the code smaller instead.
- Old and new server processes overlap during a deploy; any change to shared persistence must be safe in both.

## 4. Health queries (`docs/ops/multiplayer-health-queries.sql`)

Read-only `SELECT`s for the Supabase SQL editor. They were written from the migrations and had not been run when
merged, so sanity-check each first result.

- **4a** mismatched `ranked_games` pairs: zero rows is healthy. Any row is a split outcome to investigate.
- **4b** `matchmaking_matches` still `in_progress` after an hour: a few from a restart are normal; a growing list means
  abandon writes are failing. Cross-check the room code in 4c.
- **4c** saved rooms `playing` / `hand_over` untouched for 24 h: stale saved games. Rated ones are risk 3.
- **4d** abandoned per day: watch for a jump right after a deploy.

## 5. Two-device playtest checklist

Use two real devices or two browser profiles on two accounts.

1. Quick Match: both players are offered, both seat, play a full game; ratings change once, equally and oppositely.
2. One player declines the offer: the other returns to searching and is not left on a dead screen.
3. One player lets the 30 s seat deadline pass: the other sees "Match cancelled", nothing is recorded.
4. Cancel a search while an offer is arriving, and reconnect mid-search.
5. Private room: create, join by code, play, rematch.
6. Drop one device's network mid-hand for 10 s and for 60 s; it resumes at the same state, no duplicate moves.
7. Leave mid-match on a rated game: the opponent is credited the win once.
8. Sign out and back in during a search; refresh the tab mid-match.
9. Check the health queries afterwards (4a and 4b should stay empty).

## 6. Plans and cost notes (details in `docs/ops/hosting-cost-plan.md`)

- Render: the server stays on the free plan (owner ruling; no paid upgrade before the SPEND GATE). The free tier sleeps, so a `/ping` monitor
  keeps it awake. Confirm the current plan in the Render dashboard before relying on always-on behaviour. Tournament state: section 8.
- Supabase: the audits found no backup/restore playbook. Whether automated backups exist **has not been verified**
  (needs the dashboard: Database, Backups). Free projects normally have none; daily backups need a paid plan, and
  point-in-time recovery is a paid add-on. A scheduled `pg_dump` is the free fallback (pattern in
  `docs/ops/dev-supabase-project.md`).
- The dev Supabase project is separate. Production data and credentials are never used by agents or tests.
- Vercel is on Hobby (non-commercial); the upgrade is item C1 in the cost plan.

## 7. Known quirks

- **Bundle headroom is thin.** CI builds with a 40-character `VITE_APP_VERSION`, which inflates the `index` chunk.
  Reproduce CI locally with a 40-hex version plus the inert `VITE_LEGAL_*` values from `ci.yml`
  (`VITE_LEGAL_LEGAL_ENTITY_NAME`, `..._SUPPORT_EMAIL`, `..._MINIMUM_AGE`, `..._POLICY_EFFECTIVE_DATE`,
  `..._POSTHOG_LOCATION`), then run `node scripts/checkBundleRatchet.mjs`. The limit is baseline + 1000 B per chunk
  and for the total. Lazy-loading candidates found: journey chapters 2 to 6 data, `MultiplayerGameShell`.
- **CI version string trap:** a build that passes locally without the 40-char version can still fail CI.
- **Flaky camera spec:** `board-camera-ends.spec.ts` measured 30.23 px against a limit of 30 once; it passed on rerun.
  Other known flakes: `mid-match-scrubber.spec.ts:66`, `journey-premium-open-end-discipline.spec.ts:105`. Rerun, do
  not debug, unless it fails twice.
- **Local-only failure:** `reviewBoundedExactFlag.test.ts` fails on unchanged `main` locally and passes in CI.
- **Vercel projects:** `racehorsedoms` is production (`playracehorse.com`, `www`). `racehorsedominoes` has no domain,
  its last production deploy is months old, and it only builds previews. Both show up as PR checks.
- Run `vitest` from `client/` and `server/`, not the repo root. Use `tsc -b` for the client typecheck.
- Worktrees: never run `npm install` in one. `.claude/worktrees/node_modules` is a symlink to
  `.claude/worktrees/_shared/node_modules` (a copy-on-write clone of the main checkout's install, lockfile and react-dom
  / vitest versions verified identical). Do not delete `_shared`, and check shared symlinks and dist folders before
  removing any worktree: removing the worktree the link pointed at once broke every other worktree.
- Workspace packages: `@racehorse/*` resolve through `_shared/node_modules` to `_shared/packages/*`, not to a worktree's
  own `packages/`. `packages/*/dist` is gitignored. It is built by `npm run build -w @racehorse/game-core` and
  `npm run build -w @racehorse/review-engine` (`tsc -p tsconfig.build.json`, the same steps CI runs); `match-protocol`
  and `capacitor-keychain-storage` have no dist. A fresh worktree needs no build for typechecks or tests: copy
  `_shared/packages/*/dist` in if a tool wants a local one, and if `packages/` sources change, rebuild those two in
  `_shared/packages` (or ask) so every worktree sees the change.
- Disk gates: 3 GiB for a sprint, 1.5 GiB before a build, one build at a time.
- Merge `origin/main` into stacked branches; never rebase or force-push shared branches (squash merges).

## Idle forfeit, rated Quick Match (2026-12-17)

A connected player to move who makes no move is warned at 2:00 (`idle:warning` to the room, shown as a countdown banner to that
player only) and forfeits at 3:00 through the existing forfeit path (reason `missed_turns`, a standard rated loss, the same
stale-writer guard). Server clock only; nothing plays a move for the idle player. Quick Match rooms with two human account seats
only: never private, guest, bot, ghost or tournament rooms, and never for a disconnected seat (the disconnect grace owns that). Any
move or a reconnect restarts the server clock. Code: `server/src/multiplayer/idleForfeitClock.ts`, `client/src/match/IdleForfeitBanner.tsx`;
tests: `idleForfeit.test.ts`, `idleForfeitClock.test.ts`, `IdleForfeitBanner.test.tsx`, playtest scenario 11.

**Kill switch:** `IDLE_FORFEIT_ENABLED` (server env, on unless exactly `false`). Setting it to `false` stops warnings and forfeits
immediately, including for a turn already being timed (the timers still fire, find the switch off and do nothing). A failed apply
(live-session ownership unproven, store down) is retried 3 times, 30 s apart.

**Known limitation, reconnect reset (client banner).** The server restarts the idle clock when the idle player reconnects, but it
does not tell the client. The banner clears when the next game state is applied on the client (a move, or the state sent after
a reconnect) or when its own countdown runs out, whichever comes first. If a reconnect does not deliver a fresh state before the
banner's countdown ends, the banner can show a stale countdown for up to the rest of that minute, even though the server has
already restarted the clock (the server is right; the banner is only a display). Also: the warning event is sent once at 2:00 and
is not replayed to a client that attaches after it, so a player who reconnects between 2:00 and 3:00 sees no banner (the clock
they are on was restarted at the reconnect, so they have a full 3:00).


## `matches` trust tiers (2026-12-23, lane L3, flag `MATCHES_TRUST_MODE`)

Properties targeted: competitive surfaces count only server-written `matches` rows; client-supplied metadata is restricted to an allowlist; rows are written only by the server. The last one holds only after the two draft migrations are applied (they are not applied; owner applies). Rows from the `/api/stats/record-match` route are tiered `self_reported`. Default `observe` changes nothing and logs one aggregated summary line per 5 minutes. In `enforce`, client metadata is restricted on write and the competitive reads (per-mode and weekly boards, friends board, public profile record and recent games, rivals, the streak next to a rating) count only server-written rows. Under `enforce`, registered-vs-guest games, and bot and practice entries in public recent games, drop out of those surfaces, and the per-mode bot board counts nothing until lane L1 writes server rows. Owner order: pre-check, close-insert migration, trust-tier migration, observe window, then `enforce`. Rollback: set `MATCHES_TRUST_MODE=off` or `observe` and restart; no data changes. Audit: `docs/audits/matches-trust-audit-2026-12-23.md`; design, runbook and slices: `docs/design/matches-trust-tier-2026-12-23.md`.

## Admin gate, rated spectator delay, deletion step-up (2026-12-24, lane L5)

Design, flags, rollback and owner steps: `docs/design/l5-admin-spectator-deletion.md`. Operator routes share one gate with a step-up token for
destructive actions (`ADMIN_STEPUP_MODE`, default observe) and audit lines. Spectators of a rated (non-private) room see the game
`SPECTATOR_RATED_DELAY_MS` behind (default 60 s, 0 = off) and `room:spectate` needs a verified account id (`SPECTATE_ROOM_VERIFIED_MODE`, default enforce).
Account deletion checks for a recent sign-in, throttles (when enforcing) and writes a PII-free audit line (`ACCOUNT_DELETE_REAUTH_MODE`, default observe).

## 8. Tournaments: current state (reconciled 2026-12-26; the one place other docs point to)

| Item | State | Source |
|---|---|---|
| Server `TOURNAMENTS_ENABLED` | Observed `true` on production on 2026-12-26 by the lead (read-only check of the public events list: 5 events seeded, first starts 2026-12-26T23:00Z). **Owner ruling 2026-12-26 (intent recorded):** tournaments stay dark until after launch, so the owner will set `TOURNAMENTS_ENABLED=false` on Render and redeploy (owner action, not yet done by us; the flag value must be confirmed by the owner after the flip, and `/health` must show tournaments off). Only the exact value `true` turns it on (`server/src/scheduledTournament/tournamentsFeature.ts`). | public `/api/tournaments/upcoming`; code |
| Client `VITE_ENABLE_TOURNAMENTS` | Off (dark): the iOS app has no Tournament tab and no entry point; the website lists a plain Tournament tab (no badge, no "soon" wording) in its two bottom mode bars (not the top nav), which opens a hub saying "Tournaments are not running right now". A direct route says the same in both. The iOS build is also off and the store text must not mention tournaments. | `docs/LAUNCH_V1.md` section 1 and R9 |
| Event times | 6 pm and 9 pm Eastern every day, all year (America/New_York, so the UTC instant shifts at the daylight-saving change, first on 2027-03-14). Built by the M4 migration; the Los Angeles times (13:00, 18:00, 21:00) in `docs/tournament-v2-design.md` were a Phase 0 default and are superseded. | `supabase/migrations/2026-10-31_tournament_live_event_times_eastern.sql` |
| Hosting | Free Render plan, kept awake by a `/ping` monitor, with a manual pre-warm before each event. Owner ruling: stay on free Render; no paid plan before the SPEND GATE (code best and product marketing-ready). | `docs/LEAD_STATE.md` rulings 2026-12-24; `docs/OWNER_ACTIONS.md` |
| `FRITZ_CUP_ENABLED` | Not observed. Owner to confirm. | none |
| Whether anyone can reach the events | With the client dark there is no in-app way to register; the server flag alone makes the schedule and API live. Intended state is dark until post-launch (owner ruling 2026-12-26), which is why the server flag is to be turned off. | `docs/ops/tournament-launch/README.md` stage table |

Documents that describe tournaments as "off in production", "paused", or recommend a paid always-on plan carry a pointer to this section.

## Guest sessions are unranked (2027-01-01, Tier C)

Guest sessions are unranked everywhere. No flag; the rollback is a revert, with guest sign-in off first. Whether a seat in a private room is
rated is fixed when its game starts: a seat taken by a guest or by a signed-out player stays unrated for the life of that room, rematches
included, also if that player signs in partway (new for signed-out players, who were rated after signing in and rejoining). Someone who signs in
partway keeps their seat and, once they have rejoined with the account, can reconnect to it. An upgraded player counts as an account in any new room. Upgrading in the lobby without
rejoining leaves the first game unrated.

Returning to a seat (2027-01-02): a guest can return to their own seat after a drop and after a server restart, also after upgrading to an
account. The server keeps the guest session's verified id only to match the seat; it is never the seat's account. The unranked mark and that
id are stored with the live room's roster (no migration). A stored seat of a running private game with no account id is restored unranked,
marked or not. A player who stays signed out can still return with
their reconnect token. Someone who started signed out and then signed in returns after a restart once they had rejoined with the account. Kill switch
`PRIVATE_SEAT_RETURN_ENABLED=false` turns the return off (unranked mark unaffected); rollback is a revert, with guest sign-in off first.

Limits: a private room still in its lobby cannot be resumed after a restart, for anyone. Follow-ups before guest play is switched on: tell
both players before the game that it is unranked; rejoin by itself after a lobby upgrade.
