# Fritz fairness and tiers audit (2026-12-23)

Audit only: no behaviour change, no production data, no database. Supersedes the June audit (`docs/fritz-fairness-audit-report.md`) where they differ: that audit's tournament-oracle and boneyard-order findings refer to code paths that no longer exist in the places it names (checked below).

## Headline answers

1. **Hidden information: no leak found.** The search bot never sees the opponent's hand and reads the boneyard by *length only*; the Daily Fritz policy sees only its own hand and the board. No P0.
2. **Tiers are not all real.** In **Play vs Fritz** the four tiers are clearly ordered. In **Daily Fritz** all four tiers play the *same* moves (tier word changes one weight that never changed a move in 500 games), and that play is only about as strong as a plain greedy player, far below the search-bot Elite that the Daily description claims.
3. **Daily fairness: same deal = same tiles and same boneyard order; Fritz is deterministic** given the same player moves.
4. **Tier gaps (500 games each, below):** Rookie 21.6 / Standard 47.6 / Elite 66.8 / Master 77.8 win % against a fixed greedy reference. Rookie to Standard is +26 points, Standard to Elite +19, Elite to Master +11: ordered but not even; the top step is the smallest.
5. **Verdict:** fair on information; the real issues are (a) Daily tiers identical and weaker than advertised, (b) device-dependent search depth, (c) perception factors. Ranked fixes at the end.

## 1. Information each tier receives (code evidence)

| Item | Search bot (`chooseBotMove`, all non-Daily modes) | Daily Fritz official policy |
|---|---|---|
| Own hand | yes | yes |
| Opponent hand | blanked: `toBotVisibleState` `client/src/modules/fritz/botHeuristics.ts:102` (dev builds throw on access, L93-100) | not read: `scoreOfficialMove` `packages/game-core/src/fritzPolicy.ts:131-150` reads only `state.players[participantId].hand` and the board |
| Boneyard contents / order | **length only** (`estimateDrawCostForState` L466-478 uses `buildUnseenPool`; the only slice is a count decrement L1274; no indexing of boneyard tiles anywhere in the file) | not read |
| Dead tiles | not distinguished from the unseen pool (pool = full set minus own hand minus board, L226-246) | n/a |
| Draw outcomes | endgame search samples draws from the unseen pool, never the stack (L1261-1286) | n/a |
| Inference | opponent "missing pips" from the human's pre-draw open ends (`drawUntilPlayableOrEmpty`, `client/src/modules/match/runtime/botEngine.ts:634-649`) and passes; sampled hands down-weight tiles containing missing pips to 0.05 (`opponentHoldWeights` L254-262). Public information only. | none |
| Sampling | determinization from the **unseen pool** (opponent hand plus boneyard), not the true state: `sampleOpponentHands` L265-304 | none |

The June audit's "tournament endgame minimax reads the human hand" is no longer true: `server/src/bot/serverBot.ts` samples a hand and masks the real one (L304, L319-351) and has a fairness test (`serverBot.fairness.test.ts`). The June "boneyard stack order known to the AI" is also gone: draw cost uses public counts (`client/src/modules/fritz/publicDrawCost.ts`). Not re-verified: the tournament path at runtime (code read only).

## 2. Decision strength per tier (what actually differs)

**Which brain plays which mode:** `client/src/modules/bot-turn/botMoveResolution.ts:47` sends Daily Fritz to `chooseOfficialFritzBotChoice` (`client/src/modules/match/runtime/gameCoreAdapter.ts:411-432`, which calls the game-core policy the server verifier also uses); every other mode (Play vs Fritz, guided, ghost fallback, review) uses `chooseBotMove` (L61).

Search bot (`botHeuristics.ts`):

| | Rookie (casual) | Standard | Elite (hard) | Master |
|---|---|---|---|---|
| Scoring | immediate pts x10 + pips (L1631-1650) | immediate x60, threat, mobility, self-opportunity (L1675-1700) | strategic eval + 8 MC samples (L49) blended 0.35 + exact turn chain (45 ms budget, total tiles <= 16) | same, 20 MC samples blend 0.45, wider chain weights, two-ply worst case |
| Non-best move rate | about 34% (pBest .69, 4% fully random) L87 | about 14% (pBest .86) | about 3% (pBest .97) | 0% (pool 1, pBest 1.0) |
| Endgame | none | none | none | at 12 tiles or fewer: 16 sampled opponent hands, minimax depth 12/10/8/6 by tiles, 90 ms budget (L1735-1740) |
| Two-ply worst case | no | no | **off** (`ENABLE_TWO_PLY_WORST_CASE = false`, L56) | on (forced for master, L1888) |

Selection randomness is seeded from the position (`createStatePrng`, L197): repeatable, not fresh dice each time. Search bounds are **wall-clock by default** (`searchBudget.ts`, node mode off unless `VITE_FRITZ_NODE_BUDGET=1`), so Master/Elite depth varies by device load.

Daily Fritz official policy (`fritzPolicy.ts:140-150`): one integer score, top score always wins, ties canonical. The tier enters only as `(8 + tierWeight) * 1000` on the mobility term, tierWeight 1-4. Rookie, Standard, Elite and Master pick identical moves in our sample.

## 3. Daily fairness

- Seed: `server/src/dailyFritz.ts:79-91` (`getDailyFritzGameSeed`) and `:240-259` (`createDeterministicDoubleSixDeal`, seed `<game seed>:hand:<index>`). The deal object includes the **boneyard in order** (`packages/game-core/src/random.ts:50-70`); draws take `boneyard[0]` for both sides (`gameCoreAdapter.ts:309-311`). Same deal for every player, same draw order.
- Fritz is deterministic: the policy depends only on state and has no randomness (v2/v3 canonical ties, `fritzPolicy.ts:227-259`); the server verifier accepts any top-score play (v1-v3).
- Not Daily: Play vs Fritz shuffles with `Math.random` on the client (`botEngine.ts:215`), unrated; reload gives a new deal.

