# Rated bot authority (roadmap L1, INTEGRITY-A)

Status: design plus first slice. Tier C: the owner reads and merges. Nothing in this document is applied by an agent; the one
migration it mentions is drafted only.

This document says what property rated Fritz and Ghost games must have, how the code gets there in slices, and how each slice is
tested. It deliberately describes properties and tests, not ways around them.

## 1. Property

A rated game against a bot is rated only if the server can show that (a) every move was legal from a deal the server alone
generated, and (b) every bot move is one the claimed bot would have chosen. The client must not hold information the real
opponent would not have, and a result is applied at most once.

## 2. Existing building blocks

| Piece | Where | Role |
|---|---|---|
| Server-owned deal | `createRankedDealSnapshot` in `server/src/ghost/rankedDealAuthority.ts`; start routes in `http/routes/botMatches.ts` and `http/routes/ghost.ts` | The deal is generated on the server and stored on `verified_single_player_matches.deal_snapshot`. |
| Replay | `replayRankedMoveLog` | Every submitted move of both seats is replayed from the stored deal; the score comes from the replay, never from the submission. No snapshot means no rating. |
| Idempotency | `ghostCompletionLock.ts`, `completionHash`, `status` | One completion per match; an identical resubmission returns the stored result. |
| Limits | `index.ts` body limit and `/api` limiter; log length cap in `isSafeRankedMoveSequence` | Bounded request size and replay steps. |
| Official policy | `packages/game-core/src/fritzPolicy.ts` | The bot policy the Daily Fritz verifier already replays. |

## 3. Requirements this work establishes

1. **Hidden information is held only by the server.** The deal seed and the opponent's hidden hand are never part of a client
   response; the client receives its own hand, the board, the boneyard count and moves as they are made. (Slice 3.)
2. **Tier strength is defined by the policy the server replays.** The bot policy the server checks is the policy the rated client
   plays, per tier, and a tier means what that policy makes it mean. (Slices 1 and 2; slice 1 measures how far the live client is
   from it, in `observe`.)
3. **Ghost authority requires a server-held style.** The ghost opponent is checked by the server holding and running its style,
   not by policy replay. (Slice 4.)
4. **Every refusal is explicit and bounded.** A refused submission changes nothing, and repeated refusals for one match are capped.

Consequence for ordering: `enforce` is only switched on once requirement 2 holds, otherwise honest games would be refused.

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
| 3 | Server-run bot and public-state protocol (requirement 1); resume from server state; version gating | L | not started |
| 4 | Ghost: server-held profile style, server-run | L | not started |

## 6. Slice 1 behaviour

* `RATED_BOT_POLICY_REPLAY` (registered in `server/src/envSchema.ts`): `off` (default) behaves exactly as before; `observe`
  replays bot moves against the official policy for the session tier, writes a structured log line and increments in-process
  counters for would-refuse games, and rates as before. Operationally "counts" means the aggregated summary lines: games are counted in process and ONE `[rated-bot-policy] summary` line
  is written per 10 minutes or 200 games (games checked, would-refuse, refused, errors, by tier), plus at most 5 sampled per-game
  `sample` lines per window (1 in 50 deviating games), because most standalone games differ from the official policy by design.
  The window is checked when a game is noted, so a quiet period writes nothing until the next game. The counters are also
  exported for tests; nothing exposes them over HTTP; `enforce` refuses a game (409, no rating, match stays open) when a bot move
  deviates from a top-scoring official play.
* The tier is derived from the session's Fritz opponent id (the same id that selects the Glicko opponent), never from anything the
  client submits at completion.
* The policy comparison is advisory and fails open: an internal error in it is logged (`comparison error, failing open`) and
  counted, and never refuses a game, in `observe` and in `enforce`. Failed replays (illegal or incomplete logs) do not count toward
  the per-match cap; only policy refusals do.
* Only Fritz sessions are checked. Ghost sessions and Daily Fritz are untouched; the Daily verifier is unchanged.
* In `observe` and `enforce`, at most 5 refused submissions are replayed per match (bounded in-memory map); after that the route
  answers 409 without replaying.
* No rating constant, delta or eligibility rule changes.

### Refused games and the engine

* A refused game leaves the verified row `started` and its `bot_match_pending` row unresolved. It ends the way any unfinished game
  does: the client abandon route (`/api/bot-matches/local/abandon`) marks the verified row `abandoned` and records the forfeit, or
  the stale cleanup (`/bot-matches/cleanup-stale`, rows older than 30 minutes) resolves the pending row and records the forfeit.
* The replay trusts no draw or pass entry: the engine draws only when no play exists and rejects a pass while a play exists or
  the drawable boneyard is non-empty, and draw entries in the log are skipped and re-derived. Only plays are policy-checked.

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

### Trust marker contract (with the matches trust-tier work, PR #802)

Rows that become authoritative through this path must carry the same marker as the server's other authoritative `matches` writes
(`server_authoritative`, or `server_verified_replay` for a game accepted through replay), so competitive surfaces count them and a
self-reported row never does. This slice writes no `matches` row; the slice that does must write the marker with the row.

### Exposure property

No public endpoint (leaderboards, profiles, reviews, ghost profiles) reveals a rated game's deal seed or either hand; saved games
and verified-match rows are readable only by their owner. Slice 3 additionally requires that a player cannot read the server-held
deal of a game in progress through any direct row access.

## 8. Compatibility, rollout, rollback

* In-flight games: a game started before deploy has a snapshot and completes through the old route. Slice 1 changes nothing for
  `off`. In `enforce`, an in-flight game from a client that plays the live heuristic would be refused: do not enforce until slice 2.
* Old clients: the old start payload is kept until slice 3; slice 3 adds a protocol version in the request, the server answers
  old versions with the old payload while `RATED_BOT_LEGACY_CLIENTS` allows it, then 426.
* Rollout: deploy with `off`; owner sets `observe`; read would-refuse counts per tier for a week; ship slice 2; owner sets
  `enforce` after reviewing the counts.
* Rollback: set `RATED_BOT_POLICY_REPLAY=off` (or unset it) on the server; no data to undo, no migration.

## 9. What is not solved

* Assistance to the human seat is out of scope.
* Requirements 1 and 3 until slices 3 and 4; requirement 2 until slice 2.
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
