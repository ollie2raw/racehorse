import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import * as api from './api';
import * as summaryApi from '../features/daily/homeDailySummaryApi';
import { PuzzleRushScreen } from './PuzzleRushScreen';
import { isStaleResumedRun } from './rushStaleRun';
import { resolveHubStreak } from './rushHubStreak';

let authUser: { id: string } | null = { id: 'u1' };
vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: authUser, profile: authUser ? { username: 'oliver' } : null, loading: false }),
}));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({ getHomeDailySummary: vi.fn() }));
vi.mock('./api', () => ({
  fetchPuzzleRushToday: vi.fn(),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

const today = { ok: true, runDate: '2026-12-10', personalBest: 100, streakDays: 3, playedToday: true, officialRunComplete: true };
const summary = (n: number) => ({ ok: true, today: '2026-12-10', week: [], weeklyCompletedCount: 1, currentStreakCount: n, todayComplete: true });
const startOf = (ageSec: number, replayed = true) =>
  ({
    ok: true,
    replayed,
    run: { id: 'r1', startedAt: new Date(Date.now() - ageSec * 1000).toISOString() },
    puzzles: [],
    stages: [],
    config: { baseSeconds: 120, maxSeconds: 300 },
  }) as never;

beforeEach(() => {
  authUser = { id: 'u1' };
  vi.mocked(api.fetchPuzzleRushToday).mockReset().mockResolvedValue(today as never);
  vi.mocked(summaryApi.getHomeDailySummary).mockReset().mockResolvedValue(summary(6) as never);
  vi.mocked(api.startPuzzleRush).mockReset();
});

describe('summary fallbacks', () => {
  it('falls back to /today streak when the summary fetch rejects', async () => {
    vi.mocked(summaryApi.getHomeDailySummary).mockRejectedValue(new Error('boom'));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    expect(await screen.findByText('3 days')).toBeInTheDocument();
  });

  it('shows /today streak shape-wise while summary is slow, then switches to Home streak', async () => {
    let resolve!: (v: unknown) => void;
    vi.mocked(summaryApi.getHomeDailySummary).mockReturnValue(new Promise((r) => (resolve = r)) as never);
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await screen.findByRole('button', { name: /play again/i });
    await act(async () => resolve(summary(6)));
    expect(await screen.findByText('6 days')).toBeInTheDocument();
  });

  it('signed-out still renders without crashing', async () => {
    authUser = null;
    vi.mocked(api.fetchPuzzleRushToday).mockRejectedValue(new Error('401'));
    vi.mocked(summaryApi.getHomeDailySummary).mockRejectedValue(new Error('401'));
    const { container } = render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await act(async () => {});
    expect(container.firstChild).not.toBeNull();
  });

  it('NaN summary streak falls back', () => {
    expect(resolveHubStreak({ currentStreakCount: Number.NaN }, 4)).toBe(4);
  });
});

describe('stale threshold boundary (max 300 + grace 10 = 310s)', () => {
  const NOW = Date.parse('2026-12-10T12:00:00Z');
  const at = (ms: number) => ({ replayed: true, run: { startedAt: new Date(NOW - ms).toISOString() } });
  const cfg = { maxSeconds: 300 };
  it('exactly 310s is not stale (strict >)', () => expect(isStaleResumedRun(at(310_000), cfg, NOW)).toBe(false));
  it('310s - 1ms is not stale', () => expect(isStaleResumedRun(at(309_999), cfg, NOW)).toBe(false));
  it('310s + 1ms is stale', () => expect(isStaleResumedRun(at(310_001), cfg, NOW)).toBe(true));
});

describe('stale run flow', () => {
  it('replayed run younger than threshold resumes straight into the run', async () => {
    vi.mocked(api.startPuzzleRush).mockResolvedValue(startOf(60));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /play again/i }));
    await act(async () => {});
    expect(screen.queryByText(/a run from earlier was never saved/i)).toBeNull();
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
  });

  it('second press while the notice is shown plays the held run without a second /start', async () => {
    vi.mocked(api.startPuzzleRush).mockResolvedValue(startOf(3600));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    fireEvent.click(await screen.findByRole('button', { name: /play again/i }));
    expect(await screen.findByText(/a run from earlier was never saved/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /play again/i }));
    await act(async () => {});
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(/a run from earlier was never saved/i)).toBeNull();
  });

  it('rapid double click while starting does not produce two /start calls', async () => {
    vi.mocked(api.startPuzzleRush).mockResolvedValue(startOf(3600));
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    const btn = await screen.findByRole('button', { name: /play again/i });
    fireEvent.click(btn);
    fireEvent.click(btn);
    await act(async () => {});
    expect(vi.mocked(api.startPuzzleRush).mock.calls.length).toBeLessThanOrEqual(1);
  });
});
