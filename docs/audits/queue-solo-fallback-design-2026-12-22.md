# Queue plus solo Fritz at the same time: design and risks (2026-12-22)

Status: not built. Quick Match already offers "Play Fritz instead (unrated)" (`docs/quick-match-fritz-backfill-implementation.md`), which **leaves the queue first**, then starts the
unrated practice game. The owner decided "no background search" there. This note records what the keep-searching variant would take.

## Why it cannot ship as a client-only presentation change

- `useMatchmaking` is owned by `MatchmakingScreen`; its unmount cleanup leaves the queue (and declines a live offer). Opening the Fritz game replaces the screen, so the queue ends.
- Keeping the search alive means lifting queue state and the `queue:*` handlers above the route (into `App.tsx` / `client/src/multiplayer/`), which is the socket lifecycle code the
  client rules mark as do-not-restructure.
- The bot game and a queue offer would share one screen: a match found mid-hand needs an interrupt that abandons the practice game, and `MatchFoundOverlay` plus the room auto-join
  (`onAutoJoinRoom`) are mounted by the Quick Match route, not by the bot route.

## Shape if the owner wants it

1. A small queue store above the routes (state, `searchStartedAtMs`, offer), fed by the existing registrar; `MatchmakingScreen` reads it instead of owning it.
2. A global match-found host that works on any route: pauses and abandons the practice game with no result write (practice already counts nowhere), then navigates once.
3. Leave the queue on sign-out, socket loss beyond the reconnect grace, and when the practice game is left for Home.
4. Kill switch: a build-time flag next to `VITE_ENABLE_QUICKMATCH_FRITZ_OFFER`.

## Risks

- Double navigation or a stuck overlay when an offer arrives during a game-over card, a rematch, or the 30 s seat deadline.
- An accepted offer must never be declined by an unmount: the existing "markEntering" hand-off covers only the screen-owned case.
- A player stuck in the queue while deep in a hand wastes the other player's time if they stop responding: the seat deadline would run against someone playing Fritz.
- Needs a real two-device pass; none exists for this variant.

## What shipped instead

The wait screen shows the real search windows from `pairing.ts` (the old track showed invented numbers) and the offer sheet says plainly that starting leaves the queue.
