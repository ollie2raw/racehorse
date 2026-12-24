# Rated bot authority (roadmap L1, INTEGRITY-A)

Status: design plus first slice. Tier C: the owner reads and merges. Nothing in this document is applied by an agent; the one
migration it mentions is drafted only.

This document says what property rated Fritz and Ghost games must have, how the code gets there in slices, and how each slice is
tested. It deliberately describes properties and tests, not ways around them.

## 1. Property

A rated game against a bot is rated only if the server can show that (a) every move was legal from a deal the server alone
generated, and (b) every bot move is one the claimed bot would have chosen. The client must not hold information the real
opponent would not have, and a result is applied at most once.

## 2. Current flow (as found, 2026-12-23, `origin/main` d49e00a2)

| Step | Where | What happens |
|---|---|---|
| Start | `server/src/http/routes/botMatches.ts` `POST /api/bot-matches/local/start`; `server/src/http/routes/ghost.ts` `POST /api/ghost/start` | Server builds a deal snapshot (`createRankedDealSnapshot`, `server/src/ghost/rankedDealAuthority.ts`) from a random server seed and stores it on `verified_single_player_matches.deal_snapshot`. The client chooses `winningScore`, `dealSize`, `matchStarter` (validated to 5..250, 7 or 14, you/bot) and, for Fritz, the tier. |
| Start response | `rankedDealStartPayload` | **Returns the seed and the player's tiles to the client.** |
| Play | client `useStandaloneFritzRatingSession.ts` | The client re-deals from the seed (`createDeterministicDoubleSixDeal`), so it holds the bot's hand and the boneyard order, and runs the bot locally. |
| Bot policy | client `modules/bot-turn/botMoveResolution.ts` | Daily Fritz uses the official policy (`chooseOfficialFritzDecision`, `packages/game-core/src/fritzPolicy.ts`). Standalone rated Fritz uses `chooseBotMove` in `client/src/modules/fritz/botHeuristics.ts` (a different, much larger heuristic with tier styles, seeded lapses and wall-clock search budgets). Ghost uses `resolveGhostMove` (a recorded player style). |
| Submit | `POST /api/ghost/complete` (`ghost.ts`) | Client sends the move log. The server replays it from the stored snapshot (`replayRankedMoveLog`): every move of both seats must be legal, the score comes from the replay (never the submitted score). No snapshot means no rating. |
| Idempotency | `ghostCompletionLock.ts`, `completionHash`, `status` | A per-match lock serialises submissions; a completed match returns the stored result for the identical log and 409 for a different one. |
| Limits | `index.ts`: `express.json` 2 MB, generic `/api` limiter; `isSafeRankedMoveSequence` caps the log at 4000 entries; replay step cap 4000 | There is no submission-specific limiter and a failed replay leaves the match open for another attempt. |

### Gaps this document closes, in order

