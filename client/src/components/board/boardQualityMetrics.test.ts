import { describe, expect, it } from 'vitest';
import type { BoardState } from '../../types.ts';
import {
  playGame,
  VARIANTS,
  type Policy,
} from '../../../../packages/game-core/src/__tests__/support/engineHarness';
import { crossChainCollisionBoard, FIXTURES } from './boardRoutingFixtures.ts';
import { touchesReserved } from './boardCameraReserve.ts';
import { computeBoardLayout } from './boardLayout.ts';
import type { BoardLayout, BoardLayoutTile } from './boardLayoutTypes.ts';
import {
  BOARD_UNIT_PX,
  cameraFloorFor,
  READABILITY_CANDIDATES_PX,
  VIEWPORT_PROFILES,
  collisionsOfBoard,
  countBoardTiles,
  layoutOptionsFor,
  measureCollisions,
  measureHand,
  modelCameraFit,
  summarize,
  type PlacementSample,
  type ViewportProfile,
} from './boardQualityMetrics.ts';

const profile = (name: string): ViewportProfile => {
  const found = VIEWPORT_PROFILES.find((p) => p.name === name);
  if (!found) throw new Error(`unknown profile ${name}`);
  return found;
};

describe('boardQualityMetrics: the model matches the browser', () => {
  // Scale the real camera produced for the `longBoth` fixture (19 tiles) in the browser
  // geometry report (e2e/board-routing-geometry.spec.ts, BOARD_GEOMETRY_REPORT=1). Phones were
  // 0.17 / 0.14 before Pass 1a (bend after 1 tile + exact drop-zone bounds), then 0.30 / 0.26 with the
  // camera clear of overlays by tiles only, and 0.25 / 0.21 once drop zones are kept clear too.
  const measuredInBrowser: Array<[string, number]> = [
    // Desktop-class containers (>= 900 px wide) run vertical arms longer (boardRouting.WIDE_*): 0.29 / 0.28 before.
    ['desktop-1512x982', 0.25],
    ['laptop-1280x720', 0.19],
    ['phone-932x430', 0.25],
    ['phone-844x390', 0.21],
    // the installed app: same screen with `.rh-native`, whose compact HUD and hand dock give the board 46-47 px more height
    ['native-932x430', 0.35],
    ['native-844x390', 0.28],
  ];
  for (const [name, browserScale] of measuredInBrowser) {
    it(`longBoth at ${name} fits at ~${browserScale}`, () => {
      const p = profile(name);
      const board = FIXTURES.longBoth();
      const layout = computeBoardLayout(board, [], layoutOptionsFor(p));
      const fit = modelCameraFit(layout, countBoardTiles(board), p);
      expect(Math.abs(fit.scale - browserScale)).toBeLessThanOrEqual(0.02);
    });
  }
});

describe('boardQualityMetrics: measureHand', () => {
  it('reports no jump for the first tile and counts only placements', () => {
    const p = profile('desktop-1512x982');
    const samples = measureHand([FIXTURES.longBoth()], p);
    expect(samples).toHaveLength(1);
    expect(samples[0].maxTileJumpPx).toBe(0);
    expect(samples[0].tileCount).toBe(countBoardTiles(FIXTURES.longBoth()));
  });

  it('ignores repeated states with no new tile', () => {
    const p = profile('desktop-1512x982');
    const board: BoardState = FIXTURES.longBoth();
    expect(measureHand([board, board, board], p)).toHaveLength(1);
  });
});

