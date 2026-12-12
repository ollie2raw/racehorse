// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components', () => ({ GlobalNav: () => null }));

const fetchBoard = vi.fn();
vi.mock('./api', () => ({ fetchPuzzleRushLeaderboard: () => fetchBoard() }));

const { PuzzleRushLeaderboardScreen } = await import('./PuzzleRushLeaderboardScreen');

const entry = (rank: number, username: string, runId: string) => ({
  rank,
  userId: `u-${username}`,
  username,
  totalScore: 100 - rank,
  puzzlesSolved: 5,
  runId,
  achievedAt: '2026-09-28T21:00:00Z',
});

function board(extra: Record<string, unknown>, daily = [entry(1, 'Oliver', 'd1')]) {
  return {
    ok: true,
    runDate: '2026-09-28',
    daily,
    leaderboard: [entry(1, 'alice', 'a1'), entry(2, 'bob', 'a2')],
    personalBest: { totalScore: 12, puzzlesSolved: 2 },
    ...extra,
  };
}

afterEach(() => {
  fetchBoard.mockReset();
  Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true });
});

describe('Rush leaderboard — selfRank / totalPlayers', () => {
  it('shows the server rank and total when the player is off the visible page', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: 137, totalPlayers: 842 }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="zed" />);
    fireEvent.click(await screen.findByRole('tab', { name: /all-time/i }));
    const card = await screen.findByLabelText('Your position');
    expect(card).toHaveTextContent('137th');
    expect(card).toHaveTextContent('of 842 players');
    expect(card).toHaveTextContent('Your best');
    // the meta strip reports the whole board, not the one page
    expect(screen.getByText('842')).toBeInTheDocument();
  });

  it('does not apply the all-time rank to the Today board', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: 137, totalPlayers: 842 }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="zed" />);
    expect(await screen.findByLabelText('Your position')).not.toHaveTextContent('137th');
  });

  it('keeps the in-page row and uses totalPlayers for "of N"', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: 2, totalPlayers: 842 }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="bob" />);
    fireEvent.click(await screen.findByRole('tab', { name: /all-time/i }));
    const card = await screen.findByLabelText('Your position');
    expect(card).toHaveTextContent('2nd');
    expect(card).toHaveTextContent('of 842 players');
  });

  it('omits the total when the server had none', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: 9, totalPlayers: null }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="zed" />);
    fireEvent.click(await screen.findByRole('tab', { name: /all-time/i }));
    const card = await screen.findByLabelText('Your position');
    expect(card).toHaveTextContent('9th');
    expect(card).not.toHaveTextContent(/of \d+ players/);
  });
});

describe('Rush leaderboard — share failure', () => {
  it('says Couldn’t copy when nothing can copy, (the helper never rejects)', async () => {
    fetchBoard.mockResolvedValue(board({}));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockRejectedValue(new Error('denied')) },
      configurable: true,
    });
    Object.defineProperty(document, 'execCommand', { value: vi.fn().mockReturnValue(false), configurable: true });
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="Oliver" />);
    fireEvent.click(await screen.findByRole('button', { name: /share result/i }));
    await waitFor(() => expect(screen.getByRole('button', { name: /couldn.t copy/i })).toBeInTheDocument());
  });

  it('says Shared (not Copied) after a native share succeeds', async () => {
    fetchBoard.mockResolvedValue(board({}));
    const writeText = vi.fn();
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    Object.defineProperty(navigator, 'share', { value: vi.fn().mockResolvedValue(undefined), configurable: true });
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="Oliver" />);
    fireEvent.click(await screen.findByRole('button', { name: /share result/i }));
    expect(await screen.findByRole('button', { name: 'Shared' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Copied' })).toBeNull();
    expect(writeText).not.toHaveBeenCalled();
    Object.defineProperty(navigator, 'share', { value: undefined, configurable: true });
  });

  it('says Copied on success', async () => {
    fetchBoard.mockResolvedValue(board({}));
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: vi.fn().mockResolvedValue(undefined) },
      configurable: true,
    });
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="Oliver" />);
    fireEvent.click(await screen.findByRole('button', { name: /share result/i }));
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeInTheDocument();
  });
});

describe('Rush leaderboard — adversarial totals', () => {
  it('ignores a zero totalPlayers (malformed server default) beside visible rows', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: 2, totalPlayers: 0 }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername="bob" />);
    fireEvent.click(await screen.findByRole('tab', { name: /all-time/i }));
    const card = await screen.findByLabelText('Your position');
    expect(card).toHaveTextContent('of 2 players');
    expect(card).not.toHaveTextContent('of 0');
  });

  it('shows no rank card for a signed-out viewer (selfRank null)', async () => {
    fetchBoard.mockResolvedValue(board({ selfRank: null, totalPlayers: 842 }));
    render(<PuzzleRushLeaderboardScreen onBack={() => {}} currentUsername={null} />);
    fireEvent.click(await screen.findByRole('tab', { name: /all-time/i }));
    await screen.findAllByText('alice');
    expect(screen.queryByTestId('rush-leaderboard-self-rank')).toBeNull();
    expect(document.querySelector('[data-ui="rush-leaderboard-self-rank"]')).toBeNull();
  });
});
