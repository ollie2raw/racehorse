// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useHomeCommandCenter } from './useHomeCommandCenter';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let authUser: { id: string; email: string } | null = { id: 'user-a', email: 'a@example.com' };
const loadDailySummary = vi.hoisted(() => vi.fn());
const loadDailyFritz = vi.hoisted(() => vi.fn());
const loadSocialPresence = vi.hoisted(() => vi.fn());
const loadSocialActivity = vi.hoisted(() => vi.fn());
const loadSocialRivals = vi.hoisted(() => vi.fn());
const loadRanking = vi.hoisted(() => vi.fn());
const loadJourney = vi.hoisted(() => vi.fn());
const loadTournament = vi.hoisted(() => vi.fn());

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({
    user: authUser,
    profile: authUser ? { id: authUser.id, username: authUser.id } : null,
    loading: false,
  }),
}));

vi.mock('./homeDataLoaders', () => ({
  loadDailySummary,
  loadDailyFritz,
  loadSocialPresence,
  loadSocialActivity,
  loadSocialRivals,
  loadRanking,
  loadJourney,
  loadTournament,
}));

const tournament = {
  upcoming: [],
  registrations: [],
  activeBracket: null,
  pendingMatch: null,
  recoveryMatch: null,
  tournamentPhase: null,
  activeTournamentId: null,
  assignedMatch: null,
  countdown: null,
  error: null,
  isLoading: false,
  hasLoaded: true,
} as unknown as AppRoutesTournamentProps['tournament'];

function configureSuccessfulLoaders() {
  loadDailySummary.mockResolvedValue({ dateKey: '2026-07-10', week: [], weeklyCompletedCount: 1, currentStreakCount: 1, todayComplete: false });
  loadDailyFritz.mockResolvedValue({ state: 'started', outcome: null, rank: null, currentGame: 1, streak: 1, runDate: '2026-07-10' });
  loadSocialPresence.mockResolvedValue([{ id: 'f1', userId: 'friend-a', username: 'Maya', status: 'online', currentMode: null }]);
  loadSocialActivity.mockResolvedValue([]);
  loadSocialRivals.mockResolvedValue([]);
  loadRanking.mockResolvedValue({ rating: 800, peakRating: 800, globalRank: null, rankedGamesPlayed: 0, currentWinStreak: 0, provisional: true });
  loadJourney.mockResolvedValue({ activeChapterId: 'ch1-fritz-trail', activeChapterTitle: 'Fritz Trail', completedNodes: 0, totalNodes: 8, totalCompleted: 0, hasAnyProgress: false, lastVisitedNodeId: null });
  loadTournament.mockResolvedValue({ upcomingCount: 0, registeredTournamentIds: [], activeTournamentId: null, phase: null, recoveryMatch: null });
}