describe('boardQualityMetrics: summarize', () => {
  const sample = (over: Partial<PlacementSample>): PlacementSample => ({
    tileCount: 5,
    scale: 0.3,
    tileShortEdgePx: 21.6,
    rawTileEdgePx: 21.6,
    widthNeedAtFloor: 0.5,
    heightNeedAtFloor: 0.5,
    overflowed: false,
    fillRatio: 0.8,
    maxTileJumpPx: 0,
    reflowedTiles: 0,
    scaleStepPct: 0,
    bends: 0,
    overlappingTiles: 0,
    blockedOpenEnds: 0,
    unrelatedTouching: 0,
    peakFramePx: 0,
    settleMs: 0,
    ...over,
  });

  it('computes shares and percentiles', () => {
    const s = summarize([
      sample({ tileShortEdgePx: 10, overflowed: true, maxTileJumpPx: 100, reflowedTiles: 2 }),
      sample({ tileShortEdgePx: 30 }),
      sample({ tileShortEdgePx: 30 }),
      sample({ tileShortEdgePx: 30 }),
    ]);
    expect(s.placements).toBe(4);
    expect(s.tileEdgeMin).toBe(10);
    expect(s.underPx[12]).toBeCloseTo(0.25);
    expect(s.underPx[24]).toBeCloseTo(0.25);
    expect(s.overflowShare).toBeCloseTo(0.25);
    expect(s.bigJumpShare).toBeCloseTo(0.25);
    expect(s.reflowShare).toBeCloseTo(0.25);
    expect(s.jumpMax).toBe(100);
  });

  it('summarises collision shares', () => {
    const s = summarize([
      sample({ overlappingTiles: 2 }),
      sample({ blockedOpenEnds: 1 }),
      sample({ unrelatedTouching: 3 }),
      sample({}),
    ]);
    expect(s.overlapShare).toBeCloseTo(0.25);
    expect(s.blockedEndShare).toBeCloseTo(0.25);
    expect(s.unrelatedTouchShare).toBeCloseTo(0.25);
  });

  it('is all zeros for no samples', () => {
    const s = summarize([]);
    expect(s.placements).toBe(0);
    expect(s.overflowShare).toBe(0);
    expect(s.tileEdgeMin).toBe(0);
  });
});

// ─── collisions ──────────────────────────────────────────────

const lt = (key: string, x: number, y: number, rotation: number, low = 1, high = 2): BoardLayoutTile => ({
  tile: { low, high },
  x,
  y,
  rotation,
  flipped: false,
  key,
});
const layoutOf = (tiles: BoardLayoutTile[], zones: BoardLayout['zones'] = []): BoardLayout => ({
  tiles,
  zones,
  minX: 0,
  maxX: 0,
  minY: 0,
  maxY: 0,
  bends: [],
});

describe('boardQualityMetrics: measureCollisions', () => {
  it('finds nothing on a straight chain joined at the normal gap', () => {
    const r = measureCollisions(layoutOf([lt('main-1-2', 0, 0, 0), lt('main-2-3', 2.15, 0, 0, 2, 3), lt('main-3-4', 4.3, 0, 0, 3, 4)]));
    expect(r.overlappingPairs).toEqual([]);
    expect(r.unrelatedTouchingPairs).toEqual([]);
    expect(r.minUnrelatedGap).toBeCloseTo(2.3); // 1-2 and 3-4 are not neighbours; they have real room
  });

  it('reports overlap, and flags it as cross-chain when the tiles are not neighbours', () => {
    const r = measureCollisions(
      layoutOf([lt('main-1-2', 0, 0, 0), lt('main-2-3', 2.15, 0, 0, 2, 3), lt('branch-0-1-0-4-0', 0.5, 0, 0, 4, 0)]),
    );
    expect(r.overlappingPairs).toEqual(['branch-0-1-0-4-0|main-1-2', 'branch-0-1-0-4-0|main-2-3']);
    expect(r.crossChainOverlaps).toHaveLength(2);
  });

  it('does not count edge contact as overlap', () => {
    expect(measureCollisions(layoutOf([lt('main-1-2', 0, 0, 0), lt('main-3-4', 2, 0, 0, 3, 4)])).overlappingPairs).toEqual([]);
  });

  it('flags unrelated tiles spaced like joined ones, and not tiles with real room', () => {
    // two arms of different hubs, 0.15 apart (vertical tiles are 1 wide)
    const close = measureCollisions(layoutOf([lt('branch-0-0-0-1-2', 0, 0, 90), lt('branch-1-0-0-3-4', 1.15, 0, 90, 3, 4)]));
    expect(close.unrelatedTouchingPairs).toEqual(['branch-0-0-0-1-2|branch-1-0-0-3-4']);
    expect(close.minUnrelatedGap).toBeCloseTo(0.15);
    const roomy = measureCollisions(layoutOf([lt('branch-0-0-0-1-2', 0, 0, 90), lt('branch-1-0-0-3-4', 1.6, 0, 90, 3, 4)]));
    expect(roomy.unrelatedTouchingPairs).toEqual([]);
    expect(roomy.minUnrelatedGap).toBeCloseTo(0.6);
  });

  it('treats an arm root and its double as related, and consecutive arm tiles as related', () => {
    const r = measureCollisions(
      layoutOf([lt('main-6-6', 0, 0, 90, 6, 6), lt('branch-0-0-0-6-2', 0, -2.2, 90, 6, 2), lt('branch-0-0-1-2-1', 0, -4.35, 90, 2, 1)]),
    );
    expect(r.unrelatedTouchingPairs).toEqual([]);
  });

  it('reports an open end whose drop zone is under a tile', () => {
    const zone = { position: 'right', x: 0.5, y: 0, width: 2, height: 1, dirX: 1, dirY: 0, lane: 'horizontal', key: 'zone-right' } as const;
    expect(measureCollisions(layoutOf([lt('main-1-2', 0, 0, 0)], [zone])).blockedOpenEnds).toEqual(['right']);
    expect(measureCollisions(layoutOf([lt('main-1-2', 0, 0, 0)], [{ ...zone, x: 3 }])).blockedOpenEnds).toEqual([]);
  });
});

