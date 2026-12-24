import { describe, expect, it } from 'vitest';
import { pipDiameter, pipOffsets } from './dominoPipLayout';

// Sizes in use: hand 24-68, board 84, draw overlay 52, pre-game draw 44, result card 56/48/42/36.
const SIZES = [24, 30, 36, 42, 44, 48, 52, 56, 60, 68, 84];

// Pinned copy of the pre-fix table for faces 0-5: these must never move.
const OLD_CELLS: Record<number, [number, number][]> = {
  0: [],
  1: [[1, 1]],
  2: [[0, 0], [2, 2]],
  3: [[0, 0], [1, 1], [2, 2]],
  4: [[0, 0], [0, 2], [2, 0], [2, 2]],
  5: [[0, 0], [0, 2], [1, 1], [2, 0], [2, 2]],
};

function centres(value: number, size: number) {
  const d = pipDiameter(size);
  return pipOffsets(value, size).map(({ left, top }) => ({ x: left + d / 2, y: top + d / 2 }));
}

function edgeGaps(value: number, size: number): number[] {
  const c = centres(value, size);
  const d = pipDiameter(size);
  return c.map((p, i) =>
    Math.min(...c.filter((_, j) => j !== i).map((q) => Math.hypot(p.x - q.x, p.y - q.y))) - d,
  );
}

describe('domino pip layout', () => {
  it.each(SIZES)('faces 0-5 are unchanged at size %i', (size) => {
    for (const [value, cells] of Object.entries(OLD_CELLS)) {
      const cell = size / 3;
      const d = pipDiameter(size);
      const expected = cells.map(([row, col]) => ({
        left: col * cell + cell / 2 - d / 2,
        top: row * cell + cell / 2 - d / 2,
      }));
      expect(pipOffsets(Number(value), size)).toEqual(expected);
    }
  });

  it.each(SIZES)('the 6 reads as an even 2x3 block at size %i', (size) => {
    const c = centres(6, size);
    const xs = [...new Set(c.map((p) => p.x.toFixed(6)))].map(Number).sort((a, b) => a - b);
    const ys = [...new Set(c.map((p) => p.y.toFixed(6)))].map(Number).sort((a, b) => a - b);
    expect(xs).toHaveLength(2);
    expect(ys).toHaveLength(3);
    const colSpacing = xs[1] - xs[0];
    const rowSpacings = [ys[1] - ys[0], ys[2] - ys[1]];
    expect(rowSpacings[0]).toBeCloseTo(rowSpacings[1], 6);
    // Column spacing within 25% of row spacing (the old layout was 100% apart).
    expect(Math.abs(colSpacing / rowSpacings[0] - 1)).toBeLessThanOrEqual(0.25);
    // Every pip has the same nearest-neighbour edge gap.
    const gaps = edgeGaps(6, size);
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(0.5);
  });

  it.each(SIZES)('every face is centred in the half and in bounds at size %i', (size) => {
    const d = pipDiameter(size);
    for (let v = 1; v <= 6; v++) {
      const c = centres(v, size);
      const mx = (Math.min(...c.map((p) => p.x)) + Math.max(...c.map((p) => p.x))) / 2;
      const my = (Math.min(...c.map((p) => p.y)) + Math.max(...c.map((p) => p.y))) / 2;
      expect(mx).toBeCloseTo(size / 2, 6);
      expect(my).toBeCloseTo(size / 2, 6);
      for (const p of c) {
        expect(p.x - d / 2).toBeGreaterThanOrEqual(0);
        expect(p.x + d / 2).toBeLessThanOrEqual(size);
        expect(p.y - d / 2).toBeGreaterThanOrEqual(0);
        expect(p.y + d / 2).toBeLessThanOrEqual(size);
      }
    }
  });

  it.each(SIZES)('no two pips overlap at size %i (including the 6 px floor)', (size) => {
    for (let v = 2; v <= 6; v++) {
      for (const gap of edgeGaps(v, size)) expect(gap).toBeGreaterThan(0);
    }
  });
});
