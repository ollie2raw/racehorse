# L6 server hardening bundle (2026-12-24)

Roadmap lane L6. Five small server items, each failing-first, each its own commit group. Tier C (touches grading, persistence-adjacent identity and
realtime payloads), so the owner merges. Nothing here changes a rating rule, a score formula or a game rule. No migration, no SQL, no secret.

## Items, properties, tests

### 1. Puzzle Rush: the server owns the clock

Before: the run start (`started_at`) and the completion claim (`completion_claimed_at`) are stamped by the database, and grading already compares the
whole-run duration with the banked clock (`run_duration_exceeded`) and a per-move floor (`run_too_fast`). The per-puzzle report rows also carry a
database-stamped receipt time (`client_reported_at`, `default now()`), but nothing read it.

Properties now enforced at grading (existing invalidation semantics, new reasons only):
- The server receipt time of the report for ordinal k is never earlier than the cumulative minimum time for the moves of puzzles 1..k
  (`report_before_possible`). Network delay only makes a receipt later, so this cannot invalidate an honest run, whatever the batching or order.
- The receipt time of ordinal k is not later than the clock that was available when it arrived: base clock plus the bonuses banked by earlier
  puzzles, capped, plus the same grace the whole-run check uses (`report_after_clock`).
- A client-supplied time is never read. Rows without a stamp are skipped.

Tests: `server/src/puzzleRush/puzzleRush.test.ts` ("server-stamped per-puzzle clock", five cases, three failing on the old code).
Kill switch: `RUSH_PER_PUZZLE_CLOCK_ENABLED` (default on; exactly `false` restores whole-run-only judging). Rollback: set it to `false` on Render.
Not changed: score, bonus seconds, solve threshold, leaderboard, official-run rule.

### 2. CSPRNG for codes, ids and live deals

Changed: room codes (alphabet and length kept: 5 characters of `ABCDEFGHJKLMNPQRSTUVWXYZ23456789`), matchmaking room codes (`MM` plus 5 of `0-9A-Z`),
tournament codes and ids, the live random deck and the multiplayer pre-game draw shuffle. They now come from `server/src/security/secureRandom.ts`
(`crypto.randomInt` and `crypto.randomBytes`, bias-free). The old matchmaking and tournament codes were variable length and unevenly distributed;
they are now fixed length and uniform.

Deliberately unchanged: seeded randomness (stored deal seeds, the Daily Fritz verifier, tests, replays), Fritz thinking-time jitter, retry jitter,
the pool shuffle for Puzzle Rush (not security relevant), emote event ids.

Tests: `server/src/security/secureRandom.test.ts` (range, coverage, alphabet, no use of the weak generator, and a source scan that the five files no
longer reference it). Tests that pinned a deal through the weak generator now pin it through `multiplayer/dealRandom.ts`
(`setDealRandomSourceForTests`), which production never calls.
Kill switch: none. This is not a behaviour change a player can see, and a switch back to the weak generator would be the wrong rollback. Rollback is
reverting the commit.

### 3. Allowlist state masking

`maskStateForRecipient` used to copy the whole server state and then blank hands and the stock. A field added to the server state later would have
reached every client by default. It now builds the payload from a list of public fields (config fields, players with id, score and a hand only for the
recipient or after the hand ends, board, the stock and dead tiles as anonymous placeholders, counters). The pre-game draw payload never carries the
remaining deck (it was always null in practice; it is now null by construction).

Tests: `server/src/multiplayer/payloadMasking.allowlist.test.ts`: for a seat, the other seat, a spectator and an unknown seat, with poisoned server
state (extra top-level, nested, array and per-player fields), a recursive scan asserts no forbidden key appears at any depth, no other seat's tile
appears anywhere in the serialised payload, the stock is anonymous, and every public field the client needs is still there. Failing on the old code
for the poisoned cases and the pre-game remaining deck.
Kill switch: none (a fail-closed change to what is sent; the existing hand-masking suite is unchanged and green). Rollback: revert.
Open: the board object is passed through by reference (it is public by design); a deep allowlist of board fields is post-launch.

### 4. Identity kind (guest or account)

`server/src/identity/identityKind.ts`: `IdentityKind`, `identityKindOf`, `isAccountUserId`, a branded `AccountUserId` and `requireAccountUserId`
(throws `GuestIdentityError`). Roster entries (`RoomPlayer`) get `identityKind`, stamped from the user id every time the roster is stored, so a caller
cannot label a guest seat as an account. The older guest-seat test and the match-recording id check now call the shared function (same answers, one
definition). A seat id and an account id are both UUID-shaped; the kind is derived from the account-id check, never from the shape of a seat id.

Scope kept minimal on purpose: the field is optional in the type (every constructor of a seat is stamped by `setRoomRoster`), because making it
required touches many test fixtures and the server type check needs the built game-core. Post-launch: make it required, brand seat ids, and use
`requireAccountUserId` at the rating and stats write entry points. Supabase anonymous sessions have real account ids and are still excluded from boards
by `profiles.is_guest` (`guests/guestEligibility`); they are `account` by shape here.
Tests: `server/src/identity/identityKind.test.ts`. Kill switch: none (derived value, no behaviour change). Rollback: revert.

### 5. Presence oracle and multiplayer-stats gate

Found: the `presence:online` socket event answered any socket, signed in or not, for up to 200 arbitrary ids per call under only the default
600 per minute limit; and `friend:invite` answered `recipient_unreachable` only for an offline recipient, so any room member could tell whether any
account id was online.
Now: `presence:online` needs an identified socket, answers only for that account's accepted friends (others are simply absent from the answer), is
limited to 30 per minute per account across sockets (`LIMIT_PRESENCE_ONLINE_MAX`), and fails closed when the friend list cannot be read.
`friend:invite` requires an accepted friendship and answers a non-friend exactly like an offline player.
Existing UI is safe to enforce: every client caller sends the ids of the signed-in user's friends (friends screen, private lobby friend list,
reachability poll at 15 s). Kill switch: `PRESENCE_ONLINE_FRIENDS_ONLY` (default on; exactly `false` restores the old unscoped answers; the rate limit
stays). Rollback: set it to `false` on Render.
Public ratings: `GET /api/ranking/profile/:userId` and `/api/ghost/profile/:userId` return the public rating card (rating, games played, rank, streak)
for a registered id; there is no private-profile setting in the product today, so these stay public and need a UUID, which is not enumerable. Match
history (`/api/ranking/history/:userId`) is already own-only. `/api/mp-stats` returns only process counters.
Tests: `registerPresenceHandlers.test.ts`, `registerFriendInviteHandlers.test.ts`.

## Rollout

Single PR, Tier C, merged by the owner. Deploy as usual; no env change is needed (both new switches default to the safe setting).
Watch after deploy: Sentry for `report_after_clock` or `report_before_possible` invalidations (the rate should be near zero; a spike means a false
positive and the response is `RUSH_PER_PUZZLE_CLOCK_ENABLED=false`), and the friends screen online dots.

## Not verified

No production data, no real phone, no two-device socket run. The per-puzzle clock grace was reasoned, not measured on live runs.