describe('boardQualityMetrics: the desktop two-doubles collision board (regression case)', () => {
  const desktop = layoutOptionsFor(profile('desktop-1512x982'));

  it('builds deterministically through the real engine', () => {
    expect(JSON.stringify(crossChainCollisionBoard(1))).toBe(JSON.stringify(crossChainCollisionBoard(1)));
    expect(countBoardTiles(crossChainCollisionBoard(1))).toBe(12);
    expect(countBoardTiles(crossChainCollisionBoard(2))).toBe(13);
  });

  // MEASUREMENT PIN. These assertions describe today's defect so the routing PR has to change them on purpose:
  // when the collision is fixed this test must be edited to expect 0 overlaps and no blocked open end.
  it('currently overlaps: 4|0 runs under 6-6, and 4-4 has no usable right open end', () => {
    const r = collisionsOfBoard(crossChainCollisionBoard(1), desktop);
    expect(r.overlappingPairs).toEqual(['branch-1-0-1-6-6|branch-2-1-0-4-0']);
    expect(r.crossChainOverlaps).toEqual(r.overlappingPairs);
    // 4-4's right arm, and 6-6's own left arm (6-6 is a crossed double too): 4|0 sits on both drop zones
    expect(r.blockedOpenEnds).toEqual(['branch-2-1', 'branch-3-0']);
  });

  it('is the same defect with a longer right arm, and every other open end is clear', () => {
    const r = collisionsOfBoard(crossChainCollisionBoard(2), desktop);
    expect(r.overlappingPairs).toContain('branch-1-0-1-6-6|branch-2-1-0-4-0');
    expect(r.overlappingPairs.length).toBeGreaterThanOrEqual(1);
    expect(r.blockedOpenEnds).not.toContain('left');
    expect(r.blockedOpenEnds).not.toContain('right');
  });

  it('a board with room is clean (the fixtures with one hub never collide)', () => {
    for (const name of ['longBoth', 'mediumBoth', 'longHorizontal'] as const) {
      const r = collisionsOfBoard(FIXTURES[name](), desktop);
      expect(r.overlappingPairs, name).toEqual([]);
      expect(r.blockedOpenEnds, name).toEqual([]);
    }
  });

  it('measureHand surfaces the collision per placement', () => {
    const samples = measureHand([crossChainCollisionBoard(1)], profile('desktop-1512x982'));
    expect(samples[0].overlappingTiles).toBe(1);
    expect(samples[0].blockedOpenEnds).toBe(2);
  });
});

// ─── baseline report (opt-in) ────────────────────────────────
//
//   BOARD_CAMERA_REPORT=1 npx vitest run src/components/board/boardQualityMetrics.test.ts
//
// Replays seeded engine games (the same corpus recipe the routing tests use) through
// every viewport profile and prints one table. It is a measurement tool, not a gate.

const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env ?? {};
const POLICIES: Policy[] = ['random', 'scoreGreedy', 'doubles', 'branch'];
const GAMES_PER_POLICY = Number(env.BOARD_CAMERA_GAMES ?? 8);

