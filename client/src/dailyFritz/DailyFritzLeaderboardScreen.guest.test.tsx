// @vitest-environment jsdom
// A guest's finished set never joins the board, so the board must not say it is on its way.
import { render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { DailyFritzTodayResponse } from './api';

const answer = vi.hoisted(() => ({ today: null as unknown }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../friends/friendsApi', () => ({ fetchFriends: async () => ({ friends: [], incoming: [], outgoing: [] }) }));
vi.mock('./api', async (importActual) => ({
  ...(await importActual<typeof import('./api')>()),
  fetchDailyFritzLeaderboardBoard: async () => ({
    rows: [{ rank: 1, username: 'domino_king', won: true, finalScore: 60, opponentScore: 40, pointDiff: 20, movesUsed: 30, completedAt: '2027-01-05T20:00:00.000Z' }],
    rankingVersion: 2 as const,
  }),
  getTodayDailyFritz: async () => answer.today,
}));
const { default: DailyFritzLeaderboardScreen } = await import('./DailyFritzLeaderboardScreen');

const finished = (extra: Partial<DailyFritzTodayResponse>) => ({
  ok: true, run_date: '2027-01-05', attempt_status: 'completed', next_action: 'view_results', verification_status: 'verified', streak: 0, winning_score: 60, rank: null,
  set_result: { version: 2, format: 'best_of_3', playerGamesWon: 0, fritzGamesWon: 2, totalPointDiff: -30, setWinner: 'opponent', games: [], run_date: '2027-01-05' }, ...extra,
});
const NOT_COUNTED = 'Guest results do not count toward a streak or the leaderboard.';
const SYNCING = 'Your result is still syncing to the board.';
const GUEST = 'Guest result: it does not count toward a streak or the leaderboard.';

it.each<[string, Record<string, unknown>, Record<string, unknown>, string]>([
  ['a guest', { id: 'g1', is_anonymous: true }, {}, GUEST],
  ['a guest who signed up after the set', { id: 'u1', email: 'a@b.test' }, { guest_origin: true }, GUEST],
  ['a guest who has not played', { id: 'g1', is_anonymous: true }, { attempt_status: 'none', next_action: 'play_hand', verification_status: undefined, set_result: null }, NOT_COUNTED],
  ['an account', { id: 'u1', email: 'a@b.test' }, {}, SYNCING],
])('a verified set that is not on the board, played by %s', async (_name, user, extra, expected) => {
  vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
  answer.today = finished(extra);
  const { container, unmount } = render(<DailyFritzLeaderboardScreen user={user as never} runDate="2027-01-05" onBack={vi.fn()} />);
  await screen.findAllByText('domino_king');
  await vi.waitFor(() => expect(container.querySelector('.dfl-position__empty')?.textContent).toBe(expected));
  unmount();
});
