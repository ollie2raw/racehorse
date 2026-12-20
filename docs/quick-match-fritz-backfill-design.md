# Quick Match back-fill: "Play Fritz instead" after about 8 s (nobody else searching) or 20 s

Status: **design, owner decisions recorded (section 11), implementation follows in its own PR.** Written 2026-12-20 against `origin/main`. Everything under "What exists" was read in the code (file named); everything under
"Design" is a proposal. Nothing here changes behaviour.

## 1. Why, and what it is not

Quick Match pairs two humans. With few players online, a lone player (and App Review, which has one device: [app-review-notes.md](ops/app-store-candidate/app-review-notes.md))
can wait the whole 90 s queue and get nothing. The goal: after about **8 s when nobody else is searching, otherwise 20 s**, with no opponent, offer an honest alternative: **"Play Fritz instead"**, as an
**unrated, clearly labelled practice game**, without ever touching a rating.

Not in scope: pairing a human with a bot while pretending it is a person (never), rated games against Fritz from this screen, changing the rated queue, the
rating windows, offers or tickets, or any tournament behaviour.

## 2. What exists today (verified)

| Fact | Where |
|---|---|
| One **ticket** per searching account, states `resolving -> queued -> reserving -> offered -> ended`; an offer exists only in `offered` (a room is reserved, `queue:matched` sent). End reasons include `left`, `declined`, `timeout`, `replaced`, `started` | `server/src/matchmaking/ticketBook.ts` |
| The queue times out at **90 s** (`QUEUE_TIMEOUT_AFTER_MS`); the rating window widens at 30 s, 60 s and 90 s (±100, ±200, ±300, any) | `matchmaking/queueService.ts`, `client/src/matchmaking/MatchmakingScreen.tsx` `RATING_SEGMENTS` |
| A re-queue after a declined offer gets at least 30 s more server-side search time (`requeueTimeoutStartMs`, server only); the **client's** search clock is `searchStartedAtMs`, set in `findMatch` and not reset on re-queue | `queueService.ts:31`, `useMatchmaking.ts` |
| Ticket TTLs: `resolving` 30 s, `reserving` 45 s, offered-but-unseated aborts after `OFFER_SEAT_DEADLINE_MS` = 30 s, after which the opponent is re-queued | `ticketBook.ts` |
| Simulated and bot players are **refused by the queue** (`sim:` ids, `isSim`) | `matchmaking/forbiddenQueuePlayer.ts` |
| The client search states are `idle / searching / matched / timeout`; leaving is `queue:leave` (searching) or `queue:decline` (matched) | `client/src/matchmaking/useMatchmaking.ts` |
| A **"Play Fritz instead"** button already exists, but only on the 90 s timeout screen, and it only navigates to Play vs Fritz setup (`onNavigate('botSetup')`) | `MatchmakingScreen.tsx` (the `mm-timeout-fritz` button) |
| A server room can seat a synthetic bot (`seatSyntheticBotInRoom`), used for scheduled tournament bots | `server/src/multiplayer/botSeating.ts` |
| **Ratings are written by exactly four production call sites of `insertRankedGameIdempotent`** (`git grep` at `origin/main`): `realtime/gameOverPersistence.ts` (live rooms), `multiplayer/ratedForfeitCompletion.ts` (rated forfeits; `multiplayer/roomForfeit.ts` only calls it via `completeRatedForfeit`), `shared/fritzMatchLifecycle.ts` (Fritz abandon or disconnect losses, source `local_fritz_abandon`) and `ghost/service.ts` (**both** ghost completion and Fritz completion: it has `mode: 'fritz'`, source `verified_single_player`, ~lines 1096-1157). Source types: `live_room`, `verified_single_player`, `local_fritz_abandon`, `scheduled_tournament` | `server/src/ranking/rankedGamePayload.ts`, the four files named |
| **A signed-in Play vs Fritz game can be rated.** The client registers it with `POST /api/bot-matches/local/start` (`server/src/http/routes/botMatches.ts`), which creates the verified single-player match row; the completion route (`http/routes/ghost.ts`, ~261-283) answers 404 unless a registered match exists for the `matchId`, and then `ghost/service.ts` writes the ranked game. So the existing Fritz flow is **not** unrated by default | `botMatches.ts`, `ghost.ts`, `ghost/service.ts`, `fritzMatchLifecycle.ts`, `shared/verifiedSinglePlayerMatch.ts` |
| Idle forfeit applies to **rated Quick Match rooms** (`IDLE_FORFEIT_ENABLED`) | `docs/LAUNCH_V1.md` section 0 (D1); a local Fritz game has no room, so it does not apply |
| Guests can play Play vs Fritz without an account | `docs/LAUNCH_V1.md` section 1 |

