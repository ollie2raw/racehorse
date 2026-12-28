// @vitest-environment jsdom
/**
 * Home shows two streaks: "Fritz streak N" on the Daily Fritz card and the strip ("Daily streak" / "Start your streak"). Both use one server
 * rule and the strip's days include every Fritz day, so the strip's streak can never honestly be lower than the Fritz streak for the same day.
 */
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';
import { HomeStreakStrip } from './components/HomeStreakStrip';
import { isNewPlayer } from './firstGameCardPolicy';
import { withDaily } from './homeDailyRefresh';
import { useHomeCommandCenter } from './useHomeCommandCenter';

const L = vi.hoisted(() => ({
  loadDailySummary: vi.fn(), loadDailyFritz: vi.fn(), loadSocialPresence: vi.fn(), loadSocialActivity: vi.fn(),
  loadSocialRivals: vi.fn(), loadRanking: vi.fn(), loadJourney: vi.fn(), loadTournament: vi.fn(),
}));
vi.mock('./homeDataLoaders', () => L);
const user = { id: 'user-a' };
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user, profile: { id: 'user-a', username: 'a' }, loading: false }) }));

const tournament = { upcoming: [], registrations: [], error: null, isLoading: false, hasLoaded: true } as unknown as AppRoutesTournamentProps['tournament'];
const DAY = '2099-06-01';
const summary = (streak: number, dateKey = DAY) => ({ dateKey, week: [], weeklyCompletedCount: Math.min(streak, 1), currentStreakCount: streak, todayComplete: streak > 0 });
const fritz = { state: 'completed', outcome: 'win', rank: 4, currentGame: null, streak: 18, runDate: DAY };

describe('Home streak strip agrees with the Daily Fritz card', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    L.loadDailyFritz.mockResolvedValue(fritz);
    for (const f of [L.loadRanking, L.loadJourney, L.loadTournament]) f.mockResolvedValue({});
  });

  it('asks again, past the browser cache, when the summary says 0 beside an 18-day Fritz streak', async () => {
    L.loadDailySummary.mockResolvedValueOnce(summary(0)).mockResolvedValue(summary(18));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.summary.data?.currentStreakCount).toBe(18));
    expect(result.current.daily.summary.data?.historyUnavailable).toBeUndefined();
    expect(L.loadDailySummary).toHaveBeenCalledTimes(2);
    expect(L.loadDailySummary).toHaveBeenLastCalledWith({ fresh: true });
  });

  it('never shows "Start your streak" when the second answer still disagrees', async () => {
    L.loadDailySummary.mockResolvedValue(summary(0));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(L.loadDailySummary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.daily.puzzle.status).toBe('error'));
    render(<HomeStreakStrip summary={result.current.daily.summary} />);
    expect(screen.queryByText('Start your streak')).toBeNull();
    expect(screen.getByText('Streak unavailable right now')).toBeTruthy();
    expect(L.loadDailySummary, 'one extra request, never a loop').toHaveBeenCalledTimes(2);
  });

  it.each([['equal', summary(18)], ['higher, because Puzzle Rush days count too', summary(25)], ['for another day', summary(0, '2099-05-31')]])(
    'leaves a summary that is %s alone', async (_name, data) => {
      L.loadDailySummary.mockResolvedValue(data);
      const { result } = renderHook(() => useHomeCommandCenter(tournament));
      await waitFor(() => expect(result.current.daily.fritz.status).toBe('ready'));
      await waitFor(() => expect(result.current.daily.summary.data).toEqual(data));
      expect(L.loadDailySummary).toHaveBeenCalledTimes(1);
    });

  it('does not ask twice when the server already said its history is unavailable', async () => {
    L.loadDailySummary.mockResolvedValue({ ...summary(0), historyUnavailable: true });
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.fritz.status).toBe('ready'));
    expect(result.current.daily.summary.data?.historyUnavailable).toBe(true);
    expect(L.loadDailySummary).toHaveBeenCalledTimes(1);
  });

  it('a second request that fails leaves the streak hidden, and Retry can still bring it back', async () => {
    L.loadDailySummary.mockResolvedValueOnce(summary(0)).mockRejectedValueOnce(new Error('offline')).mockResolvedValue(summary(18));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.summary.status).toBe('error'));
    expect(result.current.daily.summary.data?.historyUnavailable).toBe(true);
    await act(async () => { await result.current.refreshDaily?.(); });
    expect(result.current.daily.summary.data?.currentStreakCount).toBe(18);
    expect(result.current.daily.summary.data?.historyUnavailable).toBeUndefined();
    expect(L.loadDailySummary).toHaveBeenCalledTimes(3);
  });

  it('Retry during the second request shares it, so an old answer cannot replace a new one', async () => {
    let answer!: (data: unknown) => void;
    L.loadDailySummary.mockResolvedValueOnce(summary(0)).mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(L.loadDailySummary).toHaveBeenCalledTimes(2));
    await act(async () => { const retry = result.current.refreshDaily?.(); answer(summary(18)); await retry; });
    expect(L.loadDailySummary).toHaveBeenCalledTimes(2);
    expect(result.current.daily.summary.data?.currentStreakCount).toBe(18);
  });

  it('a Fritz card that loads on its own Retry triggers the same check', async () => {
    L.loadDailyFritz.mockRejectedValueOnce(new Error('offline')).mockResolvedValue(fritz);
    L.loadDailySummary.mockResolvedValueOnce(summary(0)).mockResolvedValue(summary(18));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.fritz.status).toBe('error'));
    await act(async () => { await result.current.refreshDailyFritz?.(); });
    await waitFor(() => expect(result.current.daily.summary.data?.currentStreakCount).toBe(18));
  });

  it('keeps the wrong streak hidden at midnight, when the new day of Fritz arrives before the new summary; and it is not a new player', async () => {
    L.loadDailySummary.mockResolvedValue(summary(0));
    L.loadDailyFritz.mockResolvedValue({ ...fritz, state: 'unstarted' });
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(L.loadDailySummary).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(result.current.daily.summary.stale).toBe(false));
    const nextDay = { ...result.current.daily.fritz, data: { ...result.current.daily.fritz.data!, runDate: '2099-06-02' } };
    const model = withDaily(result.current, 'fritz', nextDay);
    expect(model.daily.summary.data?.historyUnavailable).toBe(true);
    const settled = { ...result.current, sourceStatus: {} as typeof result.current.sourceStatus, journey: { ...result.current.journey, data: null }, stats: { ...result.current.stats, data: null } };
    expect(isNewPlayer(settled)).toBe(false);
  });

  it('Retry goes past the browser cache', async () => {
    L.loadDailySummary.mockResolvedValue(summary(18));
    const { result } = renderHook(() => useHomeCommandCenter(tournament));
    await waitFor(() => expect(result.current.daily.summary.status).toBe('ready'));
    await act(async () => { await result.current.refreshDaily?.(); });
    expect(L.loadDailySummary).toHaveBeenLastCalledWith({ fresh: true });
  });
});
