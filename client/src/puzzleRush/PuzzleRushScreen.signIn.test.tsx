// Signing in while the Puzzle Rush hub is open must re-read the stats (they were read signed out and are not the player's).
import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import { getHomeDailySummary } from '../features/daily/homeDailySummaryApi';
import { PuzzleRushScreen } from './PuzzleRushScreen';

const auth = vi.hoisted(() => ({ value: { user: null as { id: string } | null, profile: null as { id: string; username: string } | null, loading: false } }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth.value }));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('./PuzzleRushActiveRun', () => ({ PuzzleRushActiveRun: () => null }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({ getHomeDailySummary: vi.fn() }));
vi.mock('./api', () => ({
  fetchPuzzleRushToday: vi.fn(),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

describe('PuzzleRushScreen on sign-in', () => {
  it('re-reads the hub stats when the auth user appears, without a reload', async () => {
    vi.mocked(api.fetchPuzzleRushToday)
      .mockResolvedValueOnce({ ok: true, runDate: '2026-12-22', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false } as never)
      .mockResolvedValue({ ok: true, runDate: '2026-12-22', personalBest: 4200, streakDays: 3, playedToday: true, officialRunComplete: true } as never);
    vi.mocked(getHomeDailySummary).mockResolvedValue({ ok: true as const, today: '2026-12-22', week: [], weeklyCompletedCount: 3, currentStreakCount: 3, todayComplete: true } as never);

    const { rerender } = render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(api.fetchPuzzleRushToday).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('4200')).toBeNull();

    auth.value = { user: { id: 'u1' }, profile: { id: 'u1', username: 'oliver' }, loading: false };
    rerender(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);

    expect(await screen.findByText('4200')).toBeInTheDocument();
    expect(api.fetchPuzzleRushToday).toHaveBeenCalledTimes(2);
  });
});
