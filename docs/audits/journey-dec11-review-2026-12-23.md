# Review of the parked Dec 11 owner work (PR #695, `wip/owner-journey-dec11`)

Date: 2026-12-23. Report only: no product code, no merge. Tier of this PR: A (docs).
Reviewed: branch head `d092d81a` against `origin/main` `e828f22a` (a later main, `b8699e85`, is the base of this PR).

## Verdict: SPLIT (ship one tiny slice, park the rest)

- **Ship now (optional, Tier C because it is a rules statement): the 2-line How to Play scoring copy fix.** Today's copy says a player who
  goes out "score[s] the total pips left in their opponent's hand". The engine does not do that: it sums the pips, divides by 5 and
  rounds (`computeGoOutBonusPoints`, `packages/game-core/src/scoring.ts:143`, `Math.round(total / scoringMultiple)`). The branch's copy
  ("round that total to the nearest five, then divide by five. 22 pips is 4 points; 23 pips is 5") matches the engine and the
  Guided Match lesson text ("22 total pips ... 4 points ... 23 pips ... 5"). Pair it with the new
  `goOutBonusRounding.test.ts` (3 tests, pass; test-only, no engine change). Effort: under an hour plus CI. It is not a launch
  blocker by `docs/LAUNCH_V1.md` section 6 (copy that is inexact, not a crash), so it is a P1 candidate only if the owner wants the Learn
  copy truthful at submission; the Learn tab is IN scope.
- **Park: all of `client/src/journey/canonical/` (24 files, 6,900 lines, 1 fixture of 35 kB).** This is not lessons or screens. It is
  unreferenced infrastructure for a "trusted history" of Journey completions (canonical position, exact-fact evaluator, review gate,
  reviewer registry, history head, sha256). Nothing imports it on main. Journey is OUT for v1 (`docs/LAUNCH_V1.md` section 1 OUT list
  and section 3 "not blockers"), and the design has never been reviewed. By content it is Tier C (persistence and trust).
- **Park (decide with the canonical work): the `greedyHandsFacts.ts` change.** It fixes unseen-tile counting (reads every branch arm via
  `collectPhysicalTilesFromBoard`, not only `mainLine`) and throws on a duplicated tile. It touches a Journey lesson that is not shipped,
  so there is no v1 benefit; the throw could surface at runtime in an authored scenario with a duplicate. Ship only with the rest of
  Journey chapters 2 to 6.
- **Drop: `k-summary.py`** (empty file, purpose unknown).

## What the branch contains

| Area | Files | Lines | Wired into the app | Tests | Notes |
|---|---|---|---|---|---|
| `client/src/journey/canonical/**` | 24 (incl. 1 JSON fixture) | about +6,900 | no (zero importers on main) | 10 test files; 800 tests passed in the run below, across the 3 folders | trusted-history design, unreviewed, Tier C |
| `journey/lessons/greedyHands/greedyHandsFacts.ts` | 1 | +19/-2 | lesson not shipped | `greedyHandsFactsAccounting.test.ts` (new) | counting fix plus duplicate-tile throw |
| `learn/howToPlay/howToPlayModules.ts` | 1 | +1/-1 | yes (How to Play, step 3 "Scoring") | covered by `goOutBonusRounding.test.ts` indirectly only | copy now matches the engine |
| `packages/game-core/src/__tests__/goOutBonusRounding.test.ts` | 1 | +62 | n/a | 3 pass | pins rounding for totals 0 to 168 |
| `k-summary.py` | 1 | 0 | n/a | none | empty |

Total: 29 files, +7,573 / -2. The premise "five finished lessons unwired" does not describe this branch: those lessons (chapters 2 to 6,
n07) are the separate parked draft #595, not #695. This branch has no lesson content, no screens and no assets.

## Risk, size, conflicts

- Conflicts: none. `git merge-tree --write-tree` and a trial merge on `e828f22a` both completed cleanly (29 files).
- Bundle: the canonical modules have no importers, so they are tree-shaken out. Not measured. The two small edits add a few hundred bytes.
- Multiplayer, ratings, persistence: no server or rating code touched. The canonical design is about persistence of Journey history, so
  it needs a Tier C read before any wiring. No env kill switch exists for it (not needed while unwired; required once wired).
- Copy conflicts with current rulings: none found. No tier-strength claim. The only copy change makes a rules statement truthful.
- Public-repo hygiene: I read only the file names and the two small diffs, not the canonical sources or the 2,674-line fixture, so no secret scan was done.

## Evidence run

Trial merge in a throwaway worktree (since removed), symlinked `node_modules`:

- `client`: `src/journey/canonical`, `src/journey/lessons/greedyHands`, `src/learn`: 22 files passed, **4 files failed to load** with a
  PostCSS `ENOENT` for `src/styles/tokens.css`. Those are CSS-importing Learn tests that this branch does not touch; the failure comes
  from the symlinked worktree setup. I did not compare against main, so treat it as an environment artefact, not proven. 800 tests passed,
  1 expected fail.
- `game-core`: `goOutBonusRounding.test.ts` 3 of 3 passed.

## Screenshots (844x390 phone landscape, dev server, signed out, trial merge)

| File | What it shows | Defects noted |
|---|---|---|
| `docs/polish-audit/journey-dec11-review/01-learn-hub.jpg` | Learn hub, How to Play entry | The Lab card subtitle runs into the robot art; minor, pre-existing, not from this branch |
| `docs/polish-audit/journey-dec11-review/02-howtoplay-first.jpg` | How to Play step 1 after 1 s | "Core rhythm" cards look clipped, with icons overlapping the titles. May be a mid-animation frame; unconfirmed. Pre-existing |
| `docs/polish-audit/journey-dec11-review/03-journey-route-gated.jpg` | `/journey` for a non-admin | "Not available yet. Journey is being reworked and is not open yet." Truthful and consistent with the OUT list |

No screenshot of the changed Scoring step exists: my script did not reach step 3 (the second attempt landed on the sign-in dialog), and
I stopped rather than keep retrying. The copy change is evidenced by the diff and the engine test, not by a picture. There are no
lesson or chapter screens to photograph: the branch adds none, and Journey is hidden for non-admins.

## Owner decisions

1. Take the How to Play scoring copy fix (plus the rounding test) as its own small Tier C PR before the 2027-01-15 freeze, or defer it
   to after launch?
2. Park the canonical trusted-history work until after v1 (recommended), or start its design review now? It cannot ship before the freeze
   without breaking the "no added scope" rule.
3. May `k-summary.py` and the `greedyHandsFacts.ts` change stay on the branch only, with #695 kept closed?

## Not verified

The Scoring step screenshot; the full client and game-core suites on the merge; the 4 PostCSS-failing test files against main; the design
or correctness of the canonical modules (not read beyond file names, sizes and importers); bundle impact; the fixture contents;
whether `k-summary.py` matters.
