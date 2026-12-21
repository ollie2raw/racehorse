// @vitest-environment jsdom
/** The board says how it was ranked (the version the day was published with) and marks a set won by skunking Fritz. */
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: async () => ({ friends: [], incoming: [], outgoing: [] }) }));

const board = vi.fn();
vi.mock('./api', async (importActual) => ({
  ...(await importActual<typeof import('./api')>()),
  fetchDailyFritzLeaderboardBoard: (d: string) => board(d),
  getTodayDailyFritz: async () => null,
}));

const { default: DailyFritzLeaderboardScreen } = await import('./DailyFritzLeaderboardScreen');

const base = { movesUsed: 0, completedAt: '2026-12-20T18:00:00.000Z' };
const g = (gameNumber: 1 | 2 | 3, playerScore: number, fritzScore: number, extra: object = {}) => ({
  gameNumber, playerScore, fritzScore, playerWon: playerScore > fritzScore, pointDiff: playerScore - fritzScore, ...extra,
});
const oliver = { ...base, rank: 1, username: 'oliver', won: true, finalScore: 2, opponentScore: 0, pointDiff: 69, games: [g(1, 75, 32), g(2, 61, 35)] };
const nonniee = {
  ...base, rank: 2, username: 'nonniee', won: true, finalScore: 1, opponentScore: 1, pointDiff: 17,
  games: [g(1, 19, 60), g(2, 60, 2, { skunk: true, skunkBy: 'player' })],
};
const lost = { ...base, rank: 3, username: 'fritz_fan', won: false, finalScore: 0, opponentScore: 2, pointDiff: -40, games: [g(1, 10, 60, { skunk: true, skunkBy: 'fritz' }), g(2, 40, 60)] };

function renderBoard() {
  return render(<DailyFritzLeaderboardScreen user={{ id: 'u-1', email: 'a@b.c' } as never} runDate="2026-12-20" onBack={vi.fn()} />);
}

describe('Daily Fritz leaderboard: how ranking works and the skunk win badge', () => {
  beforeEach(() => board.mockReset());

  it('a version 2 day explains fewest games lost first', async () => {
    board.mockResolvedValue({ rows: [oliver, nonniee], rankingVersion: 2 });
    renderBoard();
    const note = await screen.findByText(/How ranking works/);
    expect(note.textContent).toMatch(/fewest games lost, earliest skunk, point margin/);
  });

  it('a version 1 day keeps explaining the old order, so earlier days are not misdescribed', async () => {
    board.mockResolvedValue({ rows: [nonniee, oliver], rankingVersion: 1 });
    renderBoard();
    const note = await screen.findByText(/How ranking works/);
    expect(note.textContent).toMatch(/skunk wins first/);
  });

  it('marks only a set won by skunking Fritz: a 1-1 skunk win gets SKUNK WIN; a clean 2-0 and a skunked loss do not', async () => {
    board.mockResolvedValue({ rows: [oliver, nonniee, lost], rankingVersion: 2 });
    renderBoard();
    await waitFor(() => expect(screen.getAllByText('oliver').length).toBeGreaterThan(0));
    const badges = screen.getAllByText('SKUNK WIN');
    expect(badges).toHaveLength(1);
    expect(badges[0].closest('article')?.textContent).toContain('nonniee');
    expect(badges[0].getAttribute('title')).toMatch(/game 2/);
  });

  it('shows no ranking line for an empty board', async () => {
    board.mockResolvedValue({ rows: [], rankingVersion: 2 });
    renderBoard();
    await waitFor(() => expect(board).toHaveBeenCalled());
    expect(screen.queryByText(/How ranking works/)).toBeNull();
  });
});
