# Daily Fritz games count toward the own-ghost unlock: design (2026-12-22)

Status: DESIGN ONLY. No code, no SQL applied, no database touched. The change it describes is **Tier C** (persistence, a new counter,
a finalize-path hook). The owner approved the direction only ("Daily Fritz games should count toward the 5-game own-ghost unlock");
every detail below waits for the owner's read. This document is Tier A (docs).

Sources read: `CLAUDE.md`, `docs/LEAD_STATE.md`, `docs/LAUNCH_V1.md`, `docs/audits/first-daily-ramp-design-2026-12-22.md`,
`client/src/ghost/GhostSetupScreen.tsx`, `client/src/routes/soloPlayRoutes.tsx`, `server/src/ghost/service.ts`,
`server/src/ranking/insertRankedGameIdempotent.ts`, `server/src/ranking/periodService.ts`, the Daily Fritz completion route and store,
and the migrations named below. PR #732 (open, branch `fix/ghost-unlock-honesty`) carries the locked copy and its trace.

## 0. Facts that shape the design
- The unlock gate is client-side: `GhostSetupScreen.tsx` (`UNLOCK_THRESHOLD = 5`, `isLocked = fritzGamesPlayed < 5`), fed by
  `soloPlayRoutes.tsx:592` (`fritzGamesPlayed={authProfile?.ranked_games_played ?? 0}`). `authProfile` is read directly from `profiles`
  in `client/src/auth/useAuth.ts` (select list at about line 327). I found no server check of the unlock in `server/src/http/routes/ghost.ts`
  (`/api/ghost/start`); not verified beyond a text search.
- `ranked_games_played` has no trigger. It is written by the rating commit RPCs (`commit_glicko_game_update`, the 2026-10-13 claim and the
  2026-10-15 rating-context versions) as `p_ranked_games_played`, with a guard `gamesPlayed + 1 = p_ranked_games_played` and
  `ranked_games_played = p_games_before` as optimistic concurrency. So the column is part of the rating state machine, not a free counter.
- Daily Fritz writes no ranked game and no ghost game. A completed set is a `daily_fritz_attempts` row (`status = 'completed'`) whose
  `result.verification_status` is `verified` or `legacy_unverified` (`applyDailyFritzAttemptFinalization`,
  `server/src/http/routes/dailyFritzAttemptFinalize.ts`). Verified hands and games are also in `daily_fritz_verified_hands` and
  `daily_fritz_verified_games`; the full verified transcript is kept in `daily_fritz_hand_records` only when `DF_HAND_RECORDS_ENABLED`
  is on, and only since that table existed (no backfill, per its own migration header).