1. **Hidden information is not hidden.** The seed (hence the bot's hand and the boneyard order) is sent to the client.
2. **Bot moves are not checked.** The replay checks legality only, so a legal line in which the bot plays badly is rated as a win
   against the claimed tier.
3. **No explicit state for a refused submission**, and no per-match bound on repeated failed submissions.

## 3. Findings that shape the plan

* **The oracle problem.** The only server-side bot policy is the official policy used by the Daily Fritz verifier. Standalone rated
  Fritz does not play it: the live bot is the client heuristic. A policy-exact check against the official policy would therefore
  refuse honest standalone games. The check can be written and tested now, but it can only be switched to enforce once the rated
  client plays the policy the server checks (slice 2) or the heuristic is made server-replayable (roadmap L8).
* **The official policy barely separates tiers.** The tier only changes one weight in the official score, so a line played for a
  weaker tier is almost always also a top-scoring play for a stronger one. Policy replay therefore proves "the bot played its
  scoring policy", which stops the weak-but-legal line, but it is not by itself proof of tier strength. Tier fidelity needs the
  server-run bot (slice 3).
* **Ghost has no policy to replay.** The ghost opponent is a recorded style of another player. It cannot be checked by policy;
  only server authority over the deal (slice 3) applies to it.
* **A seedless client needs a server-run bot.** If the client never learns the seed, it cannot hold the bot's hand, so the bot must
  run on the server. That is the end state; it is not a one-PR change (client rated flow, socket/HTTP protocol, resume).

## 4. Target flow

```
POST start        -> server: seed (never returned), snapshot, state=created -> in_progress
                     returns { matchId, yourTiles, boneyardCount, openingMover, version }
POST move         -> server validates the human move from stored state, applies it, runs the bot with the
                     official policy for the tier, returns the new public state (own hand, board, boneyard COUNT,
                     the bot's move). Idempotent on (matchId, moveIndex).
GET  state        -> the same public state, for resume after reconnect.
final move        -> state=submitted -> accepted (rating applied once) or rejected (reason class only)
```

The public state never carries the seed, the bot's hand, or boneyard contents.

### State machine (rated bot game)

`created -> in_progress -> submitted -> accepted | rejected`, plus `abandoned` from `created` or `in_progress`.

* `accepted`, `rejected` and `abandoned` are terminal; a repeat submission returns the stored outcome and changes nothing.
* The existing column values are `started | completed | abandoned`. Mapping: `started` = created or in_progress, `completed` =
  accepted. `rejected` is new and needs a migration (see 7). Until it is applied, rejection is tracked in memory (bounded) and
  the row stays `started`.
* Every transition is made under the existing per-match lock; the rating write keeps its existing idempotent insert.

### API shape (slice 3)

Versioned under `/api/rated-bot/*`; the old `/api/ghost/*` and `/api/bot-matches/local/*` routes keep working for clients that
send the old protocol (see 8). Responses never contain `seed`.

## 5. Slices

| Slice | Content | Size | Status |
|---|---|---|---|
| 1 | Design; forge tests; policy replay of bot moves behind `RATED_BOT_POLICY_REPLAY` (`off` / `observe` / `enforce`, default `off`); bounded repeated-failure cap per match; counters | S | this PR |
| 2 | Rated standalone Fritz client plays the official policy (flagged) so enforce can be switched on; `observe` data from slice 1 decides the date. Changes bot play for rated games: needs an owner/product ruling | M | not started |
| 3 | Server-run bot and public-state protocol; seed removed from start responses; resume from server state; version gating | L | not started |
| 4 | Ghost: server-held profile style, server-run | L | not started |

## 6. Slice 1 behaviour

* `RATED_BOT_POLICY_REPLAY` (registered in `server/src/envSchema.ts`): `off` (default) behaves exactly as before; `observe`
  replays bot moves against the official policy for the session tier, writes a structured log line and increments in-process
  counters for would-refuse games, and rates as before; `enforce` refuses a game (409, no rating, match stays open) when a bot move
  deviates from a top-scoring official play.
* The tier is derived from the session's Fritz opponent id (the same id that selects the Glicko opponent), never from anything the
  client submits at completion.
* Only Fritz sessions are checked. Ghost sessions and Daily Fritz are untouched; the Daily verifier is unchanged.
* In `observe` and `enforce`, at most 5 refused submissions are replayed per match (bounded in-memory map); after that the route
  answers 409 without replaying.
* No rating constant, delta or eligibility rule changes.

## 7. Migration needs (draft only, owner applies)

Slice 1 needs no migration. Slice 3 needs a `rejected` status and a place for the server-held move list. The SQL is kept here as text
(like `terminal-claim-and-abort-marker.md`) and is deliberately not under `supabase/migrations/`, which the verify scripts glob.
**Owner applies; no agent has run it.**

```sql
-- apply
alter table public.verified_single_player_matches drop constraint if exists verified_single_player_matches_status_check;
alter table public.verified_single_player_matches
  add constraint verified_single_player_matches_status_check
  check (status in ('started', 'completed', 'abandoned', 'rejected'));
alter table public.verified_single_player_matches add column if not exists public_moves jsonb null;
-- rollback (only after no row has status 'rejected', otherwise first update those rows)
alter table public.verified_single_player_matches drop column if exists public_moves;
alter table public.verified_single_player_matches drop constraint if exists verified_single_player_matches_status_check;
alter table public.verified_single_player_matches
  add constraint verified_single_player_matches_status_check check (status in ('started', 'completed', 'abandoned'));
```

The server must tolerate both schemas (old and new processes overlap during a deploy), as `persistentDealSnapshotColumnAvailable`
already does for `deal_snapshot`.

## 8. Compatibility, rollout, rollback

* In-flight games: a game started before deploy has a snapshot and completes through the old route. Slice 1 changes nothing for
  `off`. In `enforce`, an in-flight game from a client that plays the live heuristic would be refused: do not enforce until slice 2.
* Old clients: the start response keeps `seed` until slice 3; slice 3 adds a protocol version in the request, the server answers
  old versions with the old payload while `RATED_BOT_LEGACY_CLIENTS` allows it, then 426.
* Rollout: deploy with `off`; owner sets `observe`; read would-refuse counts per tier for a week; ship slice 2; owner sets
  `enforce` after reviewing the counts.
* Rollback: set `RATED_BOT_POLICY_REPLAY=off` (or unset it) on the server; no data to undo, no migration.

## 9. What is not solved

* A client that plays human-optimal moves for the human seat (an engine assisting the player) is out of scope.
* Tier strength fidelity before slice 3 (see 3).
* Ghost bot fidelity before slice 4.
* The client picks `winningScore` and `dealSize` at start; whether rated games should pin them is a rating-rule question for the
  lead, not changed here.
* Timing and collusion signals.

## 10. Test plan

* `server/src/http/routes/ratedBotForge.test.ts`: control honest game; weak-but-legal bot line; line from a weaker tier; illegal
  move; wrong deal; resubmission; different line after finalisation; concurrent submissions; oversize log. The policy cases run in
  `enforce`.
* Replay unit tests for the policy hook and the `off` / `observe` / `enforce` matrix.
* The Daily Fritz verifier tests run unchanged.
* CI runs the rest of Server Validation.
