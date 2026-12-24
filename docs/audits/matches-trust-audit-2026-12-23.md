# `matches` writer and reader inventory (2026-12-23)

Roadmap lane L3 INTEGRITY-C. Scope: every writer and reader of `public.matches`, and the trust each one requires.
Repo state: `origin/main` d49e00a2. Nothing was applied to any database. Design and rollout:
`docs/design/matches-trust-tier-2026-12-23.md`.

## 1. Properties this lane establishes

| Property | Proven by (server/src/stats/matchTrust.test.ts) |
|---|---|
| Competitive surfaces count only server-authoritative rows | "competitive surfaces exclude self-reported rows when enforcing" (weekly board, rivals) and the structural guard that every server file reading `matches` applies the shared filter |
| Client-supplied metadata is restricted to an allowlist (known keys, types, size) | "metadata allowlist" and "recordUserMatch: a self-report cannot carry server-reserved metadata" |
| A trust tier is derived on the server, never taken from a request | same suite; the request schema is strict and the tier is not an input |
| `matches` rows are written only by the server | draft migration `2026-12-23_matches_close_client_insert.sql` (slice 3, owner applies); no RLS test yet |
| Rollout is observable and reversible | `MATCHES_TRUST_MODE` tests: default observe changes nothing; `off` and `observe` read as before |

## 2. Writers

| # | Writer | file:line | Caller | Fields the caller supplies | Trust it carries | Required change |
|---|---|---|---|---|---|---|
| W1 | `recordPublicOnlineMatch` (service role, game over) | `server/src/stats/recordPublicMatch.ts:22`, `server/src/realtime/gameOverPersistence.ts:308` | server | none | server-authoritative; idempotent via the unique `roomMatchId` index | Name it as the `server_authoritative` tier |
| W2 | `recordUserMatch` behind `POST /api/stats/record-match` (service role) | `server/src/stats/recordUserMatch.ts:294`, `server/src/http/routes/stats.ts:137`, `server/src/http/requestSchemas.ts:46`, `server/src/index.ts:464` | signed-in user | mode, opponent type, ids, scores, room code, metadata (was not restricted to known keys) | self-reported | Allowlist metadata; stamp `self_reported`; tier never an input |
| W3 | direct insert under RLS `matches_insert_participant` | `supabase/schema.sql:77`, `supabase/migrations/2026-09-05_matches_insert_guest_only.sql` | authenticated role | all columns | self-reported; writes do not go through server validation | Remove the policy so writes happen only through W1 and W2 (slice 3 draft) |
| W4 | test fixtures | `server/src/multiplayer/terminalCompletionTestKit.ts:40`, `mpSideEffectStore.testkit.ts:60` | tests | n/a | n/a | none |

Registered-vs-guest games: guest seat ids are not account ids (`gameOverPersistence.ts:243`), so the game-over path writes no row for them; they exist only as one-sided W2 rows and are excluded from competitive surfaces under `enforce` (design section 5).

Client caller: `client/src/multiplayer/MultiplayerGameShell.tsx:807` via `client/src/stats/statsApi.ts:47`. No update or
delete writers exist. No app code inserts directly (the only browser access, `statsApi.ts:235`, is a select).

## 3. Readers and the trust each requires

| # | Reader | file:line | Surface | Trust required | Required change |
|---|---|---|---|---|---|
| R1 | per-mode leaderboard | `server/src/social/routes.ts:60` | ranked list by wins | server-authoritative | shared filter |
| R2 | weekly leaderboard | `server/src/social/socialLeaderboard.ts:98` | weekly wins | server-authoritative | shared filter |
| R3 | friends leaderboard | `server/src/social/socialLeaderboard.ts:39` | friends wins | server-authoritative | shared filter |
| R4 | public profile record and head-to-head | `server/src/social/socialProfile.ts:50` | profile stats | server-authoritative | shared filter |
| R5 | public recent games | `server/src/social/socialProfile.ts:65` | profile history | server-authoritative | shared filter |
| R6 | auto rivals | `server/src/social/rivalService.ts:26` | rivals list | server-authoritative | shared filter |
| R7 | ranking profile streak | `server/src/http/routes/ranking.ts:99`, `server/src/stats/onlineWinStreak.ts:13` | streak beside rating | server-authoritative | shared filter |
| R8 | idempotency and cross-check probes | `server/src/stats/recordUserMatch.ts:183,223`, `recordPublicMatch.ts:18` | internal | the marker is a server-set field | metadata allowlist and the closed insert policy keep it server-set; probes unchanged |
| R9 | own stats and private history (browser, RLS select) | `client/src/stats/statsApi.ts:235`; used by `MatchFoundOverlay.tsx:110,134`, `usePrivateLobbyWinStreak.ts:35` | the player's own view | own rows, any tier | none; an optional label is a later client change |

Not readers of `matches`: rating computation (reads `ranked_games`), review sweep, share cards, tournaments (own
tables; the `'matches'` key in `2026-08-31_tournament_match_rpcs.sql:587` is a JSON field), achievements, Daily
Fritz, Puzzle Rush. Other references: `supabase/cascade-delete-allowlist.json:29`,
`2026-09-06_account_deletion_cascade_ghost_matches.sql:59`, `supabase/policy-manifest.json:90` (must change with
the slice 3 migration).

## 4. Not verified

Production contents, whether the 2026-09-05 policy is live, row counts per mode, and whether existing rows carry
keys outside the allowlist. These need an owner-run read-only SQL session (a pre-check is in the first draft
migration).
