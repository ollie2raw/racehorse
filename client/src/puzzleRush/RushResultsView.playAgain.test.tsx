// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RushResultsView } from './RushResultsView';
import type { PuzzleRushCompleteResponse } from './types';

const saved = {
  ok: true,
  replayed: false,
  run: { runDate: '2026-09-28', status: 'completed', totalScore: 321, puzzlesSolved: 4, invalidatedReason: null },
} as unknown as PuzzleRushCompleteResponse;
const invalid = {
  ok: true,
  invalidated: true,
  run: { runDate: '2026-09-28', status: 'invalidated', totalScore: 0, puzzlesSolved: 0, invalidatedReason: 'run_duration_exceeded' },
} as unknown as PuzzleRushCompleteResponse;

type Props = Partial<React.ComponentProps<typeof RushResultsView>>;
const view = (props: Props, onPlayAgain = vi.fn()) => {
  const ui = (p: Props) => (
    <RushResultsView completion={null} completeError={null} clientTally={10} results={[]} stages={[]}
      reportFailures={0} onPlayAgain={onPlayAgain} onBack={() => {}} onRetryComplete={() => {}} {...p} />
  );
  const r = render(ui(props));
  return { ...r, again: (p: Props) => r.rerender(ui(p)), onPlayAgain };
};
const playAgain = () => screen.getByRole('button', { name: 'Play again' });

describe('Play again while the completion is unconfirmed', () => {
  it('is disabled and explained while the save is pending, and Retry saving stays available', () => {
    const { onPlayAgain } = view({ completeError: "Couldn't reach the server." });
    expect(playAgain()).toBeDisabled();
    fireEvent.click(playAgain());
    expect(onPlayAgain).not.toHaveBeenCalled();
    expect(screen.getByText(/available once this run is saved/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try saving again' })).toBeEnabled();
  });

  it('stays disabled while a retry is in flight', () => {
    view({ completeError: 'x', retrying: true });
    expect(playAgain()).toBeDisabled();
  });

  it('is restored once the completion is saved', () => {
    const { again, onPlayAgain } = view({ completeError: 'x' });
    expect(playAgain()).toBeDisabled();
    again({ completion: saved, completeError: null });
    expect(playAgain()).toBeEnabled();
    expect(screen.queryByText(/available once this run is saved/i)).toBeNull();
    fireEvent.click(playAgain());
    expect(onPlayAgain).toHaveBeenCalledTimes(1);
  });

  it('is enabled after a definitive server rejection, which says the run does not count', () => {
    view({ completeError: 'Run closed.', completeDefinitive: true });
    expect(playAgain()).toBeEnabled();
    expect(screen.getByText(/server rejected this run/i)).toBeInTheDocument();
  });

  it('is enabled when the server saved the run but graded it invalid', () => {
    view({ completion: invalid });
    expect(playAgain()).toBeEnabled();
    expect(screen.getByText(/took too long to reach the server/i)).toBeInTheDocument();
  });
});
