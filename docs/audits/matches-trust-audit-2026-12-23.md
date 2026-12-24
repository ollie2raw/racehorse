# `matches` trust audit (2026-12-23)

Roadmap lane L3 INTEGRITY-C. Scope: every writer and reader of `public.matches`, which fields a client controls,
and which readers treat a row as trustworthy. Read-only audit of the repo at `origin/main` d49e00a2. Nothing was
applied to any database. Companion design and rollout: `docs/design/matches-trust-tier-2026-12-23.md`.

## 1. The table

`supabase/schema.sql:10`: `id, created_at, mode ('bot'|'online'|'practice'), room_code, winner_user_id,
loser_user_id, winner_score, loser_score, move_count, metadata jsonb`. There is no column that says who produced
a row. The only server-only marker is `metadata.roomMatchId`, written by the game-over path and backed by a
unique index (`2026-09-01_gameover_sideeffect_idempotency.sql:28`).

Row security: `matches_select_participant` (`schema.sql:88`, a participant reads their own rows) and
`matches_insert_participant` (`schema.sql:77`, an authenticated participant may insert when at most one of
winner/loser is set). There is no update or delete policy, so clients cannot change or delete rows. The
2026-09-05 migration closed the registered-vs-registered case at the database layer; the one-sided insert is
still open to a direct authenticated insert.

## 2. Writers (3 paths, 1 policy)

| # | Writer | file:line | Who can call it | Client-supplied fields | Trust today | Risk | Proposed change |
|---|---|---|---|---|---|---|---|
| W1 | `recordPublicOnlineMatch` (game over, service role) | `server/src/stats/recordPublicMatch.ts:22`, called from `server/src/realtime/gameOverPersistence.ts:308` | Server only | none (room, ids and scores come from the live room) | Authoritative; idempotent through the unique `roomMatchId` index | Low. Only written for registered-vs-registered, non-Fritz games | Mark as the `server_authoritative` tier (marker today, column after the migration) |
| W2 | `recordUserMatch` behind `POST /api/stats/record-match` (service role) | `server/src/stats/recordUserMatch.ts:294`, route `server/src/http/routes/stats.ts:137`, schema `server/src/http/requestSchemas.ts:46`, rate limit `server/src/index.ts:464` | Any signed-in user | mode, opponentType, winner/loser ids, both scores, moveCount, roomCode, free-form `metadata` (strict body, 8 KiB, any keys) | Self-reported. The both-ids online case is cross-checked against a W1 row (`recordUserMatch.ts:223`); every other case is accepted as claimed | High. A one-sided claim has no corroboration, no idempotency without socket ids, and `metadata` is merged unfiltered (`recordUserMatch.ts:149`), so a caller can write server-reserved keys such as `roomMatchId` | Allowlist metadata (known keys, types, size), stamp the row `self_reported`, never accept a tier from the body |
| W3 | PostgREST insert under RLS `matches_insert_participant` | `supabase/schema.sql:77`, `supabase/migrations/2026-09-05_matches_insert_guest_only.sql` | Any authenticated user holding the public key | Every column including `metadata` | Self-reported, no server code runs | High. Bypasses W2 entirely (rate limit, validation, the allowlist). No client code uses it (confirmed: the only browser access, `client/src/stats/statsApi.ts:235`, is a select) | Drop the policy in a draft migration; all writes go through W1/W2 (service role) |
| W4 | Test fixtures / truncation | `server/src/multiplayer/terminalCompletionTestKit.ts:40`, `mpSideEffectStore.testkit.ts:60` | tests | n/a | n/a | none | none |

Client writer: `client/src/multiplayer/MultiplayerGameShell.tsx:807` calls `recordMatchResult`
(`client/src/stats/statsApi.ts:47`, mode `online` only; it returns early when both ids are known, so in practice it
fires only for a one-sided claim). No client code posts mode `bot` or `practice`; the server still accepts them.

Counts: 3 write paths (W1 server, W2 server on behalf of a client, W3 direct client under RLS) plus 1 client
caller. No update or delete writers exist.

## 3. Readers (9 query sites, 6 server files, 1 client file)

All server readers use the service role and see every row; none distinguishes the producer of a row.

