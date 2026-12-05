# Board collision baseline (stage 1 of 3: measure only)

Measured 2026-11-30. No routing or layout behaviour changed in this PR. Stages 2 (route arms around collisions) and
3 (space unrelated chains apart) follow as separate PRs.

## What is measured

`boardQualityMetrics.ts` now reports, per placement, on the same layout engine and viewport profiles as the camera baseline:

| Metric | Meaning |
| --- | --- |
| `overlappingTiles` | tile pairs whose footprints overlap (any is a defect); `crossChainOverlaps` is the subset between different chains |
| `blockedOpenEnds` | open ends whose drop zone sits under an existing tile, so it cannot be tapped (zones laid out for every open end) |
| `unrelatedTouching` | tile pairs that are NOT neighbours in a chain yet sit within 0.2 units (the widest real join), so they read as joined |
| `minUnrelatedGap` | the smallest such gap (per layout, `measureCollisions`) |

Related tiles = neighbours on the same line or arm, or an arm's first tile directly against a double. An overlap is never a join.

## Regression fixture

`crossChainCollisionBoard()` (boardRoutingFixtures.ts) is the desktop board from the report, hand-built through the real
engine (no match id): 5-5 and 2-2 on the main line 3.3 units apart; 5-5 rises 5|4, 4-4, 4|1; 2-2 rises 2|6, 6-6, 6|0; 4-4's
right arm is 4|0. On desktop 4|0 (x 0.55..) lies under 6-6 (x 1.65, same height): 1 overlapping pair, and two blocked open
ends (4-4's right arm and 6-6's own left arm). `boardQualityMetrics.test.ts` pins this; the routing PR must change that
pin to zero on purpose.

## Corpus (seeded engine games, 4 policies x 2 variants x 40 games = 2297 hands, 37,061 placements per profile)

| Profile | Layout | Overlap | Blocked open end | Unrelated touching |
| --- | --- | --- | --- | --- |
| desktop-1512x982 | desktop | 0.1% | 0.5% | 0.2% |
| laptop-1280x720 | desktop | 0.1% | 0.5% | 0.2% |
| phone-932x430, phone-844x390 | phone | 0.0% | 4.5% | 0.8% |
| native-932x430, native-844x390 | phone | 0.0% | 4.5% | 0.8% |

(shares of placements with at least one occurrence.) Reproduce: `BOARD_CAMERA_REPORT=1 BOARD_CAMERA_GAMES=40 npx vitest run src/components/board/boardQualityMetrics.test.ts` from `client/` (the `COLLISIONS` column).

Reading it:

- Desktop overlaps are rare in random play (about 1 placement in 1000) but real, and blocked open ends are 5x more common than overlaps.
- Phones never overlap tiles (the bend limit keeps arms short) but 4.5% of placements have an open end whose drop zone lies under a bent arm or main-line tile; the 4.5% includes arms that have not started yet. That is the larger exposure.
- The corpus is random/greedy play, not curated dense boards, so these are lower bounds for the hands that matter (several doubles).
- Tile positions: `reflow` is 0.0% on desktop and 0.3% on phones, unchanged by this PR (no layout code touched).
