// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: async () => ({ friends: [], incoming: [], outgoing: [] }) }));
vi.mock('./api', async (importActual) => ({
  ...(await importActual<typeof import('./api')>()),
  fetchDailyFritzLeaderboardBoard: async () => ({ rows: [], rankingVersion: 2 as const }),
  getTodayDailyFritz: async () => null,
}));

const { default: DailyFritzLeaderboardScreen } = await import('./DailyFritzLeaderboardScreen');
afterEach(cleanup);

describe('Daily Fritz leaderboard cold start', () => {
  it('an empty board invites the first run with one button that opens Daily Fritz', async () => {
    const onNavigate = vi.fn();
    render(<DailyFritzLeaderboardScreen user={{ id: 'u' } as never} runDate="2026-10-12" onBack={vi.fn()} onNavigate={onNavigate} />);
    expect(await screen.findByText('No runs on the board yet.')).toBeInTheDocument();
    const state = screen.getByText('No runs on the board yet.').closest('[data-ui="dfl-empty"]') as HTMLElement;
    expect(state).not.toBeNull();
    fireEvent.click(state.querySelector('button') as HTMLButtonElement);
    expect(onNavigate).toHaveBeenCalledWith('dailyFritz');
    expect(state.querySelectorAll('button')).toHaveLength(1);
  });

  it('once you have finished today’s set, the empty board does not tell you to play it', async () => {
    const today = { ok: true, run_date: '2026-10-12', attempt_status: 'completed', set_result: { setWinner: 'player', games: [], gamesPlayed: 0 }, leaderboard_preview: [] } as never;
    render(<DailyFritzLeaderboardScreen user={{ id: 'u' } as never} runDate="2026-10-12" initialToday={today} onBack={vi.fn()} onNavigate={vi.fn()} />);
    const state = (await screen.findByText('No runs on the board yet.')).closest('[data-ui="dfl-empty"]') as HTMLElement;
    expect(state.querySelector('button')).toBeNull();
  });
});