Two consequences drive the design. (a) The existing Play vs Fritz path can write a rating, so the back-fill must not simply reuse it unchanged. (b) A bot is
never in the queue, so the back-fill is an **exit from the queue**, not a pairing inside it.

## 3. Behaviour (proposal)

1. While `phase === 'searching'` with no offer, the idle panel shows a second action under Cancel: **"Play Fritz instead (unrated)"**, with the line
   "Still no opponent. Practise against Fritz; this game does not change your rating." **When it appears (owner decision):** after **8 s** if the latest
   `queue:online` shows nobody else searching, otherwise after **20 s**. "Nobody else searching" is `queued <= 1`: `queued` is `service.size()`, the pairing
   queue, which already includes this player once they are queued (`server/src/matchmaking/index.ts`, `refreshOnline`), so `1` means only me. The `online` count is
   **not** used (it counts every connected socket, including players on other screens who cannot be matched). The decision is made from the most recent values at each of
   the two moments: at 8 s (`queued <= 1`: show) and at 20 s (show regardless). Once the offer is showing it stays until the player acts or an offer arrives, even if
   someone joins the queue later (no flicker). The clock is the client's `searchStartedAtMs`, so a re-queue after a declined offer does not restart it.
2. Tapping it opens a small **tier choice**: **all four tiers selectable (Rookie, Standard, Elite, Master), default Standard**; 7-tile, to match Quick Match's format; and a **Cancel**.
3. Confirming **leaves the queue first** (`queue:leave`, wait for the ack or a short timeout), then starts a local Play vs Fritz game with an `unrated` flag and
   `origin: 'quick-match'`. The search is **not** kept alive in the background (an offer arriving mid-game would have to interrupt it).
4. The game is labelled **UNRATED PRACTICE** in the HUD, and its result card shows no rating line, no placement and no "ranked" wording. It posts **no activity-feed
   entry**, no streak or daily credit, and is not counted in the Fritz win/loss record. A **"Search again"** action returns to Quick Match.
5. Not shown: in `matched` (an offer exists), to signed-out players (Quick Match needs an account), or when the player has already started a game.

## 4. Edge cases (proposal)

| Situation | Behaviour |
|---|---|
| An offer arrives while the player is choosing a tier | The sheet closes, the normal match-found countdown wins, with a short note "An opponent was found". The tier choice is discarded |
| The player confirms Fritz: the **leave handshake** | The client calls the same `cancel`/`endSearch('idle')` path first (so `onQueueMatched` sees a non-`searching` phase and declines anything that arrives from now on), then emits `queue:leave` and reads its ack (`index.ts:273-281`): `{ ok: true }` or `{ ok: false }` with no error (no ticket: already gone) means **left**, start the game. `{ ok: false, error: 'offered' }` means an offer **already exists**: do **not** start Fritz; send `queue:decline` for that room (the opponent is re-queued) **or**, simpler and kinder, abandon the back-fill and take the match (show the normal countdown). The design chooses **take the match**, because the other player is already waiting |
| No ack within 3 s (flaky but connected socket) | **Do not start the game.** A ticket may still be `queued`, and the player could be matched while practising. Retry `queue:leave` once; if it still fails, show "Couldn't leave the queue. Try again." and stay in the search. Starting Fritz only after a confirmed leave is what keeps the hardened ticket guarantees intact |
| `queue:matched` arrives **after** the practice game has started (the screen is unmounted, so no `useMatchmaking` handler is registered, and the unmount cleanup only declines when `enteringRoomRef` is false) | The leave is confirmed first, so the server has no `queued` ticket to offer; an offer already in flight when the leave was acknowledged is impossible (`offered` is returned instead). As defence in depth the implementation keeps a module-level fallback: when `queue:matched` arrives and no matchmaking delegate is registered, answer `queue:decline` for that room. Cost if it were missed: the opponent waits at most `OFFER_SEAT_DEADLINE_MS` (30 s), then is re-queued; no rating or ticket is harmed |
| The app is backgrounded or the phone locks during the Fritz game | A local game, same as Play vs Fritz today; the queue was left, so no offer can arrive |
| The same account searches on a second device | Existing ticket `replaced` handling: the first device's search ends (`onQueueEnded`: "Searching started on another device or tab") and its offer panel goes with it |
| Connection to the server is lost while the offer is showing | `onDisconnect` already ends the search ("Lost connection to the game server."), so the offer disappears; the player can start practice from Play vs Fritz as today |
| The 90 s timeout screen | Keeps its existing "Search again" and "Play Fritz instead"; the latter gets the same unrated treatment (it is the same action) |
| Idle forfeit | Not applicable: there is no room. It is unaffected for real rated rooms |
| Blocks, rating windows, offers | Untouched: the back-fill only runs after the player has left the queue |
| Rematch / series | None for a practice game |
| No `queue:online` count has been **received** when 8 s is reached | Unknown, so the 20 s rule applies. `useMatchmaking` initialises `queued` to 0 and resets it to 0 on disconnect, and 0 satisfies `queued <= 1`, so the implementation adds an explicit `countsKnown` flag (set by the first `queue:online` ack or event after the socket connects, cleared on disconnect) and the 8 s rule requires it |
| The online counts change while waiting (8 s to 20 s) | The offer is evaluated at 8 s and 20 s only; a late joiner does not hide an offer already showing |

