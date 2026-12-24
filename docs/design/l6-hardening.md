# L6 server hardening bundle (2026-12-24)

Roadmap lane L6. Five small server items, each failing-first, each its own commit group. Tier C (touches grading, persistence-adjacent identity and
realtime payloads), so the owner merges. Nothing here changes a rating rule, a score formula or a game rule. No migration, no SQL, no secret.

## Items, properties, tests

### 1. Puzzle Rush: the server owns the clock

The run start and the completion claim are stamped by the database, and grading compares the whole-run duration with the banked clock and a
per-move floor. The per-puzzle report rows also carry a database-stamped receipt time; this item uses it.

Properties enforced at grading, using the existing invalidation semantics (new reasons only):
- Lower bound (`report_before_possible`, enforced by default): the server receipt time of the report for ordinal k is never earlier than the
  cumulative minimum time for the moves of puzzles 1..k. Network delay only makes a receipt later, so this cannot invalidate an honest run.
- Upper bound (`report_after_clock`, observe by default): the receipt time of ordinal k is not later than the clock available when it arrived:
  base clock plus earlier banked bonuses plus this puzzle's own largest bonus, capped, plus a 20 s per-puzzle grace. In observe mode the ordinal
  and the margin in seconds are logged and nothing else happens; it is evaluated for invalidation only when the owner sets `enforce`.
- A client-supplied time is never read. Rows without a stamp are skipped.

Switches: `RUSH_PER_PUZZLE_CLOCK_ENABLED` (lower bound; default on; exactly `false` turns it off) and `RUSH_PER_PUZZLE_CLOCK_UPPER`
(`off|observe|enforce`; default observe). Rollback: `RUSH_PER_PUZZLE_CLOCK_ENABLED=false` and `RUSH_PER_PUZZLE_CLOCK_UPPER=off` restore whole-run-only
judging. Enforce is turned on only after the observed margins look clean.
Tests: `puzzleRush.test.ts` ("server-stamped per-puzzle clock") and `puzzleRushComplete.clockWiring.test.ts` (the route maps the receipt time and
reads both switches).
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
recipient or after the hand ends, board, the stock and dead tiles as anonymous placeholders, counters). Wire change: `state.config` now carries only the nine game
config fields; room-level extras (Fritz tier, tournament ids, spectatable) no longer reach clients, and no client code reads them (the only client read
of `state.config` is `winningScore`). The pre-game draw payload never carries the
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
cannot label a guest seat as an account. Readers must test `identityKind === 'account'` or call `identityKindOf(userId)`, never `!== 'guest'`: the field is
non-enumerable, so a spread or `structuredClone` of a seat drops it. The older guest-seat test and the match-recording id check now call the shared function (same answers, one
definition). A seat id and an account id are both UUID-shaped; the kind is derived from the account-id check, never from the shape of a seat id.

Scope kept minimal on purpose: the field is optional in the type (every constructor of a seat is stamped by `setRoomRoster`), because making it
required touches many test fixtures and the server type check needs the built game-core. Post-launch: make it required, brand seat ids, and use
`requireAccountUserId` at the rating and stats write entry points. Supabase anonymous sessions have real account ids and are still excluded from boards
by `profiles.is_guest` (`guests/guestEligibility`); they are `account` by shape here.
Tests: `server/src/identity/identityKind.test.ts`. Kill switch: none (derived value, no behaviour change). Rollback: revert.

### 5. Presence and multiplayer-stats gate

Properties: presence answers only for the requester's accepted friends, requires a signed-in socket, is rate limited per account (30 per minute,
`LIMIT_PRESENCE_ONLINE_MAX`) and fails closed when the friend list cannot be read. Friend invites go only to accepted friends, and a non-friend
is answered exactly like an offline player. Match history stays own-only.
Existing UI is safe to enforce: every client caller sends the ids of the signed-in user's friends (friends screen, private lobby friend list,
reachability poll at 15 s). One visible edge: a `presence:online` sent before the socket has identified is answered `auth_required`, so online dots
on a feed can be missing for up to one poll interval (about 15 s) after connect.
Kill switch: `PRESENCE_ONLINE_FRIENDS_ONLY` (default on; exactly `false` restores the old answers; the rate limit stays). Rollback: set it to `false`.
Tests: `registerPresenceHandlers.test.ts`, `registerFriendInviteHandlers.test.ts`.

## Rollout

Single PR, Tier C, merged by the owner. Deploy as usual; no env change is needed (both new switches default to the safe setting).
Watch after deploy: `report_before_possible` invalidations (near zero expected; a spike is a false positive, response
`RUSH_PER_PUZZLE_CLOCK_ENABLED=false`), the observe-mode log lines for the upper bound, and the friends screen online dots.

## Not verified

No production data, no real phone, no two-device socket run. The per-puzzle clock grace was reasoned, not measured on live runs.
