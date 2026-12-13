// @vitest-environment jsdom
// Integration of two hub notices that arrive from different tracks: a stale
// resumed run held back from /start (staleRunNotice) and a finished run still
// being saved (pendingSave). Neither may suppress, overwrite or clear the other.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import { PuzzleRushScreen } from './PuzzleRushScreen';
import { resetCompletionDurabilityForTests, savePendingCompletion } from './completionDurability';

class MockRequestError extends Error {
  status?: number;
  constructor(message: string, status?: number) {
    super(message);
    this.status = status;
  }
}

vi.mock('../auth/useAuth', () => ({
  useAuth: () => ({ user: { id: 'u1' }, profile: { id: 'u1', username: 'oliver' }, loading: false }),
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
  isDefinitiveRushFailure: (error: unknown) =>
    [400, 404, 409].includes((error as { status?: number } | null)?.status ?? 0),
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

type CompleteMode = 'offline' | 'confirmed' | 'rejected';
let mode: CompleteMode = 'offline';

const STALE_NOTICE = /a run from earlier was never saved/i;
const staleStart = () =>
  ({
    ok: true,
    replayed: true,
    run: { id: 'stale-run', startedAt: new Date(Date.now() - 3600_000).toISOString() },
    puzzles: [],
    stages: [],
    config: { baseSeconds: 120, maxSeconds: 300 },
  }) as never;

const pendingBanner = () => document.querySelector('[data-ui="rush-pending-save"]');
const staleNotice = () => document.querySelector('[data-ui="rush-stale-run-notice"]');

async function reachStaleHold() {
  fireEvent.click(await screen.findByRole('button', { name: /play again/i }));
  await screen.findByText(STALE_NOTICE);
}

beforeEach(() => {
  mode = 'offline';
  resetCompletionDurabilityForTests();
  window.localStorage.clear();
  savePendingCompletion({ userId: 'u1', runId: 'finished-run', clientReportedScore: 40 });
  vi.mocked(api.startPuzzleRush).mockReset().mockResolvedValue(staleStart());
  vi.mocked(api.completePuzzleRush)
    .mockReset()
    .mockImplementation((async () => {
      if (mode === 'confirmed') {
        return { ok: true, replayed: false, run: { id: 'finished-run', status: 'completed', totalScore: 40 } };
      }
      if (mode === 'rejected') throw new MockRequestError('Run not found', 404);
      throw new MockRequestError('Failed to fetch');
    }) as never);
});

afterEach(() => cleanup());

describe('PuzzleRushScreen: held stale run + stored pending completion', () => {
  it('shows both notices at once; neither suppresses or overwrites the other', async () => {
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('failed'));
    await reachStaleHold();

    expect(pendingBanner()).not.toBeNull();
    expect(pendingBanner()?.getAttribute('data-status')).toBe('failed');
    expect(screen.getByText(/isn't saved yet/i)).toBeInTheDocument();
    expect(staleNotice()).not.toBeNull();
    expect(screen.getByRole('button', { name: /try saving again/i })).toBeInTheDocument();
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
  });

  it('a confirmed pending save does not clear the stale-run hold', async () => {
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('failed'));
    await reachStaleHold();

    mode = 'confirmed';
    fireEvent.click(screen.getByRole('button', { name: /try saving again/i }));
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('saved'));
    expect(screen.getByText(/last run is saved: 40 points/i)).toBeInTheDocument();
    expect(staleNotice()).not.toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /dismiss/i }));
    await waitFor(() => expect(pendingBanner()).toBeNull());
    expect(staleNotice()).not.toBeNull();
    // The hold still guards the start path: no second /start, no run view.
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-ui="rush-start-button"]')).not.toBeNull();
  });

  it('a terminal rejection does not clear the stale-run hold', async () => {
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('failed'));
    await reachStaleHold();

    mode = 'rejected';
    fireEvent.click(screen.getByRole('button', { name: /try saving again/i }));
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('rejected'));
    expect(staleNotice()).not.toBeNull();
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
  });

  it('a stale hold arriving while the save is already settled leaves the settled banner alone', async () => {
    mode = 'confirmed';
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('saved'));
    await reachStaleHold();
    expect(pendingBanner()?.getAttribute('data-status')).toBe('saved');
    expect(screen.getByText(/last run is saved: 40 points/i)).toBeInTheDocument();
    expect(staleNotice()).not.toBeNull();
  });

  it('while a save is unresolved, a stale run is never silently started (first tap holds it)', async () => {
    render(<PuzzleRushScreen onBack={() => {}} onNavigate={() => {}} />);
    await waitFor(() => expect(pendingBanner()?.getAttribute('data-status')).toBe('failed'));
    await reachStaleHold();
    // No run view: the hub (with its start button) is still what is on screen.
    expect(document.querySelector('[data-ui="rush-start-button"]')).not.toBeNull();
    expect(pendingBanner()).not.toBeNull();
    expect(api.startPuzzleRush).toHaveBeenCalledTimes(1);
  });
});
