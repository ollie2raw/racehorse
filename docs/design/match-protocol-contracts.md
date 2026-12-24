# Match protocol contracts (roadmap L8, part 1)

Status: structure only. Tier A/B (types, a test, docs). No runtime behaviour, rule, rating or persistence change.

## Decision

The socket protocol is not one package. Four things exist, in different states:

| Piece | Where | State |
|---|---|---|
| Room action payload, Daily Fritz and Daily Puzzle DTOs | `packages/game-core/src/dtoContracts.ts` | Real shared source. Server `rooms.ts`, `dailyPuzzle.ts`, `dailyFritz.ts` and the app re-export it; `server/src/contractsDriftTypes.ts` asserts equality at build time. Kept. |
| Wire protocol version | `packages/game-core/src/protocolVersion.ts` | Real shared source; `match-protocol` re-exports it for the app. Kept. |
| Spectator DTOs | were declared twice: `packages/match-protocol/src/spectator.ts` (app) and local copies in `server/src/spectator/spectatorRegistry.ts` | The server did not import `@racehorse/match-protocol`, and its copy was wider (`publicMoveFeed` was `Array<Record<string, unknown>>`). Fixed here (decision (a): wire both sides to one type). |
| Local match kernel commands, events, lifecycle (`MatchCommand`, `MatchDomainEvent`, `HandLifecyclePhase`) | `packages/match-protocol/src/{commands,events,lifecycle}.ts` | Client-only in-process types (app importers only, no server importer). Not a socket protocol. Left in place; the package name overstates it. |

The package is not dead (17 app import sites) and is not the socket protocol. Nothing is deleted.

## What changed

1. The spectator DTO types and a type-only event map (`SpectatorClientToServerEvents`, `SpectatorServerToClientEvents`, ack envelopes) now live in
   `packages/game-core/src/spectatorContracts.ts` (no runtime exports). `@racehorse/match-protocol` re-exports them, so app imports are unchanged.
2. The server imports the same types from `@racehorse/game-core` and no longer declares them.
3. `server/src/spectator/spectatorEventNames.ts` lists the 12 spectator event names and is compiled by `npm run build --prefix server`
   (the server build excludes `*.test.ts`). It fails to compile when the list and the shared map differ.
4. `server/src/spectator/spectatorEventContract.test.ts` scans the server handlers and the two app screens and fails on an event name outside the map, or a declared event with no handler or emitter.
5. `LiveNowScreen.tsx` uses the shared ack types instead of inline ones (type-only).

Failing first: with the shared types added and the server still on its local copy, the server build failed with
`TS2344 ... Types of property 'publicMoveFeed' are incompatible`. Removing one key from the shared map fails `spectatorEventNames.ts` with `TS2344: Type 'false' does not satisfy the constraint 'true'`.

## Scope of the contract

The contract is event names plus DTO shapes. It is not applied to the handler signatures: the server handlers still take `payload: unknown` and validate at runtime, and the app still casts inbound payloads. Typing the handlers is a separate slice.

The contract test reads a fixed list of files (the server registry and two app screens); a new spectator emitter or handler in another file needs that list extended.

## Findings left for the owner (no runtime changed)

* `DailyFritzBroadcastStart` and `DailyFritzBroadcastUpdate` in `match-protocol` are unused and describe the snapshot without `schemaVersion`, `sessionId`, `kind` and `spectatorCount`; the real payload (client emit, server guard) carries the full snapshot. The new event map uses the real shape; the two old types are unchanged.
* The server and `match-protocol` spectator validators are to be aligned in a follow-up.
* Every other socket event (rooms, queue, tournament, friends, game) is still a string literal on both sides with no shared map. `client/src/multiplayer/socketEventRegistry.ts` is a client-side ownership list, not a payload contract. Typing the next events is a follow-up slice, one family at a time (suggested order: `room:join` ack, `state:update`, `game:action` ack, `queue:matched`, `hand:ended`).
