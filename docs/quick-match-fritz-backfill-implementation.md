# Quick Match "Play Fritz instead (unrated)": as built

Implements `docs/quick-match-fritz-backfill-design.md` (PR #619) with the owner's decisions: offer after **8 s** when `queue:online` shows nobody else searching (`queued <= 1`),
otherwise **20 s**; all four tiers selectable, default **Standard**; the practice game **counts nowhere**; **no background search**. Behind
`VITE_ENABLE_QUICKMATCH_FRITZ_OFFER` (off in `.env.ios.example`, on in the e2e dev server and the playtest suite).

## What was built

| Piece | File |
|---|---|
| Flag | `client/src/config/quickMatchFritzOffer.ts` |
| Timing rule (pure) and the hook that applies it at 8 s and 20 s | `client/src/matchmaking/fritzOfferTiming.ts`, `useQuickMatchFritzOffer.ts` |
| `countsKnown` and the confirmed leave | `client/src/matchmaking/useMatchmaking.ts` (`leaveForPractice`) |
| Offer button and tier sheet (`Button` and `Modal` primitives) | `client/src/matchmaking/QuickMatchFritzOffer.tsx`, `quickMatchFritzOffer.css`, wired in `MatchmakingScreen.tsx` |
| Late-offer refusal with no screen mounted | `registerMatchmakingSocketHandlers.ts`, `matchmakingSocketTypes.ts`, `App.tsx` (`declineOffer`) |
| Launch and state | `useAppRoutesProps.tsx` (one batched update), `bot/useBotGamePreferences.ts` (`botUnratedPractice`, cleared whenever the bot screen is left), `appRouteTypes.ts` |
| The practice game | `routes/soloPlayRoutes.tsx` (`BotMatchRoute`), `bot/UnratedPracticeChip.tsx`, `bot/unratedPracticeContext.ts`, `bot/BotPostGameCard.tsx` |

## How "unrated" is achieved

The practice launch hands the bot screen **no user** (`userId = null`, and no rating, profile patch or "save this game" prompt): exactly the guest path. The one client call that
registers a Fritz game with the server for rating, `startLocalBotMatch` (`POST /api/bot-matches/local/start`), lives only in `useStandaloneFritzRatingSession` and is
skipped when there is no user, so the server never learns of the game, and a completion for a match that was never registered is a 404 that writes nothing.

## Where it differs from the design (and why)

1. **The search ends after the leave is confirmed, not before.** The design said to end the search first so late offers are declined. Doing so would also decline an offer that
   was already on its way, and make the other player wait for nothing. Instead the search stays `searching` until the server answers `queue:leave`; an offer that arrives meanwhile
   (or an ack of `offered`) **wins** and the practice game does not start. This is what the design's own edge-case table asks for ("take the match").
2. **The no-screen decline fallback is narrower than the design.** It refuses a stray offer only after a *confirmed* leave for practice (a flag set at that moment, cleared when any
   matchmaking screen mounts). With no screen mounted for any other reason, an offer is left alone, because the server re-sends an offer on reconnect and refusing it would decline a
   match the player is already in.
3. **"Search again" is the back action.** Leaving the practice game goes to Quick Match (`setAppMode('multiplayer')`), not Home. There is no separate button.
4. **Rematch inside a practice game stays unrated** (the flag lives until the bot screen is left); the design said "none". Not changed because removing a rematch means touching the
   result card's action set; flagged for the owner.
5. **The two analytics events are not added** (the design called them optional).
6. **Review fix (independent review F1):** `useReviewRuntime` reads the signed-in account from `useAuth()` itself, ignoring the null `userId` prop, so a practice game would still have been saved to the account's
   Games archive (`POST /api/game-records`) and eligible for review persistence. It now reads the practice context and disables record save, review capture, persistence and the post-game review
   (`modules/review/useReviewRuntime.practice.test.tsx`, which fails without the fix). Scenario 12 now watches `game-records`, `game-reviews`, `ranking`, `stats` and `social` too. The tier choice is
   a `role="group"` of `aria-pressed` buttons (it had promised radio keyboard behaviour it did not implement), and a practice launch is skipped if the screen unmounted during the leave wait.
7. **Also counts nowhere:** a practice game never marks the device-local "first regular game" onboarding flag (a context read in `BotPostGameCard`), which the design did not list.

## Evidence

- Unit and integration: offer timing (8 s / 20 s, counts unknown, no flicker, clock from the search start), the leave handshake through the real screen and hook (confirmed leave starts it
  with the chosen tier and after the leave; `offered` ack, an offer mid-wait, no answer twice, an error answer: it does not start), the registrar fallback, the route (no user, no rating
  props, chip, back goes to Quick Match, Journey/guided never treated as practice), the registration **control experiment**, and a scan pinning `startLocalBotMatch` to one caller.
- Server: `ranking/rankedWriteCallers.test.ts` pins the four production call sites of `insertRankedGameIdempotent`; `ghostCompletionUnregisteredMatch.test.ts` proves a completion for an
  unregistered match is a 404 with no ranked game, rating or activity.
- Real server (playtest suite, scenario 12): a lone searcher gets the offer after about 8 s, takes Elite, the labelled game starts, **no request** to a bot-match, ghost or ranking-processing
  route is made, and a second player searching afterwards is **not** paired (no ticket left behind). Scenarios 2, 3, 5 and 6 (quick match, cancel, seat deadline, reconnect during offer) pass.
- Screenshots at 667x375, 844x390 and 932x430: `docs/polish-audit/quick-match-fritz/` (`fo-before-*` is the same screen with the offer flag off).

## Not proven

- A real iPhone, and a real second device. The flag stays off until that pass.
- The bundle cost is **+6.5 kB raw, +2.4 kB gzip** (measured against the base commit), about double the design's estimate of 0.7 to 1.1 kB gzip: most of it is the `MatchmakingScreen` chunk (+4.7 kB raw),
  which now carries the offer, the sheet and the `Modal` primitive. A leaner sheet (no `Modal`) would save roughly 1 kB raw.

## Decision record

- 2026-12-21: the owner accepted the bundle cost (+6.5 kB raw, +2.4 kB gzip, over the 1.5 kB per-PR guideline). The flag stays off until the device pass.
