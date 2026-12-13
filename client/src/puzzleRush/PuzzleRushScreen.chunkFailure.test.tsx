// @vitest-environment jsdom
// If the run chunk cannot load (offline, stale deploy), the player must still
// have a retry and a way back; a lazy-load failure is never a dead end.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import * as recovery from '../debug/moduleImportRecovery';
import { PuzzleRushScreen } from './PuzzleRushScreen';

// Reading the export throws inside the dynamic import's .then, so the lazy
// load rejects with a real chunk-load message (a throwing mock factory would
// be re-wrapped by vitest and lose the message).
vi.mock('./PuzzleRushActiveRun', () => ({
  get PuzzleRushActiveRun() {
    throw new Error('Failed to fetch dynamically imported module');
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

describe('PuzzleRushScreen lazy run chunk failure', () => {
  it('offers retry and back instead of a dead end', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(api.startPuzzleRush).mockResolvedValue({
      ok: true,
      run: { id: 'r1', startedAt: new Date().toISOString() },
      puzzles: [{ id: 'p' }],
      stages: [],
      config: { baseSeconds: 120, maxSeconds: 300 },
    } as never);
    render(<PuzzleRushScreen onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /start|play|begin/i }));
    expect(await screen.findByText(/didn.t load/i)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    await waitFor(() => expect(screen.queryByText(/didn.t load/i)).toBeNull());
  });

  it('offers Reload app (which reloads), and makes it primary after a failed Try again', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reload = vi.spyOn(recovery, 'reloadApp').mockImplementation(() => {});
    vi.mocked(api.startPuzzleRush).mockResolvedValue({
      ok: true,
      run: { id: 'r2', startedAt: new Date().toISOString() },
      puzzles: [{ id: 'p' }],
      stages: [],
      config: { baseSeconds: 120, maxSeconds: 300 },
    } as never);
    render(<PuzzleRushScreen onBack={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /start|play|begin/i }));
    await screen.findByText(/didn.t load/i);
    expect(screen.getByRole('button', { name: 'Try again' }).className).toContain('rh-btn--primary');
    expect(screen.getByRole('button', { name: 'Reload app' }).className).not.toContain('rh-btn--primary');
    expect(screen.queryByText(/Still not loading/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/Still not loading\. Reload the app/i);
    expect(screen.getByRole('button', { name: 'Reload app' }).className).toContain('rh-btn--primary');
    expect(screen.getByRole('button', { name: 'Try again' }).className).not.toContain('rh-btn--primary');

    fireEvent.click(screen.getByRole('button', { name: 'Reload app' }));
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
