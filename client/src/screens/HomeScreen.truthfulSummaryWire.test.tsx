// @vitest-environment jsdom
/**
 * Wire-level: the real loaders, hook and screen, mocked only at fetch. GET /api/home/daily-summary reports
 * week[today].puzzleCompleted (Rush completions included); after a server timeout or for guests it answers with an
 * EMPTY completion history and warning 'completion_history_unavailable', which proves nothing about "not played".
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

const USER = { id: '11111111-2222-4333-8444-555555555555', email: 'a@example.com' };

vi.mock('../lib/supabase', () => ({
  isSupabaseConfigured: true,
  getSupabaseConfigError: () => null,
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: { access_token: 'test-token' } } }),
      refreshSession: async () => ({ data: { session: { access_token: 'test-token' } } }),
    },
  },
}));
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: USER, profile: { username: 'tester', glicko_rating: 900 }, accessToken: 'test-token', loading: false }),
  isTemporaryUsername: () => false,
}));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));

import RacehorseHomeScreen from './HomeScreen';

const tournament = {
  upcoming: [], registrations: [], activeBracket: null, pendingMatch: null, recoveryMatch: null, tournamentPhase: null,
  activeTournamentId: null, assignedMatch: null, countdown: null, error: null, isLoading: false, hasLoaded: true,
} as unknown as AppRoutesTournamentProps['tournament'];

const day = (dateKey: string, label: string, over: Record<string, unknown> = {}) => ({
  dateKey, label, fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false, ...over,
});
const week = (todayOver: Record<string, unknown>) => [
  day('2026-07-09', 'WED'), day('2026-07-10', 'THU', { isToday: true, ...todayOver }), day('2026-07-11', 'FRI', { isFuture: true }),
];

let summaryResponse: () => { status: number; body: unknown };

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = typeof input === 'string' ? input : String((input as { url?: string })?.url ?? input);
    let status = 200;
    let body: unknown = { ok: true, feed: [], friends: [], rivals: [], tournaments: [], registrations: [] };
    if (url.includes('/api/home/daily-summary')) ({ status, body } = summaryResponse());
    else if (url.includes('/api/daily-fritz/today')) body = { ok: true, run_date: '2026-07-10', attempt_status: 'none', next_action: 'start', streak: 0, result: null, set_result: null, rank: null, leaderboard_preview: [] };
    else if (url.includes('/api/ranking/profile')) body = { ok: true, rating: 900, peak_rating: 900, global_rank: 1, ranked_games_played: 10, current_win_streak: 0, provisional: false };
    return { ok: status < 400, status, json: async () => body, text: async () => JSON.stringify(body) } as unknown as Response;
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function mount() {
  render(<RacehorseHomeScreen setAppMode={vi.fn() as never} tournament={tournament} />);
}
const puzzleCard = () => within(screen.getByRole('region', { name: /^Daily Puzzle/ }));

describe('Home Daily Puzzle card against the daily-summary wire format', () => {
  it('shows completed with "View Results" for a genuine summary with puzzleCompleted today', async () => {
    summaryResponse = () => ({ status: 200, body: { ok: true, today: '2026-07-10', week: week({ puzzleCompleted: true }), weeklyCompletedCount: 1, currentStreakCount: 2, todayComplete: false } });
    mount();
    const card = await screen.findByRole('region', { name: 'Daily Puzzle completed results' });
    expect(within(card).getByRole('button', { name: /View Results/ })).toBeTruthy();
  });

  it('does not read as "not played" when the summary carries completion_history_unavailable', async () => {
    summaryResponse = () => ({ status: 200, body: { ok: true, today: '2026-07-10', week: week({}), weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false, warning: 'completion_history_unavailable' } });
    mount();
    await waitFor(() => expect(puzzleCard().queryByText('Status unavailable')).toBeTruthy());
    expect(puzzleCard().queryByText('Not played yet today')).toBeNull();
    expect(screen.queryByRole('region', { name: 'Daily Puzzle completed results' })).toBeNull();
    // The player can still open Puzzle Rush.
    expect(puzzleCard().getByRole('button', { name: /Play|Continue/ })).toBeTruthy();
  });

  it('does not read as "not played" when the summary request fails outright', async () => {
    summaryResponse = () => ({ status: 500, body: { ok: false, error: 'boom' } });
    mount();
    await waitFor(() => expect(puzzleCard().queryByText('Status unavailable')).toBeTruthy());
    expect(puzzleCard().queryByText('Not played yet today')).toBeNull();
  });

  it('still says "Not played yet today" for a genuine summary with nothing done today', async () => {
    summaryResponse = () => ({ status: 200, body: { ok: true, today: '2026-07-10', week: week({}), weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false } });
    mount();
    await waitFor(() => expect(puzzleCard().queryByText('Not played yet today')).toBeTruthy());
  });
});
