// @vitest-environment jsdom
/**
 * The real useHomeCommandCenter feeding the real HomeScreen, mocked only at the loader boundary: a Rush run
 * finished today (as the daily summary reports it) must show on the Puzzle Rush card, and a failed summary must
 * show an unavailable state rather than "Not played yet today" / "Start your streak".
 * No browser proof exists for the signed-in completed state: it needs server data the e2e harness does not have.
 */
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let authUser: { id: string; email: string } | null = { id: 'user-a', email: 'a@example.com' };
const loaders = vi.hoisted(() => ({
  loadDailySummary: vi.fn(),
  loadDailyFritz: vi.fn(),
  loadSocialPresence: vi.fn(),
  loadSocialActivity: vi.fn(),
  loadSocialRivals: vi.fn(),
  loadRanking: vi.fn(),
  loadJourney: vi.fn(),
  loadTournament: vi.fn(),
}));

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: authUser, profile: authUser ? { id: authUser.id, username: 'tester' } : null, loading: false }),
}));
vi.mock('../home/homeDataLoaders', () => loaders);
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

function summary(todayOver: Record<string, unknown>) {
  return {
    dateKey: '2026-07-10',
    week: [day('2026-07-09', 'WED'), day('2026-07-10', 'THU', { isToday: true, ...todayOver }), day('2026-07-11', 'FRI', { isFuture: true })],
    weeklyCompletedCount: 1, currentStreakCount: 4, todayComplete: false,
  };
}

function mount() {
  render(<RacehorseHomeScreen setAppMode={vi.fn() as never} tournament={tournament} />);
}

beforeEach(() => {
  authUser = { id: 'user-a', email: 'a@example.com' };
  vi.clearAllMocks();
  loaders.loadDailyFritz.mockResolvedValue({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 0, runDate: '2026-07-10' });
  loaders.loadSocialPresence.mockResolvedValue([]);
  loaders.loadSocialActivity.mockResolvedValue([]);
  loaders.loadSocialRivals.mockResolvedValue([]);
  loaders.loadRanking.mockResolvedValue({ rating: 800, peakRating: 800, globalRank: null, rankedGamesPlayed: 3, currentWinStreak: 0, provisional: true });
  loaders.loadJourney.mockResolvedValue({ activeChapterId: null, activeChapterTitle: null, completedNodes: 0, totalNodes: 9, totalCompleted: 0, hasAnyProgress: false, lastVisitedNodeId: null });
  loaders.loadTournament.mockResolvedValue({ upcomingCount: 0, registeredTournamentIds: [], activeTournamentId: null, phase: null, recoveryMatch: null });
});
afterEach(cleanup);

describe('Home, real hook + real screen', () => {
  it('shows the Puzzle Rush card as finished when the summary says today\'s Rush run is done', async () => {
    loaders.loadDailySummary.mockResolvedValue(summary({ puzzleCompleted: true }));
    mount();
    const card = await screen.findByRole('region', { name: 'Puzzle Rush completed results' });
    expect(within(card).getByRole('button', { name: /View Results/ })).toBeTruthy();
    expect(within(card).queryByText('Not played yet today')).toBeNull();
  });

  it('keeps "Not played yet today" / Play when the summary loaded and no Rush run is done', async () => {
    loaders.loadDailySummary.mockResolvedValue(summary({}));
    mount();
    await waitFor(() => expect(document.querySelector('.streak-count')?.textContent).toBe('4'));
    const card = within(screen.getByRole('region', { name: 'Puzzle Rush' }));
    expect(card.getByText('Not played yet today')).toBeTruthy();
    expect(card.getByRole('button', { name: /Play/ })).toBeTruthy();
  });

  it('shows "Status unavailable" on the puzzle card and no zeroed streak when the summary request fails', async () => {
    loaders.loadDailySummary.mockRejectedValue(new Error('Request failed (500)'));
    mount();
    await waitFor(() => expect(within(screen.getByRole('region', { name: 'Puzzle Rush' })).queryByText('Status unavailable')).toBeTruthy());
    expect(within(screen.getByRole('region', { name: 'Puzzle Rush' })).queryByText('Not played yet today')).toBeNull();
    expect(screen.queryByText(/start your streak/i)).toBeNull();
    expect(screen.queryByText(/\/ 7$/)).toBeNull();
  });

  describe('a summary below the Fritz streak for the same day', () => {
    const wrong = () => ({ ...summary({}), currentStreakCount: 0, weeklyCompletedCount: 0 });
    beforeEach(() => {
      loaders.loadDailyFritz.mockResolvedValue({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 4, runDate: '2026-07-10' });
      loaders.loadRanking.mockResolvedValue({ rating: 800, peakRating: 800, globalRank: null, rankedGamesPlayed: 0, currentWinStreak: 0, provisional: true });
    });

    it('says the streak is unavailable, with Retry, when asking again fails (never an endless loading strip)', async () => {
      loaders.loadDailySummary.mockResolvedValueOnce(wrong()).mockRejectedValue(new Error('offline'));
      mount();
      await waitFor(() => expect(loaders.loadDailySummary).toHaveBeenCalledTimes(2));
      const strip = within(await screen.findByRole('region', { name: 'Daily streak status' }));
      expect(strip.getByText('Streak unavailable right now')).toBeTruthy();
      expect(strip.getByRole('button', { name: 'Retry' })).toBeTruthy();
      expect(screen.queryByText(/start your streak/i)).toBeNull();
    });

    it('shows the loading strip while asking again, then the right streak', async () => {
      let answer!: (data: unknown) => void;
      loaders.loadDailySummary.mockResolvedValueOnce(wrong()).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
      mount();
      await waitFor(() => expect(loaders.loadDailySummary).toHaveBeenCalledTimes(2));
      expect(screen.getByRole('region', { name: 'Loading daily summary streak info' })).toBeTruthy();
      answer(summary({}));
      await waitFor(() => expect(document.querySelector('.streak-count')?.textContent).toBe('4'));
    });
  });
});