## 4. Empirics

Method: `client/scripts/fritzTierSim.ts` (this PR). Each pairing is 250 seeds, each played twice with seats swapped = **500 games to 60**, fresh shuffle per hand from the seed. Search bounds in node-budget mode (load-independent). Reference player `ref`: highest immediate score, then most pips. "off-X" = the official Daily policy at tier X. Wall time: about 25 min on 8 cores for all 7,500 games (Master pairings dominate, about 3 s per game). Win % is for A; skunk = winner with loser under 30 (Daily Fritz definition). 95% interval at n=500 is about +/-4.4 points.

| A | B | games | A win% | A avg margin (A-B) | A skunks B % | B skunks A % | avg final A/B |
|---|---|---|---|---|---|---|---|
| casual | hard | 500 | 13.4 | -21.9 | 0.4 | 22.6 | 42/64 |
| casual | master | 500 | 6.8 | -26.9 | 0.2 | 31.0 | 38/65 |
| casual | ref | 500 | 21.6 | -14.8 | 0.8 | 12.0 | 48/62 |
| casual | standard | 500 | 24.0 | -14.1 | 1.0 | 14.2 | 48/62 |
| hard | master | 500 | 37.6 | -6.9 | 3.6 | 9.6 | 52/59 |
| hard | ref | 500 | 66.8 | +8.5 | 8.0 | 2.0 | 61/52 |
| master | ref | 500 | 77.8 | +14.7 | 12.4 | 0.4 | 62/48 |
| off-master | hard | 500 | 35.8 | -7.4 | 2.6 | 5.4 | 53/60 |
| off-master | master | 500 | 30.2 | -10.4 | 1.6 | 8.8 | 51/62 |
| off-master | ref | 500 | 51.0 | +1.1 | 2.8 | 3.6 | 57/56 |
| off-rookie | off-master | 500 | 52.6 | +0.7 | 4.4 | 4.6 | 56/56 |
| off-rookie | ref | 500 | 51.4 | +1.3 | 3.2 | 3.8 | 57/56 |
| standard | hard | 500 | 34.6 | -8.3 | 1.8 | 7.0 | 52/60 |
| standard | master | 500 | 24.0 | -15.0 | 1.6 | 13.4 | 47/62 |
| standard | ref | 500 | 47.6 | -1.4 | 3.2 | 3.6 | 55/57 |

Reading it:
- **Against the reference:** Rookie 21.6, Standard 47.6 (about equal to the reference), Elite 66.8, Master 77.8.
- **Head to head:** Standard beats Rookie 76%, Elite beats Standard 65%, Master beats Elite 62%, Master beats Standard 76%, Master beats Rookie 93%. The gaps are roughly even in odds terms but the top step is smallest.
- **Daily Fritz (official policy):** Rookie, Master and the reference are indistinguishable (51-53%, margin about +1), and "off-rookie vs off-master" is a coin flip: **the tiers are identical in play**. Official-Master wins only 36% against search-bot Elite and 30% against search-bot Master.
- **Skunks:** Master skunks the reference 12.4% of games, Elite 8.0%, Standard 3.2%, Rookie 0.8%.

Limits: self-play sets the inference fields to empty (as the existing `fritzSelfPlay.ts` does), so the search bots play without their pass and draw evidence; real strength versus a human may be slightly higher. One reference player, so absolute win % depend on it. Node-budget mode differs from the shipped time budget (device-dependent). Not run: tournament server bot, human data. Seeds 1000-1249; reproduce with `npx tsx scripts/fritzTierSim.ts <A> <B> <from> <to>`.

## 5. Verdict and smallest fixes, ranked

No P0 (no hidden-information leak in code).

1. **P1, Daily tiers are one tier.** The Daily copy promises Elite strength ("Daily Fritz strength", `fritzConfig.ts` Elite description) but play is Standard-level and tiers are identical. Cheapest honest fix: change copy to match (Tier B, copy only). Making it stronger means a new policy version the verifier must accept (Tier C, owner read, and kill switch); not recommended pre-launch because every historical transcript and ghost/ratings assumption rests on the current policy.
2. **P1, device-dependent depth.** Enable node-budget mode (already built, `docs/fritz-node-budget.md`): same position, same move on every device. It changes Elite/Master strength slightly; recalibrate with this script.
3. **P2, tier spacing.** Target bands vs this reference: Rookie 20-25, Standard 45-50, Elite 65-70, Master 80-85. Only the Master step is short (77.8 and Master-vs-Elite 62%). Turning on the two-ply check for Elite would likely move Elite up and shrink the gap: do not, unless the band is wanted; Master could take wider samples.
4. **P2, perceived unfairness (no code change needed first):** score-chain turns (one move can score repeatedly and swing a game), draw luck (boneyard draw until playable can feed or starve a side), skunk rule bites (Master skunks about 1 in 8 games of the reference), and Rookie being deliberately sloppy about one move in three can read as luck. A one-line "same deal, same draws for both sides" trust line already exists (`fritzTrustCopy.ts`); surfacing the per-mode determinism in Daily is cheap.

## Owner decisions (max 3)

1. Daily Fritz strength: keep the policy and fix the copy (recommended), or plan a stronger versioned policy as post-launch Tier C.
2. Turn on node-budget mode (recommended; needs a short recalibration run and your approval since it changes strength).
3. Tier target bands above: accept or restate.
