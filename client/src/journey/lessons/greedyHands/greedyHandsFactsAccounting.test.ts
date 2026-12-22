import { describe, expect, it } from 'vitest';
import { simulatePlacement } from '@racehorse/game-core';
import type { BoardState, PlacementPosition, Tile } from '../../../types.ts';
import { getMatchableOpenEnds } from '../../../modules/match/runtime/botEngine.ts';
import { boardTiles, findDuplicatePhysicalTiles, tileLabel, unseenTiles } from './greedyHandsFacts.ts';

const t = (a: number, b: number): Tile => (a <= b ? { low: a, high: b } : { low: b, high: a });

function build(steps: Array<[Tile, PlacementPosition]>): BoardState {
  let board: BoardState | null = null;
  for (const [tile, position] of steps) board = simulatePlacement(board as never, tile, position) as BoardState;
  return board as BoardState;
}

/** Main line 5-6, 6-6 (hub), 6-3, with two tiles on branch arm 0 of the hub. */
const hubBoard = (): BoardState =>
  build([
    [t(6, 6), 'left'],
    [t(5, 6), 'left'],
    [t(6, 3), 'right'],
    [t(6, 1), 'branch-0-0'],
    [t(1, 4), 'branch-0-0'],
  ]);

const rack: Tile[] = [t(0, 0), t(2, 2)];
const labels = (tiles: Tile[]) => tiles.map(tileLabel).sort();

describe('greedyHandsFacts physical tile accounting', () => {
  it('main line only: board tiles are exactly the main-line tiles', () => {
    const board = build([[t(3, 4), 'left'], [t(4, 5), 'right']]);
    expect(labels(boardTiles(board))).toEqual(['3-4', '4-5']);
    expect(unseenTiles({ board, playerHand: rack })).toHaveLength(28 - 2 - rack.length);
  });

  it('hub double: the double is counted once, as a main-line tile', () => {
    const board = hubBoard();
    expect(board.hubDoubles.length).toBeGreaterThan(0);
    expect(boardTiles(board).filter((tile) => tileLabel(tile) === '6-6')).toHaveLength(1);
  });

  it('branch arms: branch tiles are board tiles and are never reported unseen', () => {
    const board = hubBoard();
    const branchTiles = board.hubDoubles.flatMap((hub) => hub.branches.flatMap((arm) => (arm ? arm.tiles.map((placed) => placed.tile) : [])));
    expect(labels(branchTiles)).toEqual(['1-4', '1-6']);
    expect(labels(boardTiles(board))).toEqual(['1-4', '1-6', '3-6', '5-6', '6-6']);
    const unseen = labels(unseenTiles({ board, playerHand: rack }));
    for (const tile of ['1-4', '1-6', '3-6', '5-6', '6-6', '0-0', '2-2']) expect(unseen).not.toContain(tile);
    // 28 tiles - 5 on the board - 2 in the rack. The pre-fix main-line-only read would report 2 too many.
    expect(unseen).toHaveLength(28 - 5 - 2);
  });

  it('open ends: the branch arm contributes an open end whose value is its last tile outward pip', () => {
    const board = hubBoard();
    const values = getMatchableOpenEnds(board).map((end) => end.matchValue).sort();
    const arm = board.hubDoubles.flatMap((hub) => hub.branches).find((branch) => branch && branch.tiles.length === 2)!;
    expect(arm.openEnd).toBe(4);
    expect(values).toContain(4);
    // none of the tiles that make up those ends is reported unseen
    expect(labels(unseenTiles({ board, playerHand: rack }))).not.toContain('1-4');
  });

  it('duplicate physical tile: a rack tile that is also on a branch is detected and refused', () => {
    const board = hubBoard();
    const scenario = { board, playerHand: [t(1, 4), t(0, 0)] };
    expect(findDuplicatePhysicalTiles(scenario)).toEqual(['1-4']);
    expect(() => unseenTiles(scenario)).toThrow(/counted twice.*1-4/);
  });

  it('duplicate physical tile: a rack tile that is also on the main line is detected', () => {
    const board = build([[t(3, 4), 'left']]);
    expect(findDuplicatePhysicalTiles({ board, playerHand: [t(4, 3)] })).toEqual(['3-4']);
  });

  it('a clean position reports no duplicates', () => {
    expect(findDuplicatePhysicalTiles({ board: hubBoard(), playerHand: rack })).toEqual([]);
  });
});
