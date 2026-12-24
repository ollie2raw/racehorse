# Bot heuristics package home (roadmap L8, part 3)

Post-launch (P2). Not started before v1; no code lands before the Jan 1 / freeze rule; slice 5 is Tier C.

Status: design only. Nothing is moved by this document. Tier A (docs). Related: `docs/design/rated-bot-authority.md` (L1, slice 3 needs a server-run bot), `docs/fritz-node-budget.md`.

## 1. Question

Where should `chooseBotMove` and what it depends on live, so that the server can run or replay exactly the Fritz engine the client plays?

## 2. Today

| Piece | Where | Notes |
|---|---|---|
| Client heuristic | `client/src/modules/fritz/botHeuristics.ts` (1970 lines) | `chooseBotMove`, `evaluateMove`, `toBotVisibleState`, tier profiles. The engine rated standalone Fritz plays. |
| Search bound | `client/src/modules/fritz/searchBudget.ts` | `createSearchBudget(ms)`: wall-clock deadline (`performance.now`) or a node count (`ms * NODES_PER_MS`, 85). Mode comes from `import.meta.env.VITE_FRITZ_NODE_BUDGET`; node mode is the default since 2026-12-23, `=0` restores time. |
| Draw-cost helper | `client/src/modules/fritz/publicDrawCost.ts`, `server/src/bot/publicDrawCost.ts`, `packages/game-core/src/botHeuristics.ts` (29 lines) | The only part already in game-core. Misleading name: `game-core/botHeuristics.ts` is two small functions, not the engine. |
| State and moves | `client/src/modules/match/runtime/botEngine.ts` (`BotMatchState`, `getLegalMoves`, `applyPlayMove`) over `gameCoreAdapter.ts` | Client wrapper over game-core's engine; carries client-typed boards and a missing-pip evidence type. |
| Official policy | `packages/game-core/src/fritzPolicy.ts` (260 lines) | What the Daily Fritz verifier and `RATED_BOT_POLICY_REPLAY` replay. Deliberately a different, simpler policy than the live heuristic; it is not the engine the client plays. |
| Self-play harness | `client/src/modules/fritz/fritzSelfPlay.ts` | Seeded deals and seeded tie-breaks; only the search bound is non-deterministic in time mode. No golden digest yet. |

## 3. What `botHeuristics.ts` depends on

Measured by reading the file (not by running it):

* `Math.random`, `Date.now`, `localStorage`, `window`, `document`: none. Randomised choices use `createStatePrng(state, label)`, a hash of the position, so the same position gives the same draw.
* `performance.now`: 2 direct reads in `botHeuristics.ts` for the dev timing log, which do not affect moves; 3 reads in `searchBudget.ts`. In node mode they only feed statistics. In time mode the deadline read at `searchBudget.ts:77` does decide when a search stops, so it affects moves.
* `import.meta.env`: 2 reads in `botHeuristics.ts` (`DEV`, to enable timing logs) and 1 in `searchBudget.ts` (the node-budget flag). These do not exist in a Node/CommonJS server.
* `logger` (`client/src/utils/logger.ts`, imports `@sentry/react`): 1 call, a dev timing line. Not acceptable inside a shared package.
* `botEngine.ts`: the real coupling. `BotMatchState`, `getLegalMoves`, `previewPlayMove`, `computeOpenEndsSum`, which pull in `gameCoreAdapter.ts`, the client's `openEndsGeometry.ts` and `tileUtils.ts`, and a type from `review/missingPipEvidenceAdapter.ts`.

So the move is not a pure file move: it needs a package-owned state type, a replacement for the client wrappers, and the three environment reads removed.

## 4. Proposal

New package `packages/fritz-engine` (not a subpath of `game-core`).

Reasons: `game-core` is the rules and golden-digest package, and its compiled output is hashed into a build stamp (`buildStamp.ts`); adding a 2k-line heuristic there makes every heuristic tweak a rules-package change that moves that stamp. A separate package keeps rules and tier strength independently versioned and lets the policy used for rating be pinned by version. It depends only on `@racehorse/game-core` (types, engine, `createDeterministicRandom`) and must not import client or server (enforced by INV-23, see the architecture PR of this lane).

