// Puzzle Rush on a guest session: one tap from signed out to a run, recovery when the session cannot be made, and an honest "not ranked" note.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import * as api from './api';
import { PuzzleRushScreen } from './PuzzleRushScreen';

const ensureGuestSession = vi.hoisted(() => vi.fn());
const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth.value }));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('./PuzzleRushActiveRun', () => ({ default: () => <p>run screen</p>, PuzzleRushActiveRun: () => <p>run screen</p> }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({ getHomeDailySummary: vi.fn().mockResolvedValue(null) }));
vi.mock('./api', () => ({
  fetchPuzzleRushToday: vi.fn(),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

const today = (extra = {}) => ({ ok: true, runDate: '2027-01-01', personalBest: null, streakDays: 0, playedToday: false, officialRunComplete: false, ...extra }) as never;
const start = () => screen.getByRole('button', { name: /play as guest|sign in to play|start puzzle rush|starting/i });
const show = (onOpenAuth = vi.fn()) => { render(<PuzzleRushScreen onBack={() => {}} onOpenAuth={onOpenAuth} />); return onOpenAuth; };

describe('Puzzle Rush guest entry', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
    auth.value = { user: null, profile: null, loading: false, ensureGuestSession };
    vi.mocked(api.fetchPuzzleRushToday).mockResolvedValue(today());
  });
  afterEach(() => vi.unstubAllEnvs());

  it('with the flag off, signed out still means sign in, and no session is made', () => {
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'false');
    const onOpenAuth = show();
    expect(start()).toHaveTextContent('Sign in to play');
    fireEvent.click(start());
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
    expect(ensureGuestSession).not.toHaveBeenCalled();
    expect(api.startPuzzleRush).not.toHaveBeenCalled();
  });

  it('makes the session before asking for a run, and only when tapped', async () => {
    let release: (value: { error: null }) => void = () => {};
    ensureGuestSession.mockReturnValue(new Promise((resolve) => { release = resolve; }));
    vi.mocked(api.startPuzzleRush).mockRejectedValue(new Error('Create a free account to play today’s challenge.'));
    show();
    expect(ensureGuestSession).not.toHaveBeenCalled();
    fireEvent.click(start());
    expect(start()).toBeDisabled();
    expect(api.startPuzzleRush).not.toHaveBeenCalled();
    release({ error: null });
    await waitFor(() => expect(api.startPuzzleRush).toHaveBeenCalledTimes(1));
    // The server's own switch is off: its reason is shown, not a dead button.
    expect(await screen.findByText('Create a free account to play today’s challenge.')).toBeInTheDocument();
  });

  it('says why when the session cannot be made, and lets the visitor try again', async () => {
    ensureGuestSession.mockResolvedValue({ error: 'You appear to be offline.' });
    show();
    fireEvent.click(start());
    expect(await screen.findByRole('alert')).toHaveTextContent('You appear to be offline.');
    expect(api.startPuzzleRush).not.toHaveBeenCalled();
    expect(start()).toBeEnabled();
  });

  it('tells a guest their runs are not ranked and offers an account', async () => {
    auth.value = { ...auth.value, user: { id: 'g1', is_anonymous: true } };
    vi.mocked(api.fetchPuzzleRushToday).mockResolvedValue(today({ latestGuestRun: { runDate: '2027-01-01', totalScore: 900 } }));
    const onOpenAuth = show();
    expect(await screen.findByText(/Your last guest run: 900\. Guest runs are never ranked/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Create free account' }));
    expect(onOpenAuth).toHaveBeenCalledTimes(1);
  });

  it('still shows the guest result after the player has an account, without asking for another', async () => {
    auth.value = { ...auth.value, user: { id: 'g1', is_anonymous: false } };
    vi.mocked(api.fetchPuzzleRushToday).mockResolvedValue(today({ latestGuestRun: { runDate: '2027-01-01', totalScore: 900 } }));
    show();
    expect(await screen.findByText(/Your last guest run: 900/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create free account' })).toBeNull();
  });
});