## 5. Server side

**Recommendation: no server change is required for correctness**, because the practice game is the existing local bot match without its server registration:

- The client does not call the verified-match start for an `unrated` game, so no `verified_single_player_matches` row exists; the completion route needs a started
  match, so a stray completion has nothing to attach to.
- No room is created and no ticket is ever `offered`, so `gameOverPersistence`, `roomForfeit` and `ratedForfeitCompletion` (all keyed on live rooms) cannot see it.
- `ghost/service.ts` only handles ghost mode.

Optional, small: two analytics events, `quick_match_fritz_offer_shown` and `quick_match_fritz_offer_accepted` (props: `tier`, `waited_s`), through the existing allow-listed PostHog
events (Product Interaction, already declared). **Rejected alternative B**: seating a server-driven Fritz bot in a reserved room (`seatSyntheticBotInRoom`) so the game
runs in the normal live-match screen. It would reuse the offer and reconnect machinery, but it creates a **room that the rated persistence paths can see**
(`gameOverPersistence` writes ranked games for live rooms), so rating safety would depend on a new "unrated room" exemption in the rated persistence paths. The client-only design has no such surface.

## 6. Client side (touch list, unverified paths flagged)

| Change | Where |
|---|---|
| 8 s / 20 s timers from the search start, offer panel, tier sheet | `client/src/matchmaking/MatchmakingScreen.tsx`, a small new component beside it (`QuickMatchFritzOffer.tsx`) and `useMatchmaking.ts` for the search start time, the latest `queue:online` counts (already received there) and a leave-then-callback helper |
| Tier list | a tiny shared constant (labels and ids only); **do not import `DIFFICULTIES` from `bot/PlayVsFritz.tsx`**, which would pull that whole screen into the multiplayer chunk |
| `unrated` and `origin` on the bot match launch | the bot-match launch config and `BotMatchScreen` (exact files to be located first; the decision point is the client call to `POST /api/bot-matches/local/start`, which is what registers a signed-in Fritz game for rating) |
| HUD chip and the result card without rating, activity, streak | `bot/BotPostGameCard.tsx` / `PlayVsFritzResultOverlay.tsx` and the HUD (exact files unverified) |
| Behind a client flag `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` (default off in `.env.ios.example` until a device test) | `client/src/config/` (pattern as `guestPlayFeature.ts`) |

Layout: the Quick Match footer has about 28 pt below the button in landscape at 667x375 (`native-landscape.css`: "only ~28px sit below the button"); the offer must reuse the
one-line status pattern (`mm-connect-hint`) and put the tier choice in a sheet, not inline. Use the `<Button>` primitive and tokens (client/CLAUDE.md).

## 7. Ratings-safety argument

The claim: **no rating is written, ever, for a game started from the back-fill.** Why it holds:

1. *No writer is reachable.* Every `insertRankedGameIdempotent` call site (the four in section 2) needs one of: a live room, a rated forfeit of a live room, an abandoned or
   disconnected registered Fritz match, or a registered verified single-player (Fritz or ghost) match completion. The back-fill creates none of them: it leaves the queue, creates no room, and (by the `unrated` flag) does not register a match.
