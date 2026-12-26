# Code health, 2026-12 (App Store launch audit)

> **Status 2026-12-26.** Hosting ruling: stay on free Render until the SPEND GATE (`docs/LEAD_STATE.md`). Section 5c's "hard prerequisite: leave the free plan" therefore means hosted staging waits for the gate. Tournament server flag state: `docs/multiplayer-status.md` section 8.

Written 2026-12-18 against `origin/main` e67a82f1. Report only: nothing in the product was changed to produce it. It **updates**
`docs/code-health-audit-2026-11-01.md` (the "11-01 audit"), `docs/LAUNCH_V1.md` and `docs/guardrail-5-staging-canary-scoping.md`
rather than repeating them; where they already say something, this document cites them.

**How the numbers were made.** *Verified* = measured or read in this session. *Unverified* = needs a dashboard, a device or a person.

| Evidence | How |
|---|---|
| History | `git log origin/main --since="12 months ago" --no-merges --numstat` over **1,688 commits**. `main` only starts on **2026-02-14**, so "12 months" is 10. A "fix commit" is one whose subject matches `fix\|bug\|regress\|hotfix\|repair\|broken\|crash\|flak\|race\|leak\|stall\|wrong\|incorrect\|prevent` and is not a `docs`/`test(` commit: a **heuristic**, it over-counts "prevent" and "race" and misses fixes described in other words. Lockfiles, docs, fixtures, images, SQL and baselines are excluded. |
| Coverage | `vitest run --coverage` (v8) in `packages/game-core`, `server` and `client`, run locally on this commit. Client coverage had to be re-run with `reportOnFailure` because two timing-sensitive `devtools/` tests fail under instrumentation (they pass in CI, which runs without coverage). Line coverage says a line ran, not that it was asserted. |
| CI | The last **100 runs of `ci.yml`** (2026-12-14 to 2026-12-18; 72 pull-request runs, 28 `main` pushes) and their **108 job-level executions** (re-run attempts counted), with Playwright's own run summary parsed from each job's check annotations. A short window, dense with PR iteration, so rates describe this week, not a year. |
| Bundle | `npm run build --prefix client` with CI's `VITE_LEGAL_*` and a 40-char `VITE_APP_VERSION`, plus a `vite build --mode ios` with tournaments, guest play and review off. |
| Dead code | `dependency-cruiser` (already installed) module graph over `client/src` (1,210 modules) and `server/src` (301), orphans cross-checked against `package.json`, scripts, tests and e2e. No new tools were installed. |

## 0. Summary

- **The rules are the best-protected part of the codebase** (section 2): one implementation (`packages/game-core`, 91.0% line coverage), an
  independent oracle that shares no code with it, seeded generated games checked after every transition, replay and parity tests, and a
  differential test of the client's match engine against core. No scoring, open-ends or move-application logic is re-implemented anywhere
  else. The gaps are about *how much* of that net CI actually runs, not about missing nets.