| # | Reader | file:line | Surface | Trust assumption | Risk | Proposed change |
|---|---|---|---|---|---|---|
| R1 | Per-mode leaderboard `GET /api/social/leaderboard/mode/:mode` | `server/src/social/routes.ts:60` | Public-ish ranked list by wins for `online`, `bot`, `ghost`, 90 days | Every row is a real, won game | Highest. For `bot` every row is a W2 claim (no server path writes bot rows), so the whole board is self-reported | Count tier `server_authoritative` only |
| R2 | Weekly leaderboard | `server/src/social/socialLeaderboard.ts:98` | Weekly wins board, cached 60 s | Rows are real; `dedupeMatchRows` only removes duplicates | High: one-sided claims rank a player | Same filter |
| R3 | Friends leaderboard win counts | `server/src/social/socialLeaderboard.ts:39` | Friends board | Rows are real | Medium (friends only) | Same filter |
| R4 | Public profile record and head-to-head | `server/src/social/socialProfile.ts:50` | Win rate, wins, losses, head-to-head, shown to other players | Rows are real | High: public, per player | Same filter |
| R5 | Public profile recent games | `server/src/social/socialProfile.ts:65` | Last 10 results shown to other players | Rows are real | Medium | Same filter |
| R6 | Auto rivals | `server/src/social/rivalService.ts:26` | "Rivals" list from 90-day results | Rows are real | Medium | Same filter |
| R7 | Ranking profile win streak | `server/src/http/routes/ranking.ts:99`, logic `server/src/stats/onlineWinStreak.ts:13` | Streak next to a player's rating | Rows are real | Medium; also read by the match-found overlay | Same filter |
| R8 | Idempotency probes | `server/src/stats/recordUserMatch.ts:183`, `:223`; `server/src/stats/recordPublicMatch.ts:18` | Internal | `roomMatchId` present means "server wrote it" | Medium: the marker is only trustworthy if clients cannot write it (see W2); the `:223` check is the SA-2 cross-check | Allowlist closes the marker; keep the probes as they are |
| R9 | Own stats and private history (browser, RLS select) | `client/src/stats/statsApi.ts:235`, used by `client/src/matchmaking/MatchFoundOverlay.tsx:110,134`, `client/src/multiplayer/usePrivateLobbyWinStreak.ts:35`, `statsApi.ts:93,142` | The player's own stats screen, lobby streak, match-found card | Rows are the caller's own | Low: private, a player can only inflate their own private view. Stays as is; no label exists today and none is added in this lane | None here; optional label is a client follow-up |

Not readers of `matches` (checked): rating computation (`ranked_games`, written by `gameOverPersistence.ts`
from the live room, not from `matches`), the review sweep, share cards, tournaments (their own tables and RPCs;
the `'matches'` key in `2026-08-31_tournament_match_rpcs.sql:587` is a JSON field name), achievements, Daily
Fritz and Puzzle Rush (own tables). So ratings are not affected by `matches` forgery; the exposure is the
win-count based surfaces R1-R7.

Other references that are not reads or writes: `supabase/cascade-delete-allowlist.json:29` and
`2026-09-06_account_deletion_cascade_ghost_matches.sql:59` (ids are nulled on account deletion),
`supabase/policy-manifest.json:90` (pins the insert policy text; must change with the migration),
`scripts/tournament-db-verify.sh` (tournament tables).

## 4. Findings, ordered

1. **F1 (highest): bot and per-mode board is entirely self-reported.** R1 counts W2 rows for `bot`, and nothing server-side writes a bot row.
2. **F2: one-sided online claims reach every win-count surface (R2-R7).** The legitimate client only sends one when the opponent has no id; guests have ids, so the legitimate volume is expected to be near zero, but the server cannot tell.
3. **F3: `metadata` is an open bag.** Server-reserved keys (the idempotency marker, which is also the SA-2 "authoritative" test) are accepted from the body. The same is true for any future trust marker.
4. **F4: W3 bypasses the server.** The remaining insert policy lets a direct caller write a one-sided row with arbitrary metadata, with no rate limit and no validation.
5. **F5: reads trust stored `metadata` shape.** Nothing reads `metadata` for display today (checked), so a read-side strip is defence in depth only.
6. **F6 (data hygiene, owner decision): existing rows.** Rows written before the allowlist may carry extra keys. Whether any row carries a reserved key needs an owner-run read-only query (drafted in the migration comments); the repo cannot answer it.

## 5. What this audit did not verify

Production contents, whether the 2026-09-05 policy is live, row counts per mode, or whether any production row
has a reserved metadata key. Those need an owner-run read-only SQL session.
