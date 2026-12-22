// @vitest-environment jsdom
/**
 * Puzzle Rush copy must match the real run (server config: 2:00 base clock, 15 puzzles in three stages, no hints, a solve banks seconds).
 * Results: the headline count and the Solved tile read the same number, and the headline says how many puzzles there were.
 * Hub: the rules line states puzzles, clock and "no hints". In-run: one line states the goal and what ends the run.
 */
import { cleanup, render, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { RushResultsView } from './RushResultsView';
import { PuzzleRushHubView, type PuzzleRushHubViewModel } from './PuzzleRushHubView';
import { PuzzleRushPlayView } from './PuzzleRushPlayView';
import type { PuzzleRushCompleteResponse, PuzzleRushPuzzle, PuzzleRushStage } from './types';
import type { BoardState, Tile } from '../types';

vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));

afterEach(cleanup);

const STAGES: PuzzleRushStage[] = [
  { key: 'warm_up', label: 'Quick Line', fromOrdinal: 1, toOrdinal: 3, maxPointsPerPuzzle: 100, puzzleCount: 3 },
  { key: 'building', label: 'Tactical Setup', fromOrdinal: 4, toOrdinal: 8, maxPointsPerPuzzle: 250, puzzleCount: 5 },
  { key: 'master', label: 'Master Chain', fromOrdinal: 9, toOrdinal: 15, maxPointsPerPuzzle: 500, puzzleCount: 7 },
];

const completion = (puzzlesSolved: number) =>
  ({ ok: true, replayed: false, run: { runDate: '2026-12-22', status: 'completed', totalScore: 1200, puzzlesSolved, invalidatedReason: null } }) as unknown as PuzzleRushCompleteResponse;

function results(solved: number) {
  const view = render(
    <RushResultsView completion={completion(solved)} completeError={null} clientTally={10} results={[]} stages={STAGES}
      reportFailures={0} onPlayAgain={() => {}} onBack={() => {}} />,
  );
  const tile = within(view.container.querySelector('.pr-results__tiles') as HTMLElement);
  return { headline: view.container.querySelector('.pr-results__solved')?.textContent, tileValue: tile.getByText('Solved').previousElementSibling?.textContent };
}

describe('Rush results never contradict themselves', () => {
  it.each([0, 1, 15])('%i solved: headline and the Solved tile agree and name the total', (n) => {
    const { headline, tileValue } = results(n);
    expect(headline).toBe(`${n} of 15 puzzles solved`);
    expect(tileValue).toBe(String(n));
  });
});

const viewModel = (over: Partial<PuzzleRushHubViewModel> = {}): PuzzleRushHubViewModel => ({
  runDate: '2026-12-22', personalBest: null, streakDays: 0, playedToday: false, stages: STAGES, baseSeconds: 120,
  startPending: false, error: null, showNav: false, signedOut: true, ...over,
});

describe('Rush hub rules copy', () => {
  it('states 15 puzzles, a 2:00 clock and no hints; never 3:00 or hint costs', () => {
    const { container } = render(<PuzzleRushHubView viewModel={viewModel()} actions={{ onBack: () => {}, onStart: () => {}, onOpenAuth: () => {} }} />);
    const rules = container.querySelector('[data-ui="rush-hub-rules"]');
    expect(rules?.textContent).toBe('15 puzzles. 2:00 on the clock. No hints. Each solve banks a few seconds.');
    expect(container.textContent).not.toMatch(/3:00|hints? cost|cost time/i);
    expect(container.textContent).toContain('2:00 to start');
  });
});

const t = (a: number, b: number): Tile => ({ low: Math.min(a, b), high: Math.max(a, b) });
const board = { mainLine: [{ tile: t(5, 5), orientation: 'horizontal-normal' }], leftEnd: 5, rightEnd: 5, leftEndIsDouble: true, rightEndIsDouble: true, hubDoubles: [] } as unknown as BoardState;
const puzzle = { ordinal: 2, puzzleId: 'p2', startingBoard: board, startingHand: [t(5, 0), t(5, 3)], stageKey: 'warm_up', dealSize: 7 } as unknown as PuzzleRushPuzzle;

describe('Rush in-run goal line', () => {
  it('says what counts and what ends the run', () => {
    render(
      <PuzzleRushPlayView puzzle={puzzle} stages={STAGES} completedOrdinals={[1]} secondsLeft={90} clientTally={0}
        lastBonusSeconds={null} totalPuzzles={15} onPuzzleFinished={() => {}} onQuit={() => {}} />,
    );
    expect(document.querySelector('[data-ui="rush-goal"]')?.textContent).toBe('Solve puzzles to bank time. Ends at 0:00 or after puzzle 15.');
  });
});
