// After a finished run the hub must show the new personal best, streak and "played" state without a reload.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import { getHomeDailySummary } from '../features/daily/homeDailySummaryApi';
import { PuzzleRushScreen } from './PuzzleRushScreen';

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, profile: { id: 'u1', username: 'oliver' }, loading: false }),
}));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('./PuzzleRushActiveRun', () => ({
  PuzzleRushActiveRun: ({ onBack }: { onBack: () => void }) => <button onClick={onBack}>Back to hub</button>,
}));
vi.mock('../features/daily/homeDailySummaryApi', () => ({ getHomeDailySummary: vi.fn() }));
vi.mock('./api', () => ({
  fetchPuzzleRushToday: vi.fn(),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

const summary = (streak: number) => ({ ok: true as const, today: '2026-12-22', week: [], weeklyCompletedCount: streak, currentStreakCount: streak, todayComplete: streak > 0 }) as never;

describe('PuzzleRushScreen after a run', () => {
  it('replaces the pre-run hub stats with the fresh ones when the player returns', async () => {
    vi.mocked(api.fetchPuzzleRushToday)
      .mockResolvedValueOnce({ ok: true, runDate: '2026-12-22', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false } as never)
      .mockResolvedValue({ ok: true, runDate: '2026-12-22', personalBest: 4200, streakDays: 1, playedToday: true, officialRunComplete: true } as never);
    vi.mocked(getHomeDailySummary).mockResolvedValueOnce(summary(0)).mockResolvedValue(summary(1));
    vi.mocked(api.startPuzzleRush).mockResolvedValue({
      ok: true,
      run: { id: 'r1', startedAt: new Date().toISOString() },
      puzzles: [],
      stages: [],
      config: { baseSeconds: 120, maxSeconds: 300 },
    } as never);

    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    expect(await screen.findByText('0 days')).toBeInTheDocument();
    expect(screen.queryByText('4200')).toBeNull();

    fireEvent.click(await screen.findByRole('button', { name: /start|play/i }));
    fireEvent.click(await screen.findByRole('button', { name: /back to hub/i }));

    expect(await screen.findByText('4200')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('1 day')).toBeInTheDocument());
    expect(getHomeDailySummary).toHaveBeenLastCalledWith({ fresh: true });
  });
});