Public surface: `chooseBotMove(state, difficulty, options)`, `toBotVisibleState`, `BotDifficulty`, `getTierProfile`, `createSearchBudget`/`NODES_PER_MS`. The options carry what the globals carry today:

* `budget: { kind: 'nodes' }` only inside the package. A `time` budget is an injected `now: () => number` supplied by the client, never read from a global. The server always runs node mode.
* `onTiming?: (ms, label) => void` replaces the logger and the `DEV` reads.
* `rngSeed?: string` extends the existing position hash, so a replay can be seeded by `(matchId, moveIndex)`.

Dependency graph after the move:

```
packages/game-core  <-  packages/fritz-engine  <-  client (UI shell, logger, time budget, dev flag)
                                                <-  server (rated bot routes, replay)
```

## 5. Determinism

* Node budget as the only budget the server uses. `NODES_PER_MS = 85` already maps a millisecond budget to a count (master endgame 90 ms is 7650 nodes, exact chain 45 ms is 3825), calibrated by `client/scripts/fritzNodeBudgetCalibration.ts`. The mapping must move into the package unchanged, otherwise tier strength shifts.
* `VITE_FRITZ_NODE_BUDGET=0` (time mode) stays a client-only rollback and is never valid for a rated game; a rated game on the time budget cannot be replayed.
* Seeded RNG: already position-derived. Keep it; add the optional match seed only if two identical positions in one match must differ, which today they do not.
* No iteration over `Map`/`Set` order that depends on insertion from unseeded sources, and no floating-point accumulation that differs between engines is expected (same V8), but the golden digest below is the proof, not this reading.

## 6. Tests

* Golden self-play digests like game-core: a fixed list of seeds times four tiers, 20 games each, digest of the full move log (SHA-256 of canonical JSON), stored in the package; `test:golden:update` regenerates it deliberately.
* The digest is recorded on the client engine before the move and must be byte-identical after. This is the gate that makes slice 2 below safe to call mechanical.
* Parity test: server-run and client-run `chooseBotMove` agree on a corpus of recorded positions (the review fixture corpus already exists in game-core).
* The existing `tierPersonality` and `searchBudget` tests move with the code.

## 7. Migration slices

| Slice | Content | Size | Risk |
|---|---|---|---|
| 1 | Add the self-play golden digest against the current client engine, node mode, no code moved. | S | Low. Proves what "unchanged" means. |
| 2 | Replace `import.meta.env` reads and `logger` in the heuristic and `searchBudget` with injected options (defaults preserve behaviour); digest unchanged. | S | Low to medium: touches about 40 importing files' call sites (count unverified) only if the signature changes, so keep defaults. |
| 3 | Introduce the package-owned `BotMatchState` and engine adapter in `packages/fritz-engine`; client `botEngine.ts` becomes a thin re-export. | M | Medium: client wrappers (`gameCoreAdapter`, `openEndsGeometry`) differ in board typing; digest and `tsc -b` gate it. |
| 4 | Move `botHeuristics.ts`, `searchBudget.ts`, `publicDrawCost.ts` into the package; leave re-export shims at the old client paths; delete the duplicate in `game-core` and `server/src/bot`. | M | Medium: bundle size and tree-shaking (client must not pull server-only code); ratchet must show zero or negative growth. |
| 5 | Server-run bot for rated standalone Fritz (L1 slice 3) calling the package. | L | High, Tier C: rating path, needs its own kill switch and owner read. Not part of this lane. |

## 8. Not done, and why

* No code is moved. The heuristic is coupled to client types, `import.meta.env` and a Sentry-backed logger, so a move now would not be mechanical, and no golden self-play digest exists to show behaviour unchanged.
* The official policy in `fritzPolicy.ts` and the live heuristic remain two policies. Which one rated Fritz is meant to play is the open L1 slice 2 ruling, not decided here.
* No change to node budgets, tier profiles or ratings.