- **The biggest quality risk is CI trust, not code.** 34 of 100 CI runs failed. The Playwright job failed in **26% of executions** and a
  further 52% of runs passed only after a retry. Two specs (`board-camera-ends`, `private-lobby-short-landscape`) cause most of it, and
  both fixes merged this week (#581, #582) only reduced them (section 4).
- **The weakest tested v1 code is the multiplayer client** (*vitest-only figures, overstated for two of the three files: see section 12*): `useRoomSocketSync.ts` 17.9%, `LiveMatchScreen.tsx` 14.0%, `socketEventBus.ts`
  20.9% line coverage, while the server side of the same feature is at 82.8% overall. `server/src/index.ts` (#3 bug magnet, 42 fix commits)
  is not loaded by a single test.
- **Hidden features are fully present in the iOS binary.** The iOS-mode build has the same 122 chunks as web (3,615,415 vs 3,615,529 raw
  bytes); the flags remove entry points, not code. Review/analyzer 354 kB, Journey 304 kB, tournaments 70 kB, authoring tools 50 kB.
- **There is no staging.** CI and local runs are correctly on the dev Supabase project, but **every PR's Vercel preview talks to the
  production server and database**. A safe staging is possible, but only after production leaves the free Render plan (section 5).
- The 10 highest-leverage fixes, a do-not-touch list and a 4-week sequence are in sections 7 to 9.

## 1. Bug magnets (last 10 months of history)

### 1a. Top 25 source files by fix commits (churn = lines added + deleted; tests, lockfiles and docs excluded)

| # | File | Fix / all commits | Churn | LOC now | Feature | In v1? | Line coverage |
|---|---|---|---|---|---|---|---|
| 1 | `client/src/App.tsx` | 53 / 243 | 30,538 | 1,141 | App shell, routing, session | yes | 100% (integration-style; shell) |
| 2 | `client/src/bot/BotMatchScreen.tsx` | 46 / 167 | 29,897 | 87 | Play vs Fritz screen (now a thin shell after the module split) | yes | 94.6% |
| 3 | `server/src/index.ts` | 42 / 175 | 18,329 | 991 | Server boot, HTTP and socket wiring | yes | **not loaded by any test** |
| 4 | `client/src/dailyFritz/api.ts` | 22 / 50 | 2,088 | 762 | Daily Fritz client API | yes (sign-in) | **43.6%** |
| 5 | `client/src/modules/match/hooks/useHandLifecycle.ts` | 22 / 30 | 1,446 | 925 | Hand lifecycle (Fritz, Daily Fritz) | yes | 91.9% |
| 6 | `client/src/App.css` | 20 / 101 | 14,723 | 383 | App shell styles | yes | n/a |
| 7 | `client/src/components/Board.tsx` | 20 / 61 | 4,240 | 468 | Board rendering | yes | **58.6%** |
| 8 | `server/src/rooms.ts` | 17 / 63 | 3,207 | 1,559 | Multiplayer rooms | yes | 88.4% |
| 9 | `server/src/http/routes/dailyFritz.ts` | 16 / 27 | 7,337 | 35 | Daily Fritz HTTP (logic since split into `dailyFritz*Route.ts`) | yes | 100% |
| 10 | `server/src/dailyFritzVerifier.ts` | 16 / 20 | 702 | 522 | Daily Fritz result verifier | yes | 97.2% |
| 11 | `client/src/multiplayer/useRoomSocketSync.ts` | 13 / 41 | 3,168 | 584 | Multiplayer socket sync | yes | **17.9%** (vitest only; section 12) |
| 12 | `server/src/ghost/service.ts` | 13 / 33 | 2,238 | 1,264 | Ghost mode | yes | 79.2% |
| 13 | `server/src/http/stores/dailyFritzStore.ts` | 13 / 21 | 1,085 | 932 | Daily Fritz persistence | yes | 75.7% |
| 14 | `client/src/modules/daily/dailyFritzSessionStorage.ts` | 13 / 19 | 1,079 | 425 | Daily Fritz resume storage | yes | 92.3% |
| 15 | `client/src/styles/walnut-live.css` | 12 / 42 | 4,922 | 2,264 | Legacy "walnut" styles (AGENTS.md: deprecated direction) | loaded | n/a |
| 16 | `client/src/screens/SinglePlayerModes.css` | 12 / 29 | 1,542 | 664 | Single Player hub styles | yes | n/a |
| 17 | `client/src/modules/daily/useDailyFritzSessionPersistence.ts` | 12 / 21 | 658 | 340 | Daily Fritz resume | yes | 86.8% |
| 18 | `client/src/multiplayer/useMultiplayerConnection.ts` | 11 / 39 | 3,645 | 684 | Multiplayer connection | yes | 70.1% |
| 19 | `client/src/modules/bot-turn/useBotTurnEffect.ts` | 11 / 20 | 1,437 | 531 | Fritz turn driver | yes | 92.0% |
| 20 | `client/src/modules/review/usePostGamePivotalReview.ts` | 11 / 34 | 1,329 | 895 | Post-game review | **hidden on iOS** (#588) | 87.8% |
| 21 | `client/src/dailyFritz/useDailyFritzRunController.ts` | 11 / 18 | 873 | 728 | Daily Fritz run controller | yes | **42.9%** |
| 22 | `client/src/modules/match/hooks/useBotMatchBootstrap.ts` | 11 / 18 | 468 | 366 | Fritz match setup | yes | 90.5% |
| 23 | `client/src/multiplayer/privateMatchLobby.css` | 10 / 22 | 3,574 | 2,783 | Private room lobby styles | yes | n/a |
| 24 | `client/src/AppRoutes.tsx` | 10 / 32 | 2,895 | 220 | Route table | yes | 100% |
| 25 | `client/src/match/LiveMatchScreen.tsx` | 10 / 38 | 2,171 | 1,050 | Multiplayer match UI | yes | **14.0%** |

Also in the top 30 but not source: `.github/workflows/ci.yml` (14 fix / 38 commits) and a test file (`dailyFritzSessionStorage.test.ts`, 15 fix commits).
By raw line churn the top files are the same three (App.tsx, BotMatchScreen.tsx, server/index.ts) followed by `client/src/dailyFritz/dailyFritz.css`
(16,587 lines, 50 commits, 7 fix) and `server/src/http/routes/dailyFritz.ts`. **BotMatchScreen.tsx and dailyFritz.ts are now tiny**: their churn is
history from before the module splits, so they are bug magnets of the past, not of today.

### 1b. The same data by feature (distinct fix commits touching that area; first-match path classification, so a rough guide)

| Feature area | Fix commits | All commits |
|---|---|---|
| Play vs Fritz / bot match | 123 | 363 |
| Daily Fritz | 103 | 268 |
| Multiplayer (rooms, sockets, lobby, matchmaking) | 96 | 302 |
| App shell / routing / nav | 86 | 341 |
| Server platform (index, health, env, persistence) | 70 | 251 |
| CSS / styles | 59 | 239 |
| CI / config / tooling | 50 | 184 |
| Puzzle Rush / Daily Puzzle / ladder | 47 | 190 |
| Review / analyzer | 43 | 178 |
| Auth / social / profile | 37 | 155 |
| Ghost mode | 32 | 90 |
| Tournament | 27 | 104 |
| Journey / Learn / Lab | 27 | 157 |
| Board / game UI | 26 | 114 |

Reading: **Daily Fritz is 8 of the top 25 files** and the second-largest cluster, and it is the first card on Home. Four of those eight have under
90% coverage on the client side (`api.ts` 43.6%, `useDailyFritzRunController.ts` 42.9%).

### 1c. Low coverage where it matters (v1, over 200 lines, under 45% lines; devtools excluded)

(Vitest-only; section 12 corrects the first two.) `client/src/match/LiveMatchScreen.tsx` 14.0% of 300; `client/src/multiplayer/useRoomSocketSync.ts` 17.9% of 235; `client/src/multiplayer/socketEventBus.ts`
20.9% of 296; `client/src/routes/soloPlayRoutes.tsx` 41.9%; `client/src/dailyFritz/useDailyFritzRunController.ts` 42.9%;
`client/src/match/session/tournament/useTournamentAttachFlow.ts` 41.1% (tournaments are off in v1); `client/src/learn/lessonV2.ts` 37.7%;
`client/src/utils/sound.ts` 34.1%. Server: only three files over 150 lines are under 50% (`http/routes/puzzleRush.ts` 43.5%, `generatePuzzles.ts` 45.7%,
`seedDailyPuzzleLadder.ts` 47.4%). Totals: **game-core 91.0%, server 82.8%, client 73.0%** lines. The client's configured threshold is only
38% lines (`client/vite.config.ts`), so nothing would fail if it fell by half.

Test volume by area (lines, `test/src`): server multiplayer 1.84, scheduled tournament 2.87, http 1.44, game-core 1.03, **client learn 0.12,
learning 0.17, devtools 0.16, social 0.19**.

### 1d. Repo hygiene found while measuring

- `node_modules` was part of the initial commit (`92b04591`, 2026-02-14) and removed on 2026-02-22 (`78d24aa3`): the history carries it, nothing tracked today.
- Three SwiftPM `.build` files were committed in #593 (`59486b38`) and are removed, with a `.gitignore` rule, in #592 (`e67a82f1`). Both are my own slips and the second is
  exactly what a "no build artifacts tracked" rule would have caught (section 6).

## 2. Rules safety (the family variant's rules, scoring, go-out, continued turn)

### 2a. Where rules logic lives

**Authoritative:** `packages/game-core/src/engine.ts` (715 lines; draws, passes, forced-draw chains, hand end, go-out, blocked hands), `scoring.ts` (487),
`openEndsGeometry.ts`, `invariants.ts` (329), `pregameDraw.ts`, `types.ts`. The engine's header states the continued-turn rule: *"Scoring plays and
doubles keep the turn; if nothing is playable afterward and drawable tiles remain, `applyMove` seeds forced draw"* (`engine.ts` ~347-349).

**Re-exports, not copies (Verified):** `server/src/game/{engine,scoring,openEndsGeometry,types}.ts` are each `export * from '@racehorse/game-core'`;
`client/src/game/openEndsGeometry.ts` re-exports core and adds only dev diagnostics. (The 11-01 audit's P1 #4 is **done**.)

**Rules-adjacent code outside core (Verified by reading; none re-implements board topology, scoring or move application):**

| Where | What it does | Relationship to core |
|---|---|---|
| `client/src/modules/match/runtime/botEngine.ts` (654 lines) | Play-vs-Fritz match engine: its own deck (`generateDoubleSixSet`), `shuffle` (`Math.random`), hand starter, dealing, `startNextBotHand`, open-end matching and placement targets | Delegates plays, draws, passes and scoring to core through `gameCoreAdapter.ts`. Guarded by `engineDifferential.test.ts` (below) |
| `client/src/modules/match/runtime/engineDifferential.ts` (457) | Test harness | Plays matches through the client wrappers beside an independent core state machine; compares legal moves, previews, full state after every transition and the hand-end report. 6 variants × 50 seeded games by default (`ENGINE_DIFF_GAMES`), 2 `KNOWN` divergences documented |
| `client/src/modules/fritz/botHeuristics.ts` (1,932) and `server/src/bot/serverBot.ts` (741, "mirrors the client bot heuristic model") | Fritz decision quality, not rules | Both call core for legality and scoring. They duplicate each other's *judgement* (and constants such as `WIN_TARGET = 60`); 11-01 audit P2 "extract the Fritz engine" is **not done** |
| `server/src/multiplayer/tournamentTurnClock.ts` (`turnContinues`) | Decides whether the same seat is still to move after an automatic action | Re-infers the continued-turn rule from state (`consecutivePasses`, current seat); cheap to get wrong if the rule changes. (`idleForfeitClock.ts` does not: it keys on the state sequence) |
| `client/src/practice/noBrainerLogic.ts`, `client/src/ghost/logic.ts`, `client/src/learn/lessonV2.ts`, `server/src/generatePuzzles.ts` (1,786) | Lab drills, Ghost, lessons, puzzle generator | Import geometry/scoring/moves through the re-export layers; `generatePuzzles.ts` makes 38 core-style calls |
| `client/src/devtools/selfplayCorpus.ts`, `fritzSelfPlay.ts`, `feelsRiggedAudit.ts`, `client/src/learn/guided*` | Own `shuffle`/deal for simulations and authoring | Dev and admin tools; not in a player path |

### 2b. What protects the rules today (Verified)

| Net | Where | Strength |
|---|---|---|
| Unit tests | `packages/game-core/src/__tests__/engine.test.ts` (64 cases), `racehorse-invariants.test.ts` (16), `engineParity.test.ts` (12 golden scenarios), `engineRegressions.test.ts` (2), `scoringMultipleOverride.test.ts` (2) | Good for named cases |
| **Independent oracle** | `__tests__/support/engineOracle.ts`: "deliberately sharing NO code with engine.ts / scoring.ts / openEndsGeometry.ts" | Strong: catches a shared mistake |
| **Seeded generated games** | `engineInvariants.property.test.ts`: 8 variants × 5 policies, invariants checked after **every** transition (conservation, connectivity, legality, draw/pass, turn, scoring, terminal, non-mutation); also asserts the corpus *reached* the interesting paths (≥200 scoring plays, ≥100 double plays, ≥20 branch plays, ≥5 blocked hands, ≥20 out hands) | Strong, **but see below** |
| Replay and determinism | `engineInvariants.replay.test.ts` (381 lines), `deterministicSimulation.test.ts`, `dailyFritzTranscript.test.ts` | Good |
| Server parity | `server/src/game/serverEngineOracleParity.test.ts` | Good |
| Client differential | `engineDifferential.test.ts` (above) | Good for the client wrappers |
| Server replay of real evidence | `server/src/dailyFritzVerifier.ts` replays a submitted Daily Fritz journal through core (97.2% covered, 453 test lines) | Strong for scoring cheats |
| Recorded games | `packages/review-engine/fixtures/recorded-client-policy` (90 games, 11,761 lines) and `recorded-self-play` (1,212 lines); `replayRecordedClientPolicy.test.ts` rebuilds every decision and asserts played action and immediate points | Used for review, not as a rules gate. `AGENTS.md` records a "cursor mismatch" in this replayer; it failed locally under coverage |

### 2c. What is missing

1. **CI runs only 160 generated games, and the same 160 every time.** The property test defaults to `ENGINE_PROPERTY_GAMES=4` per cell (8 × 5 × 4 = 160 games) with a **fixed seed
   namespace** (`engine-invariants-v1`), and nothing in `.github/` or any `package.json` raises either. So CI never explores a new game; it re-checks one fixed corpus. The deeper run exists but is manual.
2. **Two nondeterministic defaults remained in core** (11-01 audit P1 #3): `engine.ts:38` (`shuffle` used `Math.random`) and `pregameDraw.ts:17`
   (`shuffleTiles(deck, rng = Math.random)`). A caller that forgot a seed got an untestable deal. **Removed in #598:** `startNewHand` requires a deck and `shuffleTiles` requires an rng.
3. **`pregameDraw.ts` has 0% coverage from game-core's own tests** (it is exercised by the client's `test:pre-game-draw` behaviour tests and by `graceAtDeal.test.ts`, which are outside the package that owns it).
4. **No frozen "golden" outputs.** Everything compares engine to oracle live. A change that moves *both* the same way (for example a deliberate rules edit) passes; there is no committed digest of
   canonical games that forces a reviewer to look at the diff.
5. **`engineRegressions.test.ts` has only 2 cases.** The rules engine itself has had few fixes (6 fix commits in total: 5 on its earlier path `server/src/game/engine.ts`, 1 on `packages/game-core/src/engine.ts`; scoring, geometry and invariants 0), which is a good sign, so a regression file is a low priority; the golden corpus below is what to add instead.
6. **Client rule previews** (open-end matching, placement targets, hand-end report in `botEngine.ts`) are protected only by the differential's 300 default games and its `KNOWN` list.
7. The continued-turn inference in `tournamentTurnClock.ts` (2a) is tested for behaviour, not against the oracle.

### 2d. The cheapest strong net

All of this reuses the existing harness; none of it needs a new library.

1. **Golden digests (about 6 hours).** Add `rulesGolden.test.ts` in game-core: for 8 variants × 5 policies × 10 fixed seeds (400 games) play the game with the existing `playGame`, canonicalise the
   transcript with the existing `canonicalJson`, hash it, and compare to a committed JSON of `{seed → digest, finalScores, handCount}`. Any engine change that alters a played game changes a digest and
   the PR must run `--update` and be read. The oracle still guards correctness; the digests guard *accidental* change.
2. **Rotate seeds nightly (about 2 hours).** A scheduled workflow runs the property test with `ENGINE_PROPERTY_GAMES=100` and `ENGINE_PROPERTY_SEED=nightly-$(date +%F)` (4,000 games a night, fresh each
   night); a failure prints the seed and reproduces with the existing `playGame(seed, variant, policy)`. PR CI keeps the fast 160.
3. **Remove the two `Math.random` defaults (about 2 hours)** so rng/seed is required and a missing seed fails to compile.
4. **Invariants on real evidence (about 4 hours).** Run the existing `invariants.ts` checks over the 90 recorded games and every Daily Fritz transcript fixture: tile conservation (28 tiles, none lost or
   duplicated, boneyard + hands + board constant), every action legal at its position, score sums equal the sum of play scores plus bonuses.
5. **Move the continued-turn inference into core (about 3 hours).** Export `seatToMoveAfter(state, action)` from game-core, test it against the oracle, and have the tournament clock call it.

## 3. Surface map

### 3a. Status, gate and iOS weight (iOS-mode build, sizes are raw / gzip)

| Feature | Status (v1) | Gate | Ships in iOS bundle? | Size (raw / gzip) |
|---|---|---|---|---|
| Home, nav, entry, routes | in v1 | none | yes | `index` 609,211 / 181,055; `AppRoutes` 63,113; `HomeScreen` 31,241 |
| Play vs Fritz (four tiers, 7 or 14 tiles) | in v1 | none | yes | 696,244 / 219,405 (BotMatchScreen 262k, bot-engine 228k, bot-guided 113k, bot-hand-lifecycle 54k, bot-heuristics 24k) |
| Ghost mode | in v1 | none | yes | `GhostSetupScreen` 14,990 (server `ghost/service.ts`) |
| Daily Fritz, Puzzle Rush, Daily Puzzle | in v1 (sign-in for Daily Fritz) | server `DAILY_FRITZ_TRANSACTIONAL_COMMANDS`, `DF_HAND_RECORDS_ENABLED`, `ENABLE_REQUEST_PUZZLE_GENERATION` | yes | 145,622 / 49,119 |
| Multiplayer: Quick Match, private rooms, rematch, series | in v1 | server `IDLE_FORFEIT_ENABLED` (on), `MP_HAND_BOUNDARY_FAST` (off), `COMMAND_MATCH_ID_REQUIRED` | yes | 182,482 / 60,526 (+ `vendor-socket` 41,614) |
| Learn, Guided Match, The Lab, How to Play | in v1 | `LEARN_MODE_VISIBLE = true` (`appRouteTypes.ts`) | yes | 86,651 / 29,558 (+ `bot-guided` above) |
| Social: feed, friends, leaderboards, profiles, stats, rating history | in v1 (sign-in) | none | yes | 127,948 / 43,123; charts via `vendor-charts` 394,981 (recharts) |
| Settings, Privacy, Terms, Support, Delete account | in v1 | none | yes | in `index`/`SettingsScreen`/`LegalScreen` |
| **Post-game review, My games, review UI** | **hidden on iOS** | client `VITE_ENABLE_REVIEW` (default hidden, #588); `POST_GAME_REVIEW_VISIBLE = true`; server `REVIEW_SWEEP_ENABLED` and 5 more | **yes** | **354,062 / 119,282** (game-reviewer 146k, analyzer 106k, reviewWorker 39k, pivotal-review 28k, HistoricalGameReviewPortal 25k) |
| **Tournaments** | **off on iOS** | client `VITE_ENABLE_TOURNAMENTS=false`; server `TOURNAMENTS_ENABLED`, `TOURNAMENT_SCHEDULER_ENABLED`, `FRITZ_CUP_ENABLED` | **yes** | **69,609 / 23,652** (4 chunks) |
| **Journey (Chapter One only)** | **admin only on iOS** | `JOURNEY_MODE_VISIBLE = true`, `JOURNEY_CHAPTER_ONE_SLICE = true`, `isAdmin`; server `PROGRESS_SYNC_ENABLED` | **yes** | **304,164 / 78,059** (+ Chapter 2 to 6 data inside `index`, about 34 kB, see parked #595) |
| Guest play | off | `VITE_ENABLE_GUEST_PLAY=false` | yes (in `index`) | not separable |
| Spectator / Live | off | `VITE_ENABLE_SPECTATOR_MODE` (unset), server `ENABLE_SPECTATOR_MODE` | yes | not separable |
| Guided match recorder / annotator, source editor | admin authoring | admin route, no in-app link for non-admins | **yes** | **50,241 / 15,232** (3 chunks) |
| `dailyFritzHealthAdmin` | admin | no in-app link; needs `x-admin-secret` | yes | small |

**All 122 chunks are in both builds.** The iOS build is 3,615,415 raw bytes against 3,615,529 for web; the 114-byte difference is configuration. The flags work by hiding entry points
(`client/src/config/nativeAppSurface.ts`, `reviewSurface.ts`, `tournamentsFeature.ts`), so the code is present and parsed lazily. Consequences: (a) the iOS binary carries about
**778 kB raw (21.5%)** of code a v1 player cannot reach (review 354 + Journey 304 + tournaments 70 + authoring 50); (b) a determined user of a jailbroken device could reach it; (c) it is the
reason the bundle ratchet has so little headroom. `import.meta.env.VITE_ENABLE_*` are build-time constants, so guarding the *import* (a dynamic `import()` behind the constant) would let the bundler drop
the chunks in the iOS build. That is fix #9 in section 7.

### 3b. Server runtime flags (27 in `server/src/envSchema.ts`, all registered by a test)

Review (6: `REVIEW_SWEEP_ENABLED`, `REVIEW_BOUNDED_EXACT_ENABLED`, `REVIEW_CUT_HONESTY_ENABLED`, `REVIEW_YIELD_TO_LIVE_PLAY_ENABLED`, `REVIEW_YIELD_FIXES_ENABLED`, `REVIEW_CPU_BENCHMARK_ENABLED`),
tournament (3), spectator (1), Daily Fritz (3), multiplayer (4: `IDLE_FORFEIT_ENABLED`, `MP_HAND_BOUNDARY_FAST`, `MP_RECORDS_ENABLED`, `COMMAND_MATCH_ID_REQUIRED`), RUM (3), persistence/recovery (4), others (3).
Every default and meaning is in `envSchema.ts`.

### 3c. Dead or unreachable modules (dependency-cruiser, orphans only)

**Client: 24 unreferenced modules (3,397 lines).** About 2,400 of those are hand-run tools in `client/src/devtools/` (`calibrationAudit` 641, `tierPhilosophyAudit` 438, `fairnessSim` 401, `benchmark` 398,
`feelsRiggedAudit` 216, `tierFixtureCompare` 105, `tierOverlapQuick` 95): they are CLIs with no `package.json` script, so "unreferenced" is by design but undiscoverable. The genuinely dead UI and helpers
(about 1,000 lines, none of it in any bundle because it is never imported):

`dailyFritz/DailyFritzLeaderboard.tsx` 204, `ui/LeaderboardPageShell.tsx` 145, `dailyFritz/DailyFritzArenaTrack.tsx` 131, `learn/howToPlay/HowToPlayVisuals.tsx` 130, `modules/bot-turn/botThinkingFallback.ts` 119,
`training/pivotalReview/missReasonCoaching.ts` 56, `learn/LearnGuidedMatchChrome.tsx` 46, `matchmaking/OnlineCountBadge.tsx` 40, `social/hub/HubHero.tsx` 40, `stats/weeklyAwardsTypes.ts` 38, `social/hub/hubUtils.ts` 32,
`learn/guidedMatch/canonicalGuidedMatch.standard.v1.ts` 28, `analyzer/analysisStorageMigration.ts` 26.

A further 34 modules (7,994 lines) are imported only by tests, scripts or devtools (for example `journeyContentValidation.ts` 919, `engineDifferential.ts` 457): legitimate test infrastructure living under `src/`.

**Server: 3 unreferenced files (217 lines)**: `checkDailyPuzzleLadder.ts` 112, `matchmaking/simBot.ts` 96, and `platform/env/refuseProductionSupabaseInTests.ts` 9 (a likely vitest setup file, so probably a false positive; *unverified*).
Two production-shaped route modules are imported **only by their own tests**: `http/routes/dailyFritzRecordGameAsyncVerification.ts` (378 lines) and `dailyFritzDebugDate.ts` (19): either the wiring is missing or they are unfinished.

11-01 audit status: its delete list is still partly open (above). Not reachable by this method: dead CSS (dependency-cruiser does not model CSS usage).

## 4. CI health (last 100 runs of `ci.yml`, 2026-12-14 to 2026-12-18)

| | Runs | Failed | Rate |
|---|---|---|---|
| Pull-request runs | 72 | 25 | 35% |
| Pushes to `main` | 28 | 9 | 32% |
| All | 100 | 34 | 34% |

Job executions (108, re-run attempts included): **Playwright E2E failed 28 (26%)**; Client Build & Audit 7 (6%); Server Validation 5 (5%); Client Unit Tests 3 (3%); Lint 2 (2%); Detect-diff, Mobile Reachability and MP Soak 0.
8 runs needed a re-run to go green; every one of those had a failed Playwright job (or, once, a server test) on attempt 1.

### 4a. Playwright, by spec (93 executions with a parseable summary)

28 executions (30%) had at least one failed spec and **48 (52%) passed only because a spec passed on retry** (CI has `retries: 1`).

| Spec file | Failed in | Passed on retry in | Notes |
|---|---|---|---|
| `board-camera-ends.spec.ts` | **21 runs (22.6%)** | 0 | Cases vary (phone 844x390 and desktop 1440x900, policies A and B). **34% before #581 (14 of 41 runs), 13% after (7 of 52)**: #581 (`ee3920ba`, "measures glide speed over at least half a frame") helped and did not finish the job. Cause: timing-dependent geometry assertions (verified from the fix; the residual cause is *unverified*) |
| `private-lobby-short-landscape.spec.ts` | 7 runs (7.5%) | **53 runs (57%)** | Flaky in more than half of all runs. After #582 (`94486f4d`, rate limit lifted for the Playwright server) the sample is small (16 runs): 3 failed (19%), 6 flaky (38%). The earlier diagnosis (the 10-per-minute `room:create` limit) was right but **incomplete**: the spec's own comment says about 1 in 20 first "Create lobby" taps is lost right after the socket connects, cause not found |
| `multiplayer-in-match-reconnect.spec.ts` | 1 | 12 (12.9%) | "A: refresh restores the same seated match": timing around reconnect |
| `board-camera.spec.ts` | 1 | 7 (7.5%) | Same family as the ends spec |
| `compact-landscape-layout.spec.ts` | 0 | 6 (6.5%) | |
| `tile-flight.spec.ts` | 2 | 5 (5.4%) | Animation timing |
| `compact-touch-targets.spec.ts` | 2 | 4 (4.3%) | "real draw takes the hand past the single-row limit": layout after a draw |
| `journey-stage1-foundations.spec.ts` | 1 | 5 (5.4%) | |
| `web-rack-breakpoint.spec.ts` | 0 | 4 (4.3%) | Failed once on #583 and passed on re-run |
| `no-brainer-lab-play-to-completion`, `fritz-draw-pace` | 0 | 2, 1 | |

Structural causes (Verified where cited): 148 fixed `waitForTimeout` sleeps across 36 e2e files; one shared server per run (`LIMIT_ROOM_CREATE_MAX=1000` is a workaround for it); a Playwright job of
roughly 15 to 20 minutes, so each flake costs a re-run of that length; and `retries: CI ? 1 : 0` in `client/playwright.config.ts`, which turns a flake into a pass and records it only in the job's notice line.

### 4b. The other jobs

| Job | Failures | Cause |
|---|---|---|
| Client Build & Audit (bundle ratchet) | 7 | Deterministic, **not flakes**: PRs added bytes to a ratchet with about 20 bytes of headroom (#587, #588, #592 and others). Correct behaviour, but a process cost; baseline commits were needed each time |
| Server Validation | 5 | 3 from #583's own Sentry-mock leak (fixed); 2 intermittent **on `main` itself**: `tournamentTurnClock.test.ts > a missed-turn forfeit in the final completes the tournament with placements` and `gameActionPersistRollback.integration.test.ts > mid-hand move: broadcasts before persist` ("step4 actor hand not rolled back", expected 8 ≤ 6) |
| Client Unit Tests | 3 | 2 were a real bug of mine in #587 (the socket code imported a `.css` file, and the plain-Node behaviour-test runner cannot load CSS: `ERR_UNKNOWN_FILE_EXTENSION`); 1 on `fix/mp-rejoin-after-server-shutdown` whose cause I could not isolate from the log (*unverified*) |
| Lint | 2 | Warning budget (50) exceeded by new `console` warnings: deterministic |
| Weekly `security-posture.yml` | 3 weekly failures in a row | One finding (`review_completion_jobs.user_id` SET NULL); migration merged in #589 but **not applied** |

Locally, two `devtools/` tests are timing-sensitive under coverage (`recordClientPolicyCorpus.test.ts` "hard", `replayRecordedClientPolicy.test.ts`); both are known (`AGENTS.md`).

### 4c. Recommended quarantine policy

1. **Definition.** A spec is *flaky* if it fails on attempt 1 and passes on retry, or fails with no related code change, in **at least 2 of the last 20 runs on `main` and PR branches combined**.
   Deterministic gates (bundle ratchet, lint budget, type check, architecture, unit tests) are **never** quarantined: they are fixed or their baseline is moved in a labelled commit.
2. **Mechanism.** Tag the spec `@quarantine` in its title (Playwright `--grep-invert @quarantine` in the blocking job; a second, non-blocking job runs `--grep @quarantine` with `retries: 0` and posts its failures to the run summary).
   Quarantining is a one-line PR with the failure link in the description. The CI Gate ignores the quarantine job.
3. **Cost of being quarantined.** Each quarantined spec has an owner and an expiry of **7 days**; at expiry it is fixed, rewritten, or deleted. More than **3** quarantined specs at once blocks new feature PRs (only fixes merge).
4. **Retry hygiene.** Keep `retries: 1`, but fail the job when a *new* spec file is flaky in a PR (run changed specs with `--repeat-each=10` and no retries): new tests must be 10/10 before they join the suite.
5. **Budget and visibility.** Publish the flaky list from the Playwright summary on every run (the annotations already contain it); track per-spec flake rate weekly. Target: Playwright job failure rate under 5%, retry-pass rate under 10%.
6. **Today's candidates (rates above):** quarantine `private-lobby-short-landscape` (57% retry-pass) and `board-camera-ends` (13% to 34% failing) *immediately* and fix them with owners; watch `multiplayer-in-match-reconnect`.
   Do not quarantine `multiplayer-in-match-reconnect` blindly: it covers the one flow (refresh mid-match) that real players hit.

## 5. Environments

### 5a. What connects to what today

| Environment | Server | Database | Evidence |
|---|---|---|---|
| Production site (`playracehorse.com`, Vercel project `racehorsedoms`) | `racehorse.onrender.com` | Production Supabase (ref `fisfadjqllojdzibcdfx`) | `vercel.json` CSP `connect-src`; `client/src/lib/gameServerUrl.ts` (`KNOWN_PRODUCTION_GAME_SERVER_URL`) |
| **Vercel PR previews** (two Vercel projects, `racehorsedoms` and `racehorsedominoes`, each builds every push) | **Production Render** | **Production Supabase** | Every PR head has `Preview – racehorsedoms` and `Preview – racehorsedominoes` deployments (GitHub deployments API for #595 `c81e4d38`). `server/src/http/corsOrigins.ts` explicitly allows the team's preview URLs to call the production server. `docs/guardrail-5-staging-canary-scoping.md` Option A: "a client preview still talks to production Render + production Supabase". The Vercel dashboard values for the Preview scope were **not seen** (*unverified*) |
| CI (Playwright, mobile reachability, MP soak) | Started in the job | **Dev Supabase** (`secrets.DEV_SUPABASE_URL`, "never production") | `.github/workflows/ci.yml` lines 286-290, 339-343, 447-453; `docs/ops/dev-supabase-project.md` §6 |
| Local dev, local tests, scripts | Local | Dev Supabase, enforced | `server/src/platform/env/productionSupabaseGuard.ts` refuses the production ref in dev servers, vitest, Vite and user-creating scripts; **it skips itself when `NODE_ENV=production`, `RENDER` or `VERCEL` is set**, i.e. exactly on hosted staging. What is in a developer's own `.env` is *unverified* |
| Scheduled: `gen-puzzles.yml`, `security-posture.yml` | n/a | Production, by design (read-only for the second) | `dev-supabase-project.md` §6 |
| `seed-dev.yml` | n/a | Dev | same |

**There is no staging that is not production.** Consequence: anyone who opens a PR preview URL plays against real accounts and real ratings (rated games write `ranked_games`). Whether previews are
protected behind Vercel login is a dashboard setting I could not see (*unverified*).
Also found: the second Vercel project (`racehorsedominoes`) duplicates every build; which one serves the production domain is not stated in code (the docs say `racehorsedoms`).

### 5b. Why the earlier "do not build a second server" decision (D-26) needs revisiting, and its limit

D-26 (2026-09-08) rejected a second Render service on three grounds: about $7 a month, a permanent second schema to keep in sync, and "would not have caught AD-1, SA-6 or DF-STALE-1". Two things changed: the dev
Supabase project now exists (since 2026-10-06) and CI already runs on it, which removes most of the "second database" burden; and a launch with live players makes a place to try a PR before 100% of traffic more valuable.
D-26's schema-drift point still stands: the dev project must be built from a **production schema dump**, not by replaying migrations (`dev-supabase-project.md` §2), and it will still not catch drift on production itself.

### 5c. Smallest safe staging

**Hard prerequisite: production must leave the free Render plan first (launch item O4).** `docs/ops/hosting-cost-plan.md` line 76: Render's free tier is "750 instance hours per workspace ... one always-awake service ≈ 744 h:
**fine with exactly one free service**". Production is kept awake 24/7 by a monitor, so it already uses 744 of the 750 hours; any hour a free staging service is awake pushes the workspace over, and Render
suspends free services until the month ends, which would take production down (*the exact suspension behaviour is the provider's and I have not tested it*). With production on a paid always-on plan, a free staging service is $0.

Design:

```
PR branch -> Vercel Preview (project racehorsedoms)  --VITE_SERVER_URL-->  Render "racehorse-staging" (free, sleeps)  --> Supabase racehorse-dev (free, already exists)
main      -> Vercel Production                        --->                Render "racehorse"                         --> Supabase production
```

What you must set (nothing here has been done):

**Supabase (project `racehorse-dev`, org `racehorse-dev`)**
1. Authentication > URL Configuration: add Redirect URLs `https://racehorsedoms-*-olivers-projects-3706e148.vercel.app/**` (keep `http://localhost:5173/**`). Leave "Confirm email" off (already, per `dev-supabase-project.md` §1).
2. Confirm the dev schema matches production (`dev-supabase-project.md` §2, a fresh schema dump) before the first staging deploy, and again after every production migration.
3. Create two staging test accounts (the daily `seed-dev.yml` already keeps the project awake and seeded).

**Render (new web service `racehorse-staging`, same repo)**
1. Branch: `staging` (auto-deploy). To deploy a PR: `git push origin <pr-branch>:staging` (a throwaway branch pointer; it is never merged). Alternative if preferred: manual deploy of a chosen commit from the dashboard.
2. Copy build and start commands and region from the production service (*the dashboard values were not visible to me*); plan **Free**.
3. Environment variables (names are in `server/src/envSchema.ts`; the three `requiredEnv`/`recommendedEnv` groups are checked by `/ready`):
   `NODE_ENV=production`; `SUPABASE_URL` and `SUPABASE_SERVICE_KEY` = the **dev** project's; `SERVER_URL` = the staging service URL; `CLIENT_URL` = the staging preview alias; `CORS_ALLOWED_ORIGINS` = the staging preview origin;
   `ADMIN_SECRET` and `DAILY_PUZZLE_CRON_SECRET` = **new values, not production's**; omit `SENTRY_DSN` (or use a separate Sentry project); leave `TOURNAMENTS_ENABLED`, `FRITZ_CUP_ENABLED`, `RUM_*` and all `REVIEW_*` unset (off); leave `IDLE_FORFEIT_ENABLED` at its default; add
   `DEPLOY_ENV=staging` (see the guard below).
4. Do not point the production uptime monitor at it. Staging should sleep.

**Vercel (project `racehorsedoms`, Environment Variables, scope = *Preview* only; Production scope untouched)**
1. `VITE_SERVER_URL` = `https://racehorse-staging.onrender.com`; `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` = the dev project's; `VITE_POSTHOG_KEY` and `VITE_SENTRY_DSN` = empty so previews send no analytics.
2. Disable previews (or delete) the duplicate project `racehorsedominoes` so each push builds once.
3. In Deployment Protection, require Vercel Authentication for previews (so strangers cannot use a preview), *unverified whether it is already on*.

**Repo changes this needs (small, one PR, not made here)**
1. `vercel.json`: add `https://racehorse-staging.onrender.com` and `wss://racehorse-staging.onrender.com` to `connect-src` (this widens the production CSP by one origin we own; the alternative, a preview-only CSP, needs `vercel.ts`).
2. `productionSupabaseGuard.ts`: it skips itself on `RENDER`/`NODE_ENV=production`, so a mis-set staging service could be given production keys silently. Make the server refuse to start when `DEPLOY_ENV=staging` and the Supabase URL contains the production ref (~2 hours with a test).
3. Optional: a PR workflow that comments the preview URL and runs the smoke checks from `smoke-test.yml` against it.

Cost: $0 once O4 is done. Effort: about 6 hours engineering plus about 1 hour of dashboard work. Until then, use the existing local path: dev server + dev Supabase + the Playwright suite.

## 6. Guardrails

### 6a. What `npm run check:architecture` enforces today (22 invariants, `client/scripts/checkArchitectureInvariants.ts`; CI)

INV-01 runtime ownership; INV-02 session purity; INV-03 registrar purity; INV-04 projection purity; INV-05 recovery isolation; INV-06 runtime dependency direction;
**INV-06b dependency-cruiser boundaries** (`multiplayer-arch`, `multiplayer-cycles`); INV-07 socket registry completeness (48 raw events, 5 normalized routes, 11 tournament events);
INV-08 singleton runtime; INV-09 React boundary; INV-10 documentation drift; INV-11 server socket registrar boundary; INV-12 no `.bak` files; INV-13 Daily Fritz score trust; INV-14 god-file LOC caps;
INV-15 guarded floating imports; INV-16 shared rating-constant parity; INV-17 idempotent `ranked_games` writes; INV-21 idempotent `game_reviews` writes; INV-18 strict-by-default verifier options;
INV-19 reuse-first published-challenge writes; INV-20 review-engine node-import boundary.
Other CI guardrails: bundle ratchet (total and per-chunk, 1,000 B tolerance), CSS ratchet (`!important` 2,753, hex 940, gradients 373), lint warning budget 50, env-var registry test (`envSchema.test.ts`),
weekly cascade-delete check and security posture, `check:cascade-delete`.

**The local gate is broken in every worktree (Verified).** INV-06b fails with `ENOENT .../.claude/worktrees/packages/game-core/dist/index.js`: the shared `node_modules` symlink resolves `@racehorse/game-core` to a directory outside the worktree, so
dependency-cruiser cannot read its `dist`. It passes in CI. The effect is that `check:architecture` prints "NOT CERTIFIED" on every local run, which teaches people to ignore it.

### 6b. Five more rules, each tied to a real bug

| # | Rule | The bug it would have prevented | Cost |
|---|---|---|---|
| 1 | **No raw `setTimeout`/`setInterval` in server game-state code** (`server/src/multiplayer`, `scheduledTournament`, `matchmaking`, `rooms.ts`); use `processTimeout`/`processInterval`. There are **12 raw sites today** (`roomLivePersistence.ts` 3, `scheduler.ts` 2, `tournamentTurnClock.ts`, `roomSocketAttach.ts`, `roomForfeit.ts`, `liveSaveRetry.ts` and others) against 19 files that already use the helpers | #587's independent review found the idle-forfeit timers would fire during a shutdown drain (`processLifecycle.ts`: "Server replacement must not manufacture disconnect forfeits"). `tournamentTurnClock.ts` still has the same weakness | 4 hours, low risk |
| 2 | **Modules reachable from a plain-Node entry point (`*.behaviorTests.ts`, `run-behavior-tests.mjs`) may not import CSS or other assets** | #587 CI failure: `useRoomSocketSync.ts` imported a banner that imported `OpponentDisconnectBanner.css`; the behaviour-test runner died with `ERR_UNKNOWN_FILE_EXTENSION` (twice) | 3 hours |
| 3 | **Every migration applies, in byte order (`LC_ALL=C`), to an empty Postgres, and the result matches the committed schema manifest** (CI job with a Postgres service) | Root of AD-1 and SA-6 (schema drift). Found again this week: `setupIdentityAuditDb.sh` fails on a clean checkout in two ways (locale-dependent glob order; `2026-11-02_guest_play_g2b.sql` needs `auth.users.is_anonymous`, absent from the repo's fixture) | 5 hours |
| 4 | **No build artefacts or dependency directories tracked** (extend INV-12 beyond `.bak`: `node_modules/`, `.build/`, `dist/`, `*.log`) | `node_modules` in the initial commit (`92b04591`); `.build/` files in #593 (`59486b38`) | 1 hour |
| 5 | **No fixed sleeps in e2e specs**: fail on a *new* `waitForTimeout` (ratchet the existing 148) and require changed specs to pass `--repeat-each=10` | The spec-flake table in section 4a; `waitForTimeout(300)` was the only guard in #585's layout spec until its review | 3 hours |

Also worth a ratchet but not a rule: any edit to `client/bundle-ratchet-baseline.json` must come in a commit whose message contains `BASELINE` and the measured before/after, and may not change the file in a commit that also changes code (done by hand six times this week; a bot could check it).

### 6c. Proposed definition of done (text for `CLAUDE.md`; not applied by this PR)

> A change is done when all of these are true, and the PR says so item by item (with "not verified" for anything that is not):
> 1. **A failing test existed first** (shown failing on the old code), and the change adds no flaky test (new Playwright specs pass `--repeat-each=10`).
> 2. **CI Gate is green with no check skipped or overridden.** A failed job is re-run at most once; a second failure is read and explained, not re-run.
> 3. **Bundle impact is stated.** If the ratchet fails, one labelled `BASELINE` commit raises only what was measured (CI-equivalent build), never more than 1.5 kB, with the before and after numbers.
> 4. **Behaviour that touches rated games, money-like paths or persistence ships with a kill switch** (an env flag registered in `envSchema.ts`) and a stated rollback.
> 5. **Rules changes** (anything in `packages/game-core`) update the golden digests deliberately and say what changed in play.
> 6. **Independent review** for server multiplayer, rating and persistence changes, with findings fixed or reported.
> 7. **After merge, for code PRs:** `/healthz`, `/ready`, `/health`, the public daily endpoints, the Vercel deploy and the smoke test are checked on the new commit; anything unhealthy stops the queue.
> 8. **Docs move with the code:** `docs/multiplayer-status.md` for multiplayer, `docs/LAUNCH_V1.md` for launch items, the owner checklist for anything the owner must do.
> 9. **Nothing generated is committed** (builds, `.build/`, `dist/`, logs, screenshots outside `docs/`).

## 7. The ten highest-leverage fixes (ranked)

Effort is engineering hours; risk is the chance of breaking players; "launch" is relevance to the App Store launch (`docs/LAUNCH_V1.md`).

| # | Fix | Effort | Risk | Launch relevance |
|---|---|---|---|---|
| 1 | **Quarantine policy plus fix the two worst specs** (`private-lobby-short-landscape`, `board-camera-ends`): policy and tag mechanism (4h), find the lost-tap cause in the lobby and replace the timing assertions in the camera spec (8 to 12h). Today a third of CI runs fail and a PR costs 15 to 20 minutes per re-run | 12 to 16 | Low (tests only) | **High**: every launch fix goes through this gate |
| 2 | **Rules golden corpus, nightly seed rotation, remove the two `Math.random` defaults** (section 2d items 1 to 3) | 10 | Low | **High**: the rules are the product and have no frozen output |
| 3 | **Tests for the multiplayer client** (vitest-only figures; `LiveMatchScreen` is the real gap, see section 12): `useRoomSocketSync` (17.9%), `LiveMatchScreen` (14.0%), `socketEventBus` (20.9%) through the existing fake-socket helpers | 16 to 24 | Low | **High**: Quick Match is a v1 headline and this is its least-tested code |
| 4 | **Boot smoke test for `server/src/index.ts`, then split it**: a test that boots the server on the fake Supabase and asserts `/ready` ok, route table and socket registrars (4h); extract route wiring and boot sequence into `bootstrap/` modules (8 to 12h). 42 fix commits, 991 lines, no test loads it | 12 to 16 | Medium (boot order) | Medium to high; do the smoke test now, the split after launch |
| 5 | **Daily Fritz client**: tests for `dailyFritz/api.ts` (43.6%) and `useDailyFritzRunController.ts` (42.9%), error and resume paths | 8 to 12 | Low | **High**: first card on Home, 8 of the top 25 bug magnets |
| 6 | **Migrations-apply-clean CI job** and fix the harness drift (locale order, `is_anonymous`) | 5 to 6 | Low | Medium: needed before the owner applies the pending migrations; prevents the AD-1/SA-6 class |
| 7 | **Process timers**: migrate the 12 raw timer sites to `processTimeout`/`processInterval`, add rule 1 | 4 to 6 | Medium (rated forfeits, grace timers) | Medium: shutdown during a rated match is a real deploy event (every merge redeploys) |
| 8 | **Make the local gate trustworthy**: fix INV-06b in worktrees (or skip with a clear note), add rules 2, 4, 5 | 4 to 6 | Low | Medium: removes "NOT CERTIFIED" noise |
| 9 | **Ship less in the iOS bundle**: guard the review, tournament, guest and authoring imports with the build-time `VITE_ENABLE_*` constants so the iOS build drops about 780 kB raw; delete the 13 dead client modules (about 1,000 lines) and 3 server files | 10 to 14 | Medium (lazy import wiring) | Medium: also frees ratchet headroom; hidden code in a store binary is an App Review talking point (*unverified risk*) |
| 10 | **Staging** (section 5c), after production is on a paid Render plan | 6 plus about 1 owner hour | Low | Medium before launch, **high** after: safe iteration with real players |

## 8. Do not touch

Evidence in section 2 and the 11-01 audit's "what to keep" list. Change these only with the full test net, an explicit owner decision and an independent review:

- `packages/game-core` rules (`engine.ts`, `scoring.ts`, `invariants.ts`) and the oracle tests, **except** the deliberate additions in section 2d.
- Persistence fences and receipts: `server/src/multiplayer/roomLivePersistence.ts`, `gameActionIdempotency.ts`, `forfeitOwnershipGuard.ts`, the writer-epoch allocation, and terminal arbitration in `roomForfeit.ts` / `terminalOutcomeClaim.ts`.
- `server/src/dailyFritzVerifier.ts` and the Daily Fritz journal/transcript contract (server-derived scoring).
- The tournament orchestrator lease and CAS writes (`scheduledTournament/`), even though tournaments are off in v1.
- The bundle ratchet's logic and the CI Gate semantics; the production Supabase guard; `server/src/platform/processLifecycle.ts`.
- Migrations that are already applied; the SQL in `supabase/migrations/` is forward-only.
- The privacy manifest and the legal text approved by the owner (`client/src/legal/legalContent.mjs`).
- `packages/capacitor-keychain-storage` (session storage on iOS) and the iOS project settings pinned by `iosProjectSettings.test.ts`.
- Board geometry (`openEndsGeometry.ts` in core) and the board camera policy until the two camera specs are stable.
- `client/src/devtools/` recorded corpora and `packages/review-engine/fixtures/` (they are evidence, not clutter).

## 9. Four-week sequence

Weeks follow `docs/LAUNCH_V1.md` section 4 (week 1 starts 2026-12-21). Items marked **(product code)** must land before the week-5 freeze or wait until after launch; the rest are tests and tooling and can continue through the freeze.

| Week | Do | Why now |
|---|---|---|
| 1 (21 Dec) | Fix 1 (quarantine policy, tag the two worst specs, start the lobby and camera fixes); fix 8 (local gate noise, rules 2, 4, 5); fix 2 part 1 (remove `Math.random` defaults **(product code, small)**, golden corpus) | A trustworthy gate before anything else; the rules net is the cheapest large win |
| 2 (28 Dec) | Finish fix 1 and fix 2 (nightly seed rotation); fix 3 (multiplayer client tests); fix 6 (migrations CI job) | Quick Match is what the reviewer and first players use; the owner applies migrations in week 3 |
| 3 (4 Jan) | Fix 5 (Daily Fritz client tests); fix 4 part 1 (boot smoke test); fix 7 **(product code)** with rule 1 | Last product-code week before the freeze; timers matter for the deploy cadence |
| 4 (11 Jan) | Fix 9 **(product code, only if the freeze allows; otherwise after launch)**; dead-code deletion; fix 10 (staging) if production is on a paid plan; second full CI-health measurement | Frees ratchet headroom; staging is for the iteration after launch |

After launch: the `index.ts` split (fix 4 part 2), the Fritz engine extraction (11-01 audit P2), Zod at the socket edge (3 files use it today), and the remaining items of the 11-01 audit.

## 10. Updates to the 11-01 audit (status today)

| 11-01 item | Status | Evidence |
|---|---|---|
| P1 #2 request ids and error handler | **Done** (request ids) | `server/src/http/errors.ts` (`requestIdMiddleware`); raw `console.*` in server source 55 → **11** |
| P1 #3 remove `Math.random` defaults in core | **Done in #598** | `startNewHand(state, deck, ...)` and `shuffleTiles(deck, rng)` take required arguments; the server's randomness is `server/src/multiplayer/randomDeck.ts` |
| P1 #4 client geometry copy → core | **Done** | `client/src/game/openEndsGeometry.ts` re-exports core |
| P1 #6 Zod at the edges | **Barely started** | 3 files import `zod` |
| P1 #7 typed, versioned wire protocol | **Partial** | `PROTOCOL_VERSION` handshake exists in `packages/game-core/src/protocolVersion.ts`, report-only mode |
| P1 #8 idle forfeit | **Done** | #587 (`b45dbbaf`), kill switch `IDLE_FORFEIT_ENABLED` |
| P1 #14 CSS ratchets | **Done**, numbers moving the right way | `!important` 2,823 → 2,753; gradients 406 → 373; hex 939 → 940 |
| P1 #10 delete dead code | **Open** | section 3c |
| P2 extract the Fritz engine | **Open** | client 1,932 and server 741 lines still separate |
| God-files | **Unchanged or larger** | `botHeuristics.ts` 1,932; `generatePuzzles.ts` 1,786; tournament `engine.ts` 1,700; `roomLivePersistence.ts` 1,765 (was 1,621); `rooms.ts` 1,559 (was 1,509); `server/src/index.ts` 991 |
| Walnut references | **Not like-for-like** | 46 files under `client/src` mention it today (the 11-01 count of 32 was CSS files only) |

## 11. What this audit did not verify

Vercel and Render dashboard settings (Preview-scope variables, deployment protection, build commands); the contents of any developer's local `.env`; whether production still lacks a `matchmaking_matches` constraint
(the weekly cascade check lists 1 finding, so it appears so); the Render free-tier suspension behaviour; the cause of the remaining `board-camera-ends` and lobby flakes; the cause of the one unexplained
client-unit failure on `fix/mp-rejoin-after-server-shutdown`; any behaviour on a real iPhone. Coverage was measured once, locally; CI rates describe a four-day window.

## 12. Corrections and updates since publication (2026-12-18)

- **Coverage of the multiplayer client was understated (sections 0, 1c and fix 3).** The 17.9% (`useRoomSocketSync.ts`) and 20.9% (`socketEventBus.ts`) line figures came from `vitest --coverage`, which does not see the plain-Node `*.behaviorTests.ts` / `*.invariantTests.ts` suites that `npm run test:all` runs in CI. `socketEventBus.ts` has five of them (`dedup`, `concurrency`, `episodeOrdering`, `transportReplay`, `memory`) and `useRoomSocketSync.ts` is exercised by several more through the recovery-machine suites. So "the least-tested code in Quick Match" was overstated for those two files. What was true: the small room-event handlers in `useRoomSocketSync` had no test, and `LiveMatchScreen.tsx` (1,049 lines) still has one (`GameOverOverlay.rematch.test.tsx`), which is the real remaining gap. The vitest-only number for `useRoomSocketSync.ts` is now 26.8% after `useRoomSocketSync.rawHandlers.test.tsx` (32 tests).
- **`server/src/index.ts` now has a boot smoke test** (`server/src/bootSmoke.test.ts`, 8 tests: it starts the real entry point with no database, checks the health routes, a Socket.IO handshake, CORS, a 404 and a clean SIGTERM exit).
- **`client/e2e` was never typechecked** (not in section 6). It is now (`tsconfig.e2e.json` and `tsconfig.e2e-harness.json`, part of `npm run typecheck`). That gap is how a game-core signature change (#598) broke seven e2e call sites that only Playwright could find.
- **The Perf Budgets Tier 1 "Daily Fritz checkpoint bytes" failures on `main` were a stale floor**, not a flaky product (the bytes track the checkpoint post count, 4 or 5 per run; the floor sat between the two). See #601.
- **Both flaky specs in section 4a were load-dependent and did not reproduce locally** (lobby 320 of 320, camera 150 of 150); the quarantine run is gathering the evidence. The `compact-touch-targets` flake had a different cause from sleeps: a 120 s test budget below the test's own worst case (#601).

### 12e. Daily Fritz: Fritz's tile strip overlapped the GAME pill in plain web (fixed 2026-12-21)

**Who sees it.** Only plain web: a desktop or laptop browser whose window is short and wide (height 430 px or less, width 600 px or more), which is the layout the plain-web rules below it target. Phone browsers (the `rh-web-phone` layout) and the installed app (`rh-native`) never overlapped, before or after; their measurements are identical in both runs (12 of 12 rows match). Tablets and normal desktop windows are taller than 430 px and are not in this layout.

**Measured on the real Daily Fritz screen** (`e2e/daily-fritz-hud-clearance.spec.ts`: the real `/daily-fritz` start through the e2e server, the real match screen and the real `daily-fritz-progress-pill`, not an injected pill; Fritz's strip padded to 7 (the deal), 9 and 14 tiles for one measurement; status label set to its longest text, "Fritz is thinking…"). Before the fix, CI (Linux) overlap with the pill: 60 px at 667x375 and 36 px at 740x360 already with the 7-tile deal, and 34 px and 35 px at 844x390 and 932x430 with 14 tiles; local (macOS) 54, 30, 28, 29 px. After: clear by 8 px or more in every case. A single run with the fix is 20 s; the repeat job passes it 10 times.

**Cause.** The plain-web rules sized the strip for the status pill alone. In Daily Fritz the "GAME n" pill sits in the same centred cluster to the left of the status pill, which moves the cluster's left edge about 77 px towards the strip (the earlier note in `match-live-theme.css` listed this as an unmeasured limit).

**Fix** (`client/src/match/match-live-theme.css`, Daily Fritz plain-web rules only): from 844 px wide the strip is capped at 210 px; below 844 px the pill shows only its number (the word GAME stays in the DOM, visually hidden, so screen readers still read it), which narrows the pill, and the strip is capped at `50vw - 265px` with a 1 px tile gap (through a new `--rh-rack-gap` custom property read by the existing short-landscape rule, so no new `!important`). What a user sees at 667 px wide: Fritz's 14 tiles are about 5 px wide each (they were already shrinking to 3 px), and the pill reads "1" instead of "GAME 1". Screenshots (before and after, 14 tiles, longest label): `docs/polish-audit/daily-fritz-pill/`. Bundle: the minified stylesheet grows by 1,037 bytes raw and 98 bytes gzip. Not changed: tiles, the strip's markup, any game logic.

**Not verified:** real phones (the phone-browser and app layouts were measured in Chromium with the class forced, as the other compact-landscape specs do); WebKit; widths below 650 px (the 44 px floor wins there and the strip can touch the pill); the tournament HUD, which uses other columns.

### 12c. Quarantine cleared (2026-12-21): both remaining specs rewritten

- **`private-lobby-short-landscape`: rewritten on the socket-free lobby harness.** The quarantine job's own evidence from a failed run (568x320) showed the Socket.IO handshake completing at +1.7 s and then no further browser-side event for the rest of the run, with the page stuck on "Connecting… 0 online": a setup problem in the live connection, not a layout problem. The spec's purpose is geometry, so it now mounts the real `PrivateMatchLobbyScreen` (room phase, host alone, "Waiting for opponent") in `e2e/harness/private-lobby.html?seat=host&players=1`, in the phone-browser layout (`rh-web-phone`, touch), at the same four sizes, with the same reachability checks plus a real tap on Leave Room (the harness counts it). A negative control (a 568x240 viewport) makes it fail. **Coverage that moved:** the live create-lobby round trip at these sizes (hub tabs, the `room:create` ack, the room screen arriving) is no longer exercised here; it remains in `mobile-390.spec.ts` and the multiplayer specs at phone-portrait and desktop sizes. **Not covered, and not measured:** the installed-app lobby footer at 568x320 (a first attempt in the app shell showed the Waiting button below the 320 px viewport in the harness; whether the real app has the same layout was not established); the 3 iPhone landscape sizes of the app shell are measured by `lobby-and-game-over-clarity.spec.ts`. **The stuck "Connecting…" itself is not explained** (the transport was up; the page never left connecting); if it is a product bug it needs its own investigation.
- **`tile-flight` clack test: reference changed.** The old assertion compared the sound's start with the last frame seen by a `requestAnimationFrame` sampler, which is starved when the runner is loaded. Under 12 CPU burners and 4 workers the old assertion failed 1 of 20 ("clack minus landing = 2451 ms") and the new one, which compares the clack with the landing ring (added by the same impact callback, recorded by a MutationObserver) and the tap with "not at take-off", passed 20 of 20. This supports, but does not prove, that the CI failure of 2026-12-19 was the sampler and not the audio path.

### 12d. Why the private lobby stuck on "Connecting…" in CI: investigation (2026-12-21)

**Verdict: cause not proven; not reproduced; a latent fault exists in the code that could produce exactly this, reachable only if the connection host unmounts while the first handshake is in flight. No evidence a real user has hit it. App fix recommended, not built (Tier C).**

What the CI failure showed (section 12c): the Socket.IO handshake completed at +1.7 s, then no further browser-side event, and the page stayed on "Connecting… 0 online". 1 failure in 40 no-retry repeats; never reproduced locally (320 of 320).

What the code does (`client/src/multiplayer/`):
- The UI says "Connecting…" while App-level state `isConnecting` is true (set in `useSocketConnectionState`, owned by `App.tsx`, not by the connection hook). It leaves that state only through the socket handlers (`connect`, `disconnect`, `connect_error`: `registerMultiplayerConnectionSocketHandlers.ts`) or `disconnect()` (`useMultiplayerConnection.ts:680`).
- `establishSocket` returns immediately when `isConnecting` is true (`useMultiplayerConnection.ts:525`), and so does the lazy auto-connect effect (`:711`).
- The unmount cleanup of `useMultiplayerConnection` (`:583-603`) removes every listener from the socket, disconnects it, clears `socket` and `isConnected`, **but does not clear `isConnecting`**.
- Together: if the host component unmounts while a handshake is in flight and mounts again, the new instance sees `isConnecting === true`, never creates a socket, and nothing will ever clear the flag. The screen shows "Connecting…", after 5 s changes to "Waking up game server… Retrying automatically…" (nothing is retrying) and **"Retry now" calls `connect()`, which returns at the same guard**. A page reload is the only way out.
- The unmount-and-remount is exactly what React's StrictMode does in development, and what happens if the host's position in the tree changes (`useAppRoutesProps.tsx` mounts the host in two places: around a screen via `withAuthModals`, or alone as `fallbackConnectionHost`). CI and local e2e run the Vite dev server; production does not use StrictMode (`main.tsx` uses it only for a dev harness).

What I tried (local, Chromium, dev server and local game server): the first Socket.IO request held for 0, 1.5 and 4 s while loading `/multiplayer` directly; the same with in-app route changes (history navigation, then real clicks on Solo, Social, Multi) during the hold. All six runs connected ("1 online") and never showed "Connecting…" beyond the hold: one socket was created each time, so the host did **not** remount in those paths. So I could not trigger the fault, and I cannot say what remounted it in the one CI failure.

Could a real user hit it, including in the native app? Only if the host unmounts during the first handshake. Candidates, none verified: a route change between a screen that wraps the host and one that uses the fallback (not seen in the paths above); a cold or sleeping server (the handshake window is up to a minute on the free tier, which makes any remount much more likely); the app returning from the background mid-handshake. The native app runs the same code; it has no StrictMode. Likelihood in production: low, impact if it happens: the player cannot play online until they restart the app. Added to the device pass as D2 (`docs/DEVICE_PASS.md`).

**Update 2026-12-21: built as an open Tier C pull request (not merged; owner approval needed), with the failing test first: `useMultiplayerConnection.staleConnecting.test.tsx` (2 of 3 fail on main, all pass with the change).** Recommendation as originally written (app change, Tier C): in the cleanup at `useMultiplayerConnection.ts:601`, also call `scope.ui.setIsConnecting(false)`; and let `establishSocket` proceed when `isConnecting` is true but `scope.state.socket` is null (a flag with no socket behind it is stale). Failing test first: mount the host, start a connection, unmount and remount before `connect` fires, assert a second socket is created. Not verified: that this is what happened in CI.

### 12b. Status after the follow-up mission (2026-12-18)

- **Camera spec (`board-camera-ends`): root cause found and fixed (#605).** The flat 30 px single-frame limit was too tight: a legitimate 86 px glide failed at 37.1 px on CI (always placement 1). It is now a share of the glide (below 0.55 for glides of 20 px or more) plus an absolute 60 px ceiling. Calibrated on 384 placements per mode (legitimate worst case 0.24 locally, 0.37 under 4x CPU, 0.43 on CI; teleports at least 0.61, none of 376 below 0.55); verified on the desktop profile and with a camera forced to snap, which fails. It passed its 10 no-retry repeats in CI.
- **Lobby spec (`private-lobby-short-landscape`): partly fixed, still quarantined (expiry 2026-12-25).** The setup helper accepted the pre-connection placeholder "0 online" as connected; it now needs at least 1 online and gives a stalled handshake 60 s. That removed one failure mode, but 1 of 40 no-retry CI repeats still never showed the Create lobby tab, so it did not reach 10 of 10. The spec records what the browser saw of the socket; the next quarantine-job failure should show why. I did not find why one connection stalls for 40+ seconds (the server log showed no lag or limiter).
- **Playwright reuses a server already running on port 3001**, so a local run with a developer server up tests against that server's production rate limits (the lobby spec then failed 12 of 80 for a reason that does not exist in CI).
- **Correction (rate-limited room creation):** an earlier version of this section said a rate-limited `room:create` is silent. It is not: the client throws `rate_limited` from the create ack and shows "You are doing that too quickly. Wait a few seconds, then try again." for 3.5 s on both create paths, and `multiplayerRoomActions.spectateCreateErrors.test.tsx` pins it. What was seen was only the console warning `unhandled raw event rate_limited`. Not verified: that the toast is visible in the short-landscape private lobby.
- **`LiveMatchScreen` has state tests (#606):** 20 tests of the real screen (turn, pre-game draw, opponent-disconnected banner, our own reconnect and retry, idle-forfeit warning, rematch, game over), validated with six mutants. Not covered: tournament game over, hand reveal, score track, history scrubber, layout. The opponent banner has no countdown (the server sends no deadline); the only countdown is the idle-forfeit one.
- **Sleep removals (#601, and the follow-up that reintroduces `compact-touch-targets` and `journey-stage1-foundations`):** the 10x no-retry gate failed 3 of 970 runs in those two specs. Causes found by reproducing under CPU load (6 burners): the draw test asserted an exact hand-size sequence that depends on how many draws land between two samples, and the played-down test inferred "a new hand" from a tile-count jump between two samples; both now assert what they are for. The journey sprint test lost its first Escape in about 2 of 60 loaded runs (the keydown reaches the document; a second press closes it); the test now presses again. **Open product question, cause not established:** why the first Escape does not close `PuzzleSprintModal` (a candidate is `Modal`'s listener re-subscribing on every render because `handleExit` is a new function every clock tick). `board-camera.spec` had a flat 20 px single-frame limit on raw per-sample steps that failed a legitimate 26 px step on CI; the probe now scales stalled frames down and the limit is 25 (legitimate max 18 px, a snap 55 px or more). The `tile-flight` clack test is quarantined (expiry 2026-12-26).
- **iOS surfaces (#604):** green except Perf Budgets Tier 1; simulator-verified for Home, the Single Player hub, Quick Match loading and Play vs Fritz; Daily Fritz (needs sign-in) and a result screen were not reached.
