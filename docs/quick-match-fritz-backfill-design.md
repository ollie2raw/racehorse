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
| A re-queue after a declined offer keeps the original wait (`requeueTimeoutStartMs`), so a retry never resets the clock | `queueService.ts:31` |
| Simulated and bot players are **refused by the queue** (`sim:` ids, `isSim`) | `matchmaking/forbiddenQueuePlayer.ts` |
| The client search states are `idle / searching / matched / timeout`; leaving is `queue:leave` (searching) or `queue:decline` (matched) | `client/src/matchmaking/useMatchmaking.ts` |
| A **"Play Fritz instead"** button already exists, but only on the 90 s timeout screen, and it only navigates to Play vs Fritz setup (`onNavigate('botSetup')`) | `MatchmakingScreen.tsx` (the `mm-timeout-fritz` button) |
| A server room can seat a synthetic bot (`seatSyntheticBotInRoom`), used for scheduled tournament bots | `server/src/multiplayer/botSeating.ts` |
| **Ratings are written by exactly these server paths**: `insertRankedGameIdempotent` is called from `realtime/gameOverPersistence.ts` (live rooms), `multiplayer/ratedForfeitCompletion.ts` and `multiplayer/roomForfeit.ts` (rated forfeits), `shared/fritzMatchLifecycle.ts` (Fritz games), `ghost/service.ts` (ghost). Source types: `live_room`, `verified_single_player`, `local_fritz_abandon`, `scheduled_tournament` | `server/src/ranking/rankedGamePayload.ts`, the five files named |
| **A signed-in Play vs Fritz game can be rated** (`verified_single_player`, `local_fritz_abandon`), so the existing Fritz flow is **not** unrated by default | `fritzMatchLifecycle.ts`, `shared/verifiedSinglePlayerMatch.ts` (`mode: 'fritz'`) |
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
   someone joins the queue later (no flicker). The clock is the search's own (`timeoutStartMs`), so a re-queue after a declined offer does not restart it.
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
| The player confirms Fritz at the instant the server sends `queue:matched` | The client has already sent `queue:leave`; a `queue:matched` that still arrives when the client is no longer `searching` (or carries another `searchId`) is already answered with `queue:decline` by the existing guard in `useMatchmaking.onQueueMatched`. The opponent is re-queued with `requeued: true` (existing behaviour), loses nothing |
| `queue:leave` fails or the socket is down | Do not start the game until the leave is acknowledged or 3 s pass; on the timeout start it anyway (the ticket is ended server-side by disconnect or by its own 90 s timeout, and cannot create a match for a player who is elsewhere because a decline or abandonment ends it with reason `declined`/`timeout`) |
| The app is backgrounded or the phone locks during the Fritz game | A local game, same as Play vs Fritz today; the queue was left, so no offer can arrive |
| The same account searches on a second device | Existing ticket `replaced` handling: the first device's search ends (`onQueueEnded`: "Searching started on another device or tab") and its offer panel goes with it |
| Connection to the server is lost while the offer is showing | `onDisconnect` already ends the search ("Lost connection to the game server."), so the offer disappears; the player can start practice from Play vs Fritz as today |
| The 90 s timeout screen | Keeps its existing "Search again" and "Play Fritz instead"; the latter gets the same unrated treatment (it is the same action) |
| Idle forfeit | Not applicable: there is no room. It is unaffected for real rated rooms |
| Blocks, rating windows, offers | Untouched: the back-fill only runs after the player has left the queue |
| Rematch / series | None for a practice game |
| `queue:online` has not arrived yet when 8 s is reached | Treated as unknown, so the 20 s rule applies (never show early on a guess) |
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
(`gameOverPersistence` writes ranked games for live rooms), so rating safety would depend on a new "unrated room" exemption in five code paths. The client-only design has no such surface.

## 6. Client side (touch list, unverified paths flagged)

| Change | Where |
|---|---|
| 8 s / 20 s timers from the search start, offer panel, tier sheet | `client/src/matchmaking/MatchmakingScreen.tsx`, a small new component beside it (`QuickMatchFritzOffer.tsx`) and `useMatchmaking.ts` for the search start time, the latest `queue:online` counts (already received there) and a leave-then-callback helper |
| Tier list | a tiny shared constant (labels and ids only); **do not import `DIFFICULTIES` from `bot/PlayVsFritz.tsx`**, which would pull that whole screen into the multiplayer chunk |
| `unrated` and `origin` on the bot match launch | the bot-match launch config and `BotMatchScreen` (exact files to be located first; this is the one place that decides whether a signed-in Fritz game registers with the server) |
| HUD chip and the result card without rating, activity, streak | `bot/BotPostGameCard.tsx` / `PlayVsFritzResultOverlay.tsx` and the HUD (exact files unverified) |
| Behind a client flag `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` (default off in `.env.ios.example` until a device test) | `client/src/config/` (pattern as `guestPlayFeature.ts`) |

Layout: the Quick Match footer has about 28 pt below the button in landscape at 667x375 (`native-landscape.css`: "only ~28px sit below the button"); the offer must reuse the
one-line status pattern (`mm-connect-hint`) and put the tier choice in a sheet, not inline. Use the `<Button>` primitive and tokens (client/CLAUDE.md).

## 7. Ratings-safety argument

The claim: **no rating is written, ever, for a game started from the back-fill.** Why it holds:

1. *No writer is reachable.* Every `insertRankedGameIdempotent` caller (section 2) needs one of: a live room, a rated forfeit of a live room, a registered verified
   single-player match, or a ghost match. The back-fill creates none of them: it leaves the queue, creates no room, and (by the `unrated` flag) does not register a match.
2. *No stale ticket can create a rated game.* The ticket is ended by `queue:leave` before the game starts; a late offer is declined by the existing guard; an offered
   ticket whose player never seats is aborted at its deadline (`OFFER_SEAT_DEADLINE_MS`) and the opponent is re-queued, not charged.
3. *A forged completion has nothing to complete.* Completion routes look up a started match by id; none exists.
4. *It is enforced by tests, not by reading* (section 8): the invariant test fails if an unrated launch ever calls the match-start or completion endpoints, and a
   server-level test fails if a game result without a registered match changes `glicko_rating`.
5. *The label cannot lie.* "Unrated" is shown because the game is not registered; there is no separate display flag that could drift from the behaviour.

What would break the argument (and so must be reviewed in the implementation PR): any change that routes an `unrated` launch through the existing verified-match start, and any
new caller of `insertRankedGameIdempotent`.

## 8. Test plan

| Layer | Tests |
|---|---|
| Unit (client) | Offer appears at **8 s** when the latest `queue:online` has `queued <= 1`, at **20 s** otherwise, and not before (fake timers); never at 8 s when `queued` is 2 or more or when no count has arrived; not in `matched`, `idle`, `timeout`, or signed out; cleared on cancel, unmount and offer; a re-queue keeps the original clock |
| Unit (client) | Confirming sends `queue:leave` **before** the navigation callback; if the ack never comes, navigates after 3 s; a stale `queue:matched` after leaving is declined, not joined |
| Unit (client) | The bot launch with `unrated` does not call the verified-match start (spy on the API module); the result card has no rating or ranked wording; no activity write |
| Invariant | A test (like `checkArchitectureInvariants`) that the only callers of `insertRankedGameIdempotent` are the five listed files, so a sixth is a visible change |
| Server | A Fritz game result submitted without a registered match leaves `glicko_rating` and `ranked_games` unchanged (existing store-level pattern) |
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
