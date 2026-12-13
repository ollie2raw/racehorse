// The Rush hub must show the same streak as Home (Fritz or puzzle days), and a
// resumed run that is too old to score must be flagged before it is played.
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import { getHomeDailySummary } from '../features/daily/homeDailySummaryApi';
import { PuzzleRushScreen } from './PuzzleRushScreen';

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'oliver' }, loading: false }),
}));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));

vi.mock('../features/daily/homeDailySummaryApi', () => ({
  getHomeDailySummary: vi.fn().mockResolvedValue({
    ok: true,
    today: '2026-12-10',
    week: [],
    weeklyCompletedCount: 5,
    currentStreakCount: 6,
    todayComplete: true,
  }),
}));

vi.mock('./api', () => ({
  // Rush-only streak is deliberately different from Home's.
  fetchPuzzleRushToday: vi.fn().mockResolvedValue({
    ok: true,
    runDate: '2026-12-10',
    personalBest: 100,
    streakDays: 1,
    playedToday: true,
    officialRunComplete: true,
  }),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

describe('PuzzleRushScreen hub streak', () => {
  it("shows Home's streak, not the Rush-only count", async () => {
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    expect(await screen.findByText('6 days')).toBeInTheDocument();
    expect(screen.queryByText('1 day')).toBeNull();
  });

  it('holds a resumed run that is too old to score behind a notice instead of silently starting it', async () => {
    vi.mocked(api.startPuzzleRush).mockResolvedValueOnce({
      ok: true,
      replayed: true,
      run: { id: 'r1', startedAt: new Date(Date.now() - 3600_000).toISOString() },
      puzzles: [],
      stages: [],
      config: { baseSeconds: 120, maxSeconds: 300 },
    } as never);
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /play again/i }));
    expect(await screen.findByText(/a run from earlier was never saved/i)).toBeInTheDocument();
    // Anti-trap: the second tap must start the held run (no second /start, notice gone).
    fireEvent.click(screen.getByRole('button', { name: /play again/i }));
    // The hub (and its notice) is replaced by the run itself: the start button is gone.
    await waitFor(() => expect(document.querySelector('[data-ui="rush-start-button"]')).toBeNull());
    expect(screen.queryByText(/a run from earlier was never saved/i)).toBeNull();
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
  });

  it("falls back to /today's streak when the Home summary cannot be read", async () => {
    vi.mocked(getHomeDailySummary).mockRejectedValueOnce(new Error('boom'));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    expect(await screen.findByText('1 day')).toBeInTheDocument();
    expect(screen.queryByText('6 days')).toBeNull();
  });

  it('shows /today\'s streak (not 0) while the summary is still loading', async () => {
    vi.mocked(getHomeDailySummary).mockReturnValueOnce(new Promise(() => {}));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    expect(await screen.findByText('1 day')).toBeInTheDocument();
    expect(screen.queryByText('0 days')).toBeNull();
  });
});