## 1. Counter semantics and options
### What counts (recommended rule)
One count per **completed, verified Daily Fritz set** (the `attempt_completed` finalize with `verification_status = 'verified'`), not per
game inside the set (a set is up to 3 games; counting games would unlock a ghost in two days of play and would not match "5 games"
in the owner's sense of five sessions). Rules:
- Abandoned (`/api/daily-fritz/abandon`), in-progress, and `legacy_unverified` sets: do not count.
- Newcomer-ramp warm-up sets (first three, `newcomer_ramp = true`): they ARE verified, completed sets and the ramp design says they count for
  streaks, so they count here too. Reason: otherwise the very players this change helps (new accounts) get nothing for their first three
  days. Rating is untouched either way. Owner can overrule (question 2).
- A lost set counts; a set counts once, ever (idempotent on the attempt id).

### Option A: reuse `ranked_games_played`
Enumerated readers (every one would change behaviour): 
1. Rating math: `server/src/ranking/insertRankedGameIdempotent.ts` (`playerState.gamesPlayed`), `periodService.ts` (lines about 93, 107, 169-230, 265-279, 404), `ratingContext.ts` (`gamesPlayed` is part of the stored rating context and validated), and the RPC guards above. A Daily increment would race the rating commit's `+1` guard and break its concurrency check.
2. Provisional status: `glicko2.ts` `isProvisional(gamesPlayed) = gamesPlayed < 20`; `profiles.provisional` is written from it. Daily play would graduate a player out of provisional with no rated games.
3. Global leaderboard eligibility (`socialLeaderboard.ts`: `provisional=eq.false`) and the friends board win rate, whose denominator is `ranked_games_played` (about line 196) so Daily games would depress win rates.
4. Profile and stats surfaces: `server/src/social/socialProfile.ts`, `server/src/http/routes/ranking.ts` (line 110), `client/src/ranking/api.ts`, `client/src/home/*` (`rankedGamesPlayed`: first-game card policy, personalization, welcome-back, normalization), `client/src/identity/playerIdentityNormalization.ts`, `client/src/friends/FriendsScreen.tsx` (win-rate dash when 0), `client/src/social/LeaderboardScreen.tsx` ("N games"), `client/src/modules/fritz/useFritzRatingDisplay.ts` and `predictFritzGlickoUpdate.ts` (provisional rating swing shown before a Fritz match).
5. The legacy normalizer `normalizeLegacyStartingProfile` (acts when the count is 0).
6. Many tests and scripts pin it (`server/test/fixtures/*.sql`, `rankedWriteCallers.test.ts` pins its callers).

Verdict: rejected. It violates "no rating effect" and the `rankedWriteCallers` invariant.

### Option B: new column `profiles.ghost_games_counted`
Fast client read (same `profiles` select as today), but a profile-table write from a Daily path needs its own idempotency record and a
second place that can drift from the source of truth.

### Option C: derive from existing Daily tables
`count(*) from daily_fritz_attempts where user_id = $1 and status = 'completed' and result->>'verification_status' = 'verified'`
(plus ranked ghost-eligible games). No new write path, no drift, backfill is automatic and exactly consistent. Cost: a read of up to 5 rows
per profile load, and the client cannot read `daily_fritz_attempts` directly (not verified; attempts are served through server routes).

### Recommendation: option C, exposed by the server, with a tiny cache-free read
Add one server read, `GET /api/ghost/unlock-progress` (or a field on `/api/ghost/profile/:userId` for the own profile), returning
`{ counted, threshold: 5, sources: { ranked, daily } }` where `counted = min(5, rankedGhostGames + verifiedDailySets)`.
`rankedGhostGames` is `profiles.ranked_games_played` read only here (never written). Reasons: nothing in the rating state machine is
touched; no backfill; no second writer; exactly-once is inherited from the attempt's `completed` status; kill switch simply stops
adding the daily term. If measurement later shows the read is too hot, add option B as a cache populated from the same function
(not before). The count is capped at `limit = 5` like `countCompletedDailyFritzSetsForUser` (store, about line 730), which is the
existing model to copy (add a `verified` filter; note the existing function counts `legacy_unverified` too, so do not reuse it as is).

## 2. Does a Daily game train the ghost?
The trainer (`server/src/ghost/service.ts`) consumes `ghost_games.move_log` rows, each entry a `GhostMoveLogEntry`
(`board_state` string, `tile_played`, `branch`, `hand_before`, `score_delta`, `forced_draw`, `drawn_tile`), read by
`fetchRecentGhostGames` (window `GHOST_COMPOSITE_GAME_WINDOW = 20`) into `buildCompositeLog` and `buildStyleProfileFromSnapshots`.
`completeGhostGame` writes those rows only for rated Fritz and ghost matches.
- Daily transcripts are server-verified action lists (`daily_fritz_hand_records.transcript`), not in the ghost's `board_state` format. A
  converter (replay through game-core to rebuild board string and hand before each move) is feasible in principle (the review feature
  `dailyFritzHandReplay.ts` already replays them) but I did not verify it yields the exact fields the trainer needs.
- Daily deals are the SAME for every player on a date and the opponent tier differs from rated play, so Daily hands would over-weight a
  narrow set of positions and mix a non-rated opponent into the style profile. Training from Daily is therefore a separate, later decision.

Recommendation: **count only; do not train** in this change. Honest copy follows:
- Count-only: "Daily Fritz sets count toward unlocking your ghost. Your ghost learns from your Play vs Fritz matches."
  The unlocked ghost may have little training data for a Daily-only player; the existing "Still learning" state must remain visible (the
  hidden diagnostics string that carried it was removed in #732, so confirm a visible low-confidence note exists before shipping: not verified).
- If training is added later: "Daily Fritz sets count toward the unlock and teach your ghost." Only after the converter, a hand-records
  backfill decision and a style-quality review.
Note PR #732 already flagged the same gap for ranked online games (they count but do not train).

## 3. Backfill
Option C needs none: existing completed verified sets count the moment the read ships. If option B is ever added, the backfill is a
one-time, idempotent, owner-applied statement: set the column to `min(5, verified completed sets + ranked count)` only where it is lower.
It must follow the repo convention (BACKUP of the affected rows, BEFORE counts, the MIGRATION, AFTER counts, UNDO restoring from the
backup), each as its own block in `docs/ops/ghost-unlock-daily-owner-steps.md` (to be written in the implementing PR). Sketch only:
BEFORE = count of profiles whose derived value exceeds the stored one; MIGRATION = `update ... where column < derived`; AFTER = zero such
profiles; UNDO = restore the backup rows. Not written as runnable SQL here. Deleted accounts: attempts cascade or anonymise per #681/#678;
a deleted user has no profile, so nothing to count.

## 4. Anti-farm and fairness requirements
- Verified-only: a set counts only if the server verifier accepted every hand (`isVerified` in `applyDailyFritzAttemptFinalization`); a
  client-reported or `legacy_unverified` set never counts.
- Natural bound: Daily Fritz offers one set per Pacific day, so the daily term grows by at most one per day per account (assumption from the
  product rules; the uniqueness of one attempt per user per date is not visible in the migrations I read, so the implementing PR must prove
  it with a test and, if absent, count at most one verified set per `run_date`).
- Count distinct `run_date`s, not rows, so a re-opened or duplicate attempt cannot double count.
- No rating effect: nothing writes `ranked_games`, `glicko_*`, `provisional` or `ranked_games_played`; leaderboards and stats unchanged.
- Warm-up sets: count (see section 1), still off the ranked Daily board.
- The unlock only gates a practice opponent (your own ghost); it grants no rating, currency or leaderboard standing. The cap at 5 means no
  incentive beyond reaching the threshold. Detection and rate limits for abuse stay with the existing Daily verification; this change adds no new write endpoint.

## 5. Idempotency and finalize integration (option C)
No new write, so no new exactly-once hazard: the count is a pure function of rows that the finalize commit already makes atomic
(`commitDailyFritzAttemptCommand`, command `finalize_verified_attempt`, operation id `finalize:set`, `server/src/http/routes/dailyFritzCompletionRoutes.ts`
about line 113; SQL `commit_daily_fritz_attempt_command`). Integration points for the read: a new function beside
`countCompletedDailyFritzSetsForUser` in `server/src/http/stores/dailyFritzStore.ts` (e.g. `countVerifiedDailyFritzSetDaysForUser`) and the
ghost route handler in `server/src/http/routes/ghost.ts`. Failure modes: the read fails -> return the ranked count only and `dailyCounted: false`
(client shows the ranked progress, never a false unlock); transactional flag off (`DAILY_FRITZ_TRANSACTIONAL_COMMANDS`) path uses
`upsertDailyFritzAttempt`, same `status = 'completed'` fact; legacy attempts without `verification_status` do not count (fail closed).
A finalize that is retried leaves one completed row, so the count cannot double.
If the owner prefers option B, the write would go in the same transaction via the outbox event `attempt_completed` (`daily_fritz_outbox`,
unique on attempt/operation/event type, `payload.verified`), consumed by a worker keyed on the attempt id. More moving parts; not recommended.

## 6. Migrations and ordering
Option C: none required (optional index on `daily_fritz_attempts (user_id, status)` if the read is slow; existing
`idx_daily_fritz_attempts_challenge_user` does not cover it: not verified). Ordering: ship server read first (flag off, additive), then
client reading it, then flag on. Option B would add `profiles.ghost_games_counted int not null default 0` (+ owner-applied backfill) and must be applied
before the server deploy that writes it (missing column otherwise 500s the finalize hook; the hook must be best-effort).

## 7. Kill switch, rollback, client behaviour, copy
- Flag: `GHOST_UNLOCK_DAILY_FRITZ` in `server/src/envSchema.ts` (kind `flagUnlessFalse`? recommended `flagTrue`: off until the owner turns it
  on after review, as `DF_HAND_RECORDS_ENABLED` does). Document in `docs/server-feature-flags.md`.
- Rollback: set the flag to anything but `true` and restart; the daily term disappears and counts fall back to ranked-only. Players who had
  unlocked via Daily re-lock (tell the owner: this is visible; option: grandfather by keeping any ghost that already has `ghost_profiles` games).
- Flag off, client: the endpoint answers `sources.daily = null`; the client must show the #732 copy (Daily does not count). The client
  decides copy from `sources.daily !== null`, never from a build flag, so server and copy cannot disagree.
- Strings in `client/src/ghost/GhostSetupScreen.tsx` (as on branch `fix/ghost-unlock-honesty`, to change in the implementing PR; line numbers
  are that branch's): "Unlock it after five rated games, then sharpen it as you keep playing." (about 261); "Unlock at 5 rated games"
  (282); "Your ghost unlocks after {UNLOCK_THRESHOLD} rated games." (438); "Finish N more rated game(s) to start playing. Play vs Fritz and
  ranked online games count. Daily Fritz, Ghost and unrated practice games do not count." (440-441); "Unlocks after {UNLOCK_THRESHOLD} rated
  games" (462); the card sentence "Every match teaches your ghost your habits." in the "Play Fritz matches" badge stays true (Fritz only).
  New text with the flag on: "Play vs Fritz, ranked online games and Daily Fritz sets count. Practice and Ghost games do not." and the progress
  label "n of 5 games" (not "rated games", since Daily is unrated). Add the count-only note from section 2.

## 8. Tests to write first (each must fail on current main)
1. Server: a user with 5 verified completed Daily sets on 5 distinct dates and 0 ranked games gets `counted = 5` (fails: no such function).
2. A `legacy_unverified` set, an abandoned set, an in-progress set, and two attempts on one `run_date` count 0, 0, 0 and 1.
3. Ranked 3 + Daily 2 = 5; ranked 5 + Daily 5 caps at 5; the response never exceeds the threshold.
4. Flag off: `sources.daily` is null and counted equals the ranked count; flag on and store error: ranked count, `dailyCounted: false`.
5. Invariant: no test or code path in the change writes `profiles.ranked_games_played` or calls `insertRankedGameIdempotent`
   (extend `server/src/ranking/rankedWriteCallers.test.ts` expectations unchanged).
6. Newcomer warm-up set counts when verified (`newcomer_ramp = true`).
7. Client: `GhostSetupScreen.test.tsx` shows the new copy when the server reports a daily source and the #732 copy when it does not; progress `3 of 5`.
8. Existing rating, provisional and leaderboard suites run unchanged (proof of no side effects).

## 9. Tier, review, approval
Tier C (persistence and a new server read/counter on a rated-adjacent surface; the client copy is Tier B but the PR takes the highest tier).
Steps: owner approves this design and answers the questions below; implement on its own branch after #732 merges; failing tests first; independent
review of the server read and the invariant that no rating write is added; kill switch registered; PR left open for the owner (never merged by
the agent); post-merge health checks per `CLAUDE.md`; update `docs/LAUNCH_V1.md` and the owner checklist. LAUNCH_V1 triage: this is not a P0; it
is a P1 only if it takes under a day and the owner wants it before submission, otherwise P2.

## 10. Open questions for the owner
1. Should a Daily set count when it is the newcomer warm-up (Standard Fritz, off the ranked board)? Recommended yes.
2. Count only, or also train the ghost from Daily hands (later, separate work)? Recommended count only, with the honest copy above.
3. May a player who unlocked through Daily re-lock if the flag is switched off, or should unlocks be grandfathered? Recommended: allow re-lock; the flag is a short-lived rollback.

## Not verified
Whether one attempt per user per date is enforced in the database; the base DDL of `daily_fritz_attempts` is not in the migrations I read;
that the client cannot read the attempts table directly; whether the verified transcript converts to the trainer's move-log format;
that the server never gates `/api/ghost/start` on the unlock; the exact line numbers on the #732 branch after later edits; the cost of the
count query at scale. Nothing was run against a database.
