import { describe, it, expect } from 'vitest';
import { createInitialState, applyMove } from '../engine';
import { computeGoOutBonusPoints } from '../scoring';
import { DEFAULT_CONFIG, type BoardState, type GameState, type Tile } from '../types';

/**
 * Founder rule: sum the opponents' remaining pips, round the total to the nearest multiple of five, then
 * divide by five. The engine computes Math.round(total / 5); these tests pin that the two are the same
 * function for every total (an integer total can never sit exactly on a half), so a copy that states the
 * rule one way cannot contradict the engine.
 */
const spec = (total: number): number => {
  const down = Math.floor(total / 5) * 5;
  const nearest = total - down < 5 - (total - down) ? down : down + 5; // ties impossible for integers (2.5)
  return nearest / 5;
};

const t = (a: number, b: number): Tile => (a <= b ? { low: a, high: b } : { low: b, high: a });
const handOf = (total: number): Tile[] => [{ low: 0, high: total }];

describe('go-out bonus rounding', () => {
  it('matches "round to the nearest five, then divide by five" for every total 0..168', () => {
    for (let total = 0; total <= 168; total += 1) {
      expect(computeGoOutBonusPoints(handOf(total), DEFAULT_CONFIG), `total ${total}`).toBe(spec(total));
    }
  });

  it('rounds at the edges: 2 -> 0, 3 -> 1, 7 -> 1, 8 -> 2, 12 -> 2, 13 -> 3', () => {
    const cases: Array<[number, number]> = [[0, 0], [1, 0], [2, 0], [3, 1], [7, 1], [8, 2], [12, 2], [13, 3], [17, 3], [18, 4]];
    for (const [total, points] of cases) expect(computeGoOutBonusPoints(handOf(total), DEFAULT_CONFIG)).toBe(points);
  });

  it('is applied by the engine when a player goes out (opponent pips 2, 3, 12, 13)', () => {
    const run = (opponentHand: Tile[]): number => {
      const board: BoardState = {
        mainLine: [{ tile: t(1, 4), orientation: 'horizontal-normal' }],
        leftEnd: 1,
        rightEnd: 4,
        leftEndIsDouble: false,
        rightEndIsDouble: false,
        hubDoubles: [],
      };
      const base = createInitialState(['A', 'B']);
      const state = {
        ...base,
        handOpen: true,
        board,
        currentPlayerIndex: 0,
        players: { A: { id: 'A', hand: [t(1, 2)], score: 0 }, B: { id: 'B', hand: opponentHand, score: 0 } },
        boneyard: [],
        deadTiles: [],
      } as GameState;
      const { state: next } = applyMove(state, 'A', { type: 'play', tile: t(1, 2), position: 'left' });
      expect(next.handOver).toBe(true);
      return next.players.A.score;
    };
    expect(run([t(0, 2)])).toBe(0); // 2 pips
    expect(run([t(1, 2)])).toBe(1); // 3 pips
    expect(run([t(6, 6)])).toBe(2); // 12 pips
    expect(run([t(6, 6), t(0, 1)])).toBe(3); // 13 pips
  });
});