describe('useHomeCommandCenter', () => {
  beforeEach(() => {
    authUser = { id: 'user-a', email: 'a@example.com' };
    vi.clearAllMocks();
    configureSuccessfulLoaders();
  });

  it('keeps source failures isolated and preserves successful sources', async () => {
    loadDailySummary.mockRejectedValueOnce(new Error('daily unavailable'));

    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.sourceStatus.dailySummary).toBe('error'));

    expect(result.current.sourceStatus.dailyFritz).toBe('ready');
    expect(result.current.sourceStatus.tournament).toBe('ready');
  });

  it('starts independent sources concurrently', async () => {
    const calls: string[] = [];
    for (const [name, loader] of [
      ['summary', loadDailySummary],
      ['fritz', loadDailyFritz],
      ['ranking', loadRanking],
      ['journey', loadJourney],
      ['tournament', loadTournament],
    ] as const) {
      loader.mockImplementationOnce(() => {
        calls.push(name);
        return Promise.resolve(loader === loadDailySummary ? { dateKey: null, week: [], weeklyCompletedCount: null, currentStreakCount: null, todayComplete: null } : loader === loadDailyFritz ? { state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: null, runDate: null } : loader === loadRanking ? { rating: null, peakRating: null, globalRank: null, rankedGamesPlayed: null, currentWinStreak: null, provisional: null } : loader === loadJourney ? { activeChapterId: null, activeChapterTitle: null, completedNodes: 0, totalNodes: 0, totalCompleted: 0, hasAnyProgress: false, lastVisitedNodeId: null } : { upcomingCount: 0, registeredTournamentIds: [], activeTournamentId: null, phase: null, recoveryMatch: null });
      });
    }

    renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(calls).toHaveLength(5));
    expect(new Set(calls)).toEqual(new Set(['summary', 'fritz', 'ranking', 'journey', 'tournament']));
    // The social loaders are not instrumented above; the real guard is that they never run.
    expect(loadSocialPresence).not.toHaveBeenCalled();
    expect(loadSocialActivity).not.toHaveBeenCalled();
    expect(loadSocialRivals).not.toHaveBeenCalled();
  });

  it('never fetches the social sources Home does not render', async () => {
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.sourceStatus.ranking).toBe('ready'));
    await waitFor(() => expect(result.current.sourceStatus.dailyFritz).toBe('ready'));

    expect(loadSocialPresence).not.toHaveBeenCalled();
    expect(loadSocialActivity).not.toHaveBeenCalled();
    expect(loadSocialRivals).not.toHaveBeenCalled();
    // Not loading forever: the model reports them as unavailable so Home's
    // "every source settled" gates (first-game card, streak strip) can open.
    expect(result.current.sourceStatus.socialPresence).toBe('unavailable');
    expect(result.current.sourceStatus.socialActivity).toBe('unavailable');
    expect(result.current.sourceStatus.socialRivals).toBe('unavailable');
  });

  it('clears personalized data on logout and builds a new model on login', async () => {
    const { result, rerender } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.fritz.data).not.toBeNull());

    authUser = null;
    rerender();
    expect(result.current.identity).toMatchObject({ kind: 'guest', userId: null });
    expect(result.current.daily.fritz.data).toBeNull();
    expect(result.current.stats.data).toBeNull();

    authUser = { id: 'user-b', email: 'b@example.com' };
    rerender();
    await waitFor(() => expect(result.current.identity.userId).toBe('user-b'));
    expect(loadRanking).toHaveBeenCalledWith('user-b');
  });

  it('ignores late results after the identity changes', async () => {
    let resolveOldSummary!: (value: unknown) => void;
    loadDailySummary.mockImplementationOnce(() => new Promise((resolve) => { resolveOldSummary = resolve; }));
    const { result, rerender } = renderHook(() => useHomeCommandCenter(tournament));

    authUser = null;
    rerender();
    resolveOldSummary({ dateKey: 'old-user-date', week: [], weeklyCompletedCount: 7, currentStreakCount: 7, todayComplete: true });
    await waitFor(() => expect(result.current.identity.kind).toBe('guest'));
    expect(result.current.daily.summary.data?.dateKey).not.toBe('old-user-date');
  });
  describe('Puzzle Rush (Puzzle Rush) status on Home', () => {
    const day = (dateKey: string, label: string, over: Record<string, unknown> = {}) => ({
      dateKey, label, fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false, ...over,
    });
    const weekWith = (todayOver: Record<string, unknown>, yesterdayOver: Record<string, unknown> = {}) => [
      day('2026-07-09', 'WED', yesterdayOver),
      day('2026-07-10', 'THU', { isToday: true, ...todayOver }),
      day('2026-07-11', 'FRI', { isFuture: true }),
    ];
    const summaryWith = (week: unknown[], over: Record<string, unknown> = {}) => ({
      dateKey: '2026-07-10', week, weeklyCompletedCount: 1, currentStreakCount: 1, todayComplete: false, ...over,
    });

    it('reports today as completed once a Rush run is finished today', async () => {
      loadDailySummary.mockResolvedValue(summaryWith(weekWith({ puzzleCompleted: true })));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.daily.puzzle.data?.state).toBe('completed'));
      expect(result.current.daily.puzzle.status).toBe('ready');
    });

    it('does not report completed when only an earlier day has a finished Rush run', async () => {
      loadDailySummary.mockResolvedValue(summaryWith(weekWith({}, { puzzleCompleted: true })));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.sourceStatus.dailySummary).toBe('ready'));
      expect(result.current.daily.puzzle.data?.state).not.toBe('completed');
    });

    it('does not report completed when a finished Daily Fritz is the only thing done today', async () => {
      loadDailySummary.mockResolvedValue(summaryWith(weekWith({ fritzCompleted: true }), { }));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.sourceStatus.dailySummary).toBe('ready'));
      expect(result.current.daily.puzzle.data?.state).not.toBe('completed');
    });

    it('says the status is unavailable, not "not played", when the summary failed', async () => {
      loadDailySummary.mockRejectedValue(new Error('daily unavailable'));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.sourceStatus.dailySummary).toBe('error'));
      expect(['error', 'unavailable']).toContain(result.current.daily.puzzle.status);
      expect(result.current.daily.puzzle.data?.state ?? null).not.toBe('completed');
      expect(result.current.daily.puzzle.data?.state ?? null).not.toBe('unstarted');
    });
  });

  it('does not derive or expose a next-move primary action (no Home surface renders it)', async () => {
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.fritz.data).not.toBeNull());
    expect(result.current).not.toHaveProperty('primaryAction');
  });

  it('does not import the retired next-move selector', () => {
    const hookSources = import.meta.glob('./useHomeCommandCenter.ts', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
    expect(Object.values(hookSources).join('\n')).not.toMatch(/selectHomePrimaryAction|homePrimaryAction/);
  });

  describe('Daily Fritz refetch', () => {
    afterEach(() => { vi.useRealTimers(); });

    it('refetches Fritz once when the Pacific day rolls over, not on every wake or tick', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(new Date('2026-07-11T06:59:50Z')); // 23:59:50 PDT on the 10th
      // The two streaks agree, as the server's always do; a disagreement has its own test (homeStreakConsistency.test.tsx).
      loadDailySummary.mockResolvedValue({ dateKey: '2026-07-10', week: [], weeklyCompletedCount: 4, currentStreakCount: 4, todayComplete: true });
      loadDailyFritz.mockResolvedValueOnce({ state: 'completed', outcome: 'win', rank: 2, currentGame: 3, streak: 4, runDate: '2026-07-10' });
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(1);

      // Wake events on the same day do nothing.
      await act(async () => { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(1);

      loadDailyFritz.mockResolvedValueOnce({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 4, runDate: '2026-07-11' });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(2);
      // Summary (week strip, streak) and the Puzzle card ride on the summary request: refreshed too, once.
      expect(loadDailySummary).toHaveBeenCalledTimes(2);
      expect(result.current.daily.fritz.data?.runDate).toBe('2026-07-11');

      await act(async () => { await vi.advanceTimersByTimeAsync(60 * 60_000); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(2);
    });

    it('a failed Daily Fritz load records the HTTP status on the source (the Home card decides "busy" on 429 only)', async () => {
      loadDailyFritz.mockRejectedValue(Object.assign(new Error('Too many requests.'), { status: 429 }));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.daily.fritz.status).toBe('error'));
      expect(result.current.daily.fritz.errorStatus).toBe(429);
    });

    it('a failed rollover refetch keeps the old data as stale, retries with backoff, and does not storm', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(new Date('2026-07-11T06:59:50Z'));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(1);

      loadDailyFritz.mockRejectedValue(new Error('down'));
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(2);
      expect(result.current.daily.fritz).toMatchObject({ status: 'error', stale: true });
      expect(result.current.daily.fritz.data).not.toBeNull();

      await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(2); // first retry waits 30s
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(loadDailyFritz).toHaveBeenCalledTimes(3);
    });

    it('one failing source at rollover does not block the others', async () => {
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
      vi.setSystemTime(new Date('2026-07-11T06:59:50Z'));
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      loadDailySummary.mockRejectedValue(new Error('summary down'));
      loadDailyFritz.mockResolvedValue({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 4, runDate: '2026-07-11' });
      await act(async () => { await vi.advanceTimersByTimeAsync(15_000); });
      expect(result.current.daily.fritz).toMatchObject({ status: 'ready', stale: false });
      expect(result.current.daily.summary.status).toBe('error');
      expect(result.current.daily.puzzle.status).toBe('error');
    });

    it('retrying from error with carried data goes back to ready+stale (not error) while in flight', async () => {
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.sourceStatus.dailyFritz).toBe('ready'));
      loadDailyFritz.mockRejectedValueOnce(new Error('401'));
      await act(async () => { await result.current.refreshDailyFritz!(); });
      expect(result.current.daily.fritz.status).toBe('error');
      let release!: (v: unknown) => void;
      loadDailyFritz.mockImplementationOnce(() => new Promise((r) => { release = r; }));
      let pending!: Promise<boolean>;
      act(() => { pending = result.current.refreshDailyFritz!(); });
      expect(result.current.daily.fritz).toMatchObject({ status: 'ready', stale: true });
      await act(async () => { release({ state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 1, runDate: '2026-07-10' }); await pending; });
      expect(result.current.daily.fritz).toMatchObject({ status: 'ready', stale: false });
    });

    it('refreshDailyFritz resolves true and replaces the data, and shares one in-flight request', async () => {
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.sourceStatus.dailyFritz).toBe('ready'));
      loadDailyFritz.mockClear();
      loadDailyFritz.mockResolvedValue({ state: 'completed', outcome: 'win', rank: 1, currentGame: 3, streak: 2, runDate: '2026-07-10' });
      let both: boolean[] = [];
      await act(async () => { both = await Promise.all([result.current.refreshDailyFritz!(), result.current.refreshDailyFritz!()]); });
      expect(both).toEqual([true, true]);
      expect(loadDailyFritz).toHaveBeenCalledTimes(1);
      expect(result.current.daily.fritz.data?.state).toBe('completed');
    });
  });
});
