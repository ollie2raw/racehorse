// @vitest-environment jsdom
// A genuine render error in the lazy run view must reach the app ErrorBoundary
// (Sentry/onError), not be swallowed by the chunk-failure retry panel.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import * as api from './api';
import { PuzzleRushScreen } from './PuzzleRushScreen';
import { ErrorBoundary } from '../components/ErrorBoundary';

vi.mock('./PuzzleRushActiveRun', () => ({
  PuzzleRushActiveRun: () => {
    throw new Error('Cannot read properties of undefined');
  },
}));
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, profile: { id: 'u1', username: 'oliver' }, loading: false }),
}));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({
  getHomeDailySummary: vi.fn().mockResolvedValue({ ok: true, today: '2026-12-10', week: [], weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false }),
}));
vi.mock('./api', () => ({
  isDefinitiveRushFailure: () => false,
  fetchPuzzleRushToday: vi.fn().mockResolvedValue({ ok: true, runDate: '2026-12-10', personalBest: null, streakDays: 0, playedToday: false }),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

afterEach(cleanup);

describe('ChunkLoadGuard', () => {
  it('rethrows non-chunk errors to the enclosing ErrorBoundary', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const onError = vi.fn();
    vi.mocked(api.startPuzzleRush).mockResolvedValue({
      ok: true,
      run: { id: 'r1', startedAt: new Date().toISOString() },
      puzzles: [{ id: 'p' }],
      stages: [],
      config: { baseSeconds: 120, maxSeconds: 300 },
    } as never);
    render(
      <ErrorBoundary onError={onError}>
        <PuzzleRushScreen onBack={() => {}} />
      </ErrorBoundary>,
    );
    fireEvent.click(await screen.findByRole('button', { name: /start|play|begin/i }));
    expect(await screen.findByText('Something went wrong')).toBeTruthy();
    expect(screen.queryByText(/didn.t load/i)).toBeNull();
    expect(onError).toHaveBeenCalledTimes(1);
  });
});