function* hands(gamesPerPolicy = GAMES_PER_POLICY): Generator<BoardState[]> {
  for (const variant of VARIANTS.slice(0, 2)) {
    for (const policy of POLICIES) {
      for (let g = 0; g < gamesPerPolicy; g += 1) {
        const run = playGame(`board-camera-baseline-v1:${variant.name}:${policy}:${g}`, variant, policy, { keepStates: true });
        let current: BoardState[] = [];
        let lastCount = 0;
        for (const state of run.states) {
          const board = state.board as unknown as BoardState | null;
          const count = countBoardTiles(board);
          if (count < lastCount) {
            if (current.length > 0) yield current;
            current = [];
          }
          if (board && count > 0) current.push(board);
          lastCount = count;
        }
        if (current.length > 0) yield current;
      }
    }
  }
}

describe('overlay clearance on phones', () => {
  it('keeps every tile and drop zone clear of the tray and pills wherever the camera is above its floor', { timeout: 60_000 }, () => {
    // A smaller corpus than the report (3 games per policy): the CI runner is several times slower than a laptop.
    const invariantHands = [...hands(3)];
    let checked = 0;
    for (const p of VIEWPORT_PROFILES.filter((x) => x.phoneLandscape)) {
      const options = layoutOptionsFor(p);
      for (const hand of invariantHands) {
        for (const board of hand) {
          const layout = computeBoardLayout(board, [], options);
          const fit = modelCameraFit(layout, countBoardTiles(board), p);
          const input = {
            layout,
            unitPx: BOARD_UNIT_PX,
            containerWidth: p.containerWidth,
            containerHeight: p.containerHeight,
            cameraX: 0,
            cameraY: 0,
            fitScale: fit.scale,
            minScale: cameraFloorFor(p),
            reserved: p.reserved,
          };
          // At the floor the camera cannot shrink further (the board is then reported as overflowing);
          // anywhere above it, nothing may sit under an overlay.
          if (fit.scale > cameraFloorFor(p) + 1e-9) expect(touchesReserved(input, fit.scale)).toBe(false);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(500);
  });
});

const fmt = (n: number, d = 1) => n.toFixed(d);
const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

describe.skipIf(!env.BOARD_CAMERA_REPORT)('board camera baseline report', () => {
  it('prints the baseline table', () => {
    const allHands = [...hands()];
    const rows: string[] = [];
    for (const p of VIEWPORT_PROFILES) {
      const samples = allHands.flatMap((h) => measureHand(h, p));
      const s = summarize(samples);
      const late = summarize(samples.filter((x) => x.tileCount >= 14));
      rows.push(
        [
          `BASELINE|${p.name}`,
          `hands=${allHands.length} placements=${s.placements}`,
          `tileEdgePx min/p5/p50=${fmt(s.tileEdgeMin)}/${fmt(s.tileEdgeP5)}/${fmt(s.tileEdgeP50)}`,
          `late(>=14 tiles) p5/p50=${fmt(late.tileEdgeP5)}/${fmt(late.tileEdgeP50)}`,
          `under ${READABILITY_CANDIDATES_PX.map((px) => `${px}px:${pct(s.underPx[px])}`).join(' ')}`,
          `overflow=${pct(s.overflowShare)}`,
          `cannotBeWholeAndReadable(<18px)=${pct(s.unreadableShare)} (byHeight=${pct(s.unreadableByHeight)} byWidth=${pct(s.unreadableByWidth)})`,
          `jumpPx p50/p95/max=${fmt(s.jumpP50)}/${fmt(s.jumpP95)}/${fmt(s.jumpMax)} bigJump(>40px)=${pct(s.bigJumpShare)}`,
          `reflow=${pct(s.reflowShare)}`,
          `COLLISIONS overlap=${pct(s.overlapShare)} blockedOpenEnd=${pct(s.blockedEndShare)} unrelatedTouching=${pct(s.unrelatedTouchShare)} | layout=${p.phoneLandscape ? 'phone' : 'desktop'}`,
          `SPRING peakFramePx p50/p95/max=${fmt(s.peakFrameP50)}/${fmt(s.peakFrameP95)}/${fmt(s.peakFrameMax)} abrupt(>8px/frame)=${pct(s.abruptShare)} settleMs p50/p95=${s.settleP50Ms}/${s.settleP95Ms}`,
          `scaleStep% p95/max=${fmt(s.scaleStepP95)}/${fmt(s.scaleStepMax)}`,
        ].join(' | '),
      );
    }
    console.warn(`\n${rows.join('\n')}\n`);
    expect(rows).toHaveLength(VIEWPORT_PROFILES.length);
  });
});
