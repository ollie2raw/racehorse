import { describe, expect, it, vi, afterEach } from 'vitest';
import { act, render } from '@testing-library/react';
import { getHomeDailySummary } from '../features/daily/homeDailySummaryApi';
import * as api from './api';
import { PuzzleRushScreen } from './PuzzleRushScreen';
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'o' }, loading: false }) }));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({
  getHomeDailySummary: vi.fn().mockResolvedValue({ ok: true, today: 'x', week: [], weeklyCompletedCount: 1, currentStreakCount: 6, todayComplete: true }),
}));
vi.mock('./api', () => ({
  fetchPuzzleRushToday: vi.fn().mockResolvedValue({ ok: true, runDate: 'x', personalBest: 1, streakDays: 1, playedToday: true, officialRunComplete: true }),
  fetchPuzzleRushLeaderboard: vi.fn(), startPuzzleRush: vi.fn(), reportPuzzleRushPuzzle: vi.fn(), completePuzzleRush: vi.fn(),
}));
afterEach(() => vi.useRealTimers());
describe('PuzzleRushScreen midnight rollover', () => {
  it('refetches the Home-summary streak fresh when the Pacific day rolls over, without double-firing /today', async () => {
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
    vi.setSystemTime(new Date(Date.UTC(2026, 5, 11, 6, 59, 59, 0)));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(10); });
    const before = vi.mocked(getHomeDailySummary).mock.calls.length;
    const todayBefore = vi.mocked(api.fetchPuzzleRushToday).mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(2500); });
    expect(vi.mocked(getHomeDailySummary).mock.calls.length).toBe(before + 1);
    expect(vi.mocked(getHomeDailySummary).mock.calls.at(-1)?.[0]).toEqual({ fresh: true });
    expect(vi.mocked(api.fetchPuzzleRushToday).mock.calls.length).toBe(todayBefore + 1);
  });
});
