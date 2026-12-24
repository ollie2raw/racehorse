// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('./api', () => ({
  fetchPuzzleRushLeaderboard: async () => ({ ok: true, runDate: '2026-09-28', daily: [], leaderboard: [], personalBest: null }),
}));

const { PuzzleRushLeaderboardScreen } = await import('./PuzzleRushLeaderboardScreen');
afterEach(cleanup);

describe('Puzzle Rush leaderboard cold start', () => {
  it('an empty board has one Play Puzzle Rush button that returns to the start screen', async () => {
    const onBack = vi.fn();
    render(<PuzzleRushLeaderboardScreen onBack={onBack} currentUsername="zed" />);
    const empty = await screen.findByText('No official runs today yet.');
    const state = empty.closest('[data-ui="rush-leaderboard-empty"]') as HTMLElement;
    const buttons = state.querySelectorAll('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveTextContent('Play Puzzle Rush');
    fireEvent.click(buttons[0]);
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
