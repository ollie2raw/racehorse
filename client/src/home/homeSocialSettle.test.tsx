// @vitest-environment jsdom
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useHomeCommandCenter } from './useHomeCommandCenter';
import { isNewPlayer } from './firstGameCardPolicy';

const L = vi.hoisted(() => ({
  s: vi.fn(), f: vi.fn(), p: vi.fn(), a: vi.fn(), r: vi.fn(), k: vi.fn(), j: vi.fn(), t: vi.fn(),
}));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u', email: 'e' }, profile: { id: 'u', username: 'u' }, loading: false }) }));
vi.mock('./homeDataLoaders', () => ({
  loadDailySummary: L.s, loadDailyFritz: L.f, loadSocialPresence: L.p, loadSocialActivity: L.a,
  loadSocialRivals: L.r, loadRanking: L.k, loadJourney: L.j, loadTournament: L.t,
}));
const tournament = { upcoming: [], registrations: [], recoveryMatch: null, activeTournamentId: null, error: null, isLoading: false, hasLoaded: true } as never;

beforeEach(() => {
  vi.clearAllMocks();
  L.s.mockResolvedValue({ dateKey: null, week: [], weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false });
  L.f.mockResolvedValue({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: null, runDate: null });
  L.k.mockResolvedValue({ rating: null, peakRating: null, globalRank: null, rankedGamesPlayed: 0, currentWinStreak: 0, provisional: null });
  L.j.mockResolvedValue({ activeChapterId: null, activeChapterTitle: null, completedNodes: 0, totalNodes: 0, totalCompleted: 0, hasAnyProgress: false, lastVisitedNodeId: null });
  L.t.mockResolvedValue({ upcomingCount: 0, registeredTournamentIds: [], activeTournamentId: null, phase: null, recoveryMatch: null });
  // social endpoints hang (slow/outage): what Home must not wait for
  for (const m of [L.p, L.a, L.r]) m.mockReturnValue(new Promise(() => {}));
});

/**
 * Home no longer fetches friends/feed/rivals, so their statuses must not sit at 'loading'
 * (that would hold the streak-strip skeleton and the first-game card forever).
 */
describe('authenticated new player, social endpoints never answer', () => {
  it('Home loading flag (streak strip skeleton) and first-game card gate both settle', async () => {
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.sourceStatus.ranking).toBe('ready'));
    await waitFor(() => expect(result.current.sourceStatus.dailySummary).toBe('ready'));
    await waitFor(() => expect(result.current.sourceStatus.journey).toBe('ready'));
    await waitFor(() => expect(result.current.sourceStatus.dailyFritz).toBe('ready'));
    const homeLoading = Object.values(result.current.sourceStatus).some((s) => s === 'loading');
    expect(homeLoading).toBe(false);
    expect(isNewPlayer(result.current)).toBe(true);
  });
});