2. *No stale ticket can create a rated game.* The game starts only after a **confirmed** `queue:leave` (an `offered` answer aborts the back-fill instead); the search is ended
   client-side first so any later offer is declined; a module-level fallback declines an offer that arrives with no screen mounted; and an offered ticket whose player
   never seats is aborted at `OFFER_SEAT_DEADLINE_MS` and the opponent is re-queued, not charged. None of these paths can write a rating (the opponent's game never starts).
3. *A forged completion has nothing to complete.* The completion route answers 404 unless `getVerifiedSinglePlayerMatch(matchId)` finds a row, and only `POST /api/bot-matches/local/start` creates one; the unrated launch never calls it.
4. *It is enforced by tests, not by reading* (section 8): the invariant test fails if an unrated launch ever calls the match-start or completion endpoints, and a
   server-level test fails if a game result without a registered match changes `glicko_rating`.
5. *The label cannot lie.* "Unrated" is shown because the game is not registered; there is no separate display flag that could drift from the behaviour.

What would break the argument (and so must be reviewed in the implementation PR): any change that routes an `unrated` launch through the existing verified-match start, and any
new caller of `insertRankedGameIdempotent`.

## 8. Test plan

| Layer | Tests |
|---|---|
| Unit (client) | Offer appears at **8 s** when the latest `queue:online` has `queued <= 1`, at **20 s** otherwise, and not before (fake timers); never at 8 s when `queued` is 2 or more or when no count has arrived; not in `matched`, `idle`, `timeout`, or signed out; cleared on cancel, unmount and offer; a re-queue keeps the original clock |
| Unit (client) | Confirming ends the search and sends `queue:leave` **before** the navigation callback, and navigates only on an ack of `{ ok: true }` or no-ticket; an `offered` ack takes the match instead of starting Fritz; no ack in 3 s retries once, then shows an error and **does not** navigate; a `queue:matched` after leaving is declined; with no delegate registered (screen unmounted) the module-level fallback declines |
| Unit (client) | The bot launch with `unrated` does not call the verified-match start (spy on the API module); the result card has no rating or ranked wording; no activity write |
| Invariant | A test (like `checkArchitectureInvariants`) that the only production callers of `insertRankedGameIdempotent` are the four files named in section 2, so a fifth is a visible change; and that the `unrated` launch path contains no call to `bot-matches/local/start` |
| Server | The completion route for a `matchId` that was never registered answers 404 and writes no ranked game (route test with the store mocked, existing pattern) |
| E2E (Playwright, native shell, 667x375 / 844x390 / 932x430) | With the socket held open (as in `failure-states.spec.ts`), `queue:online` stubbed to `queued: 1` and `page.clock` advanced 8 s (and with `queued: 3`, advanced 20 s): the offer is visible and tappable (not clipped), the tier sheet fits, starting the game shows UNRATED PRACTICE, and **no request** to the match-start route is made; `/api/ranking/profile` is unchanged before and after |
| E2E two players | A real pair is still matched at 15 s and the offer never shows; an offer arriving at 19.5 s while the sheet is open takes over |
| Accessibility | The offer is a button with a clear name; the sheet traps focus and restores it; the label is text, not colour |

## 9. Cost

Estimates, not measurements: client JS about **+0.7 to 1.1 kB gzip** (offer component, tier sheet, unrated flag handling in the bot screens, two analytics events), no new
dependency, no server bytes, no CSS ratchet impact if it reuses existing classes (one or two new rules, no `!important`). The bundle ratchet tolerates 1.0 kB of growth per build, so a change of this size will usually need a labelled `BASELINE:` commit, as polish batch 3 did.

## 10. Rollout and privacy

- Flag off in the first TestFlight; turn it on after a two-device pass (one player waiting, nobody online) on a real phone.
- **No new App Privacy data**: the two events are Product Interaction, already declared; no new identifier.
- **App Review:** this is also the answer to "a reviewer alone cannot test multiplayer": the reviewer reaches a playable game from Quick Match in about 20 s. Add one line to the review notes when it ships.

## 11. Decisions (owner, 2026-12-20)

1. **Timing:** offer after about **8 s** when `queue:online` shows nobody else searching (`queued <= 1`), otherwise after **20 s**.
2. **Tiers:** all four selectable (Rookie, Standard, Elite, Master); **default Standard**.
3. **The practice game counts nowhere:** no rating, no streak or daily credit, no activity feed, not in the Fritz win/loss record.
4. **No background search:** starting the practice game leaves the queue.

## 12. Not verified

The exact files that launch a local bot match and decide whether it registers with the server; the exact copy of the existing timeout screen's Fritz button beyond what is quoted;
the bundle cost (estimated); that the offered-ticket deadline behaves as described under a client that leaves at the same instant (covered by the existing re-queue tests,
to be extended in implementation).
