// @vitest-environment jsdom
// A result played as a guest never counts for a streak or a board, even after the guest makes an account (docs/ops/guest-origin.md). No guest
// surface may say otherwise, and a guest can delete their account without typing a machine-made handle.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { DailyFritzSetResult, DailyFritzTodayResponse } from '../dailyFritz/api';
import { buildDailyFritzSetOverlayViewModel } from '../dailyFritz/buildDailyFritzSetOverlayViewModel';
import { buildDailyFritzFinalOverlayViewModel } from '../dailyFritz/buildFinalOverlayViewModel';
import { buildDailyFritzHubViewModel } from '../dailyFritz/dailyFritzHubViewModel';
import GamesPage from '../games/GamesPage';
import * as rushApi from '../puzzleRush/api';
import { PuzzleRushScreen } from '../puzzleRush/PuzzleRushScreen';
import { SettingsScreen } from '../screens/SettingsScreen';

const auth = vi.hoisted(() => ({ value: {} as Record<string, unknown> }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => auth.value }));
vi.mock('../components/GlobalNav', () => ({ GlobalNav: () => null }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../modules/review/HistoricalGameReviewPortal', () => ({ HistoricalGameReviewPortal: () => null }));
vi.mock('../ui/LayoutScreen', () => ({ default: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('../features/daily/homeDailySummaryApi', () => ({ getHomeDailySummary: vi.fn().mockResolvedValue(null) }));
vi.mock('../puzzleRush/api', () => ({
  fetchPuzzleRushToday: vi.fn(),
  fetchPuzzleRushLeaderboard: vi.fn(),
  startPuzzleRush: vi.fn(),
  reportPuzzleRushPuzzle: vi.fn(),
  completePuzzleRush: vi.fn(),
}));

/** Wording that would tell a guest their result keeps or feeds a streak. */
const STREAK_PROMISE = /(keep|save)s?[^.]*streak|counts? toward your streak|streak is intact|streak survives/i;

const setResult = {
  version: 2,
  format: 'best_of_3',
  playerGamesWon: 0,
  fritzGamesWon: 2,
  totalPointDiff: -30,
  setWinner: 'opponent',
  games: [],
  run_date: '2027-01-05',
} as unknown as DailyFritzSetResult;

const today = (extra: Partial<DailyFritzTodayResponse> = {}) =>
  ({ ok: true, run_date: '2027-01-05', attempt_status: 'none', next_action: 'play_hand', streak: 0, winning_score: 60, rank: null, newcomer_ramp: true, ...extra }) as DailyFritzTodayResponse;

const finalCard = (extra: Record<string, unknown>) =>
  buildDailyFritzFinalOverlayViewModel({
    setResult, rank: null, runDate: '2027-01-05', fritzTier: 'rookie', shareStreak: 3, canViewLeaderboard: true, onPrimary: () => {}, onSecondary: () => {}, ...extra,
  });

afterEach(() => { cleanup(); vi.unstubAllEnvs(); });

describe('Daily Fritz cards for a guest', () => {
  it('the set result says a guest result never counts, and what an account keeps', () => {
    const actions = { continueSet: vi.fn(), submitCompletedGame: vi.fn(), closeEmbeddedRun: vi.fn(), loadToday: vi.fn(), openLeaderboardForRunDate: vi.fn(), clearOverlay: vi.fn(), retryFinalSubmission: vi.fn(), startPractice: vi.fn() };
    const state = { kind: 'final' as const, completedGame: { gameNumber: 2, playerScore: 30, fritzScore: 60 }, setResult, rank: null, canViewLeaderboard: true };
    const text = buildDailyFritzSetOverlayViewModel(state as never, actions, { guestSavePrompt: { onCreateAccount: vi.fn() } }).savePrompt?.text ?? '';
    expect(text).not.toMatch(STREAK_PROMISE);
    expect(text).toMatch(/never count toward a streak or the leaderboard, even after/i);
    expect(text).toMatch(/keep your games/i);
  });

  it.each([
    ['a warm-up set', { newcomerRamp: true }],
    ['an unverified set', { verificationStatus: 'rejected' }],
    ['a lost set', {}],
  ])('the finished card for %s makes no streak claim', (_name, extra) => {
    const card = finalCard({ ...extra, guestResult: true });
    expect(card.note).toBe('Guest result: it does not count toward a streak or the leaderboard.');
    expect(card.streakHeld).toBe(false);
  });

  it('keeps the account wording for an account', () => {
    expect(finalCard({ newcomerRamp: true }).note).toMatch(/counts toward your streak/);
  });

  it.each([
    ['signed out with guest play on', () => buildDailyFritzHubViewModel(null, null, 0, false, false, true)],
    ['a guest before playing', () => buildDailyFritzHubViewModel(today(), null, 0, false, true, true, true)],
    ['a guest after playing', () => buildDailyFritzHubViewModel(today({ attempt_status: 'completed', next_action: 'view_results', verification_status: 'verified', newcomer_ramp: false }), null, 0, false, true, true, true)],
    ['the guest set after sign-up', () => buildDailyFritzHubViewModel(today({ attempt_status: 'completed', next_action: 'view_results', guest_origin: true }), null, 0, false, true, true)],
  ])('the hub for %s says guest results are not counted', (_name, build) => {
    expect(build().leaderboardSupportLine).toBe('Guest results do not count toward a streak or the leaderboard');
  });

  it('the hub for an account is unchanged', () => {
    expect(buildDailyFritzHubViewModel(today(), null, 0, false, true).leaderboardSupportLine).toBe('Warm-up set: counts toward your streak, not the board');
  });
});

describe('Puzzle Rush and Games for a guest', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
    vi.mocked(rushApi.fetchPuzzleRushToday).mockResolvedValue({ ok: true, runDate: '2027-01-05', personalBest: null, streakDays: 0, playedToday: false } as never);
  });

  it.each([['signed out', null], ['on a guest session', { id: 'g1', is_anonymous: true }]])('the hub %s promises no streak', async (_name, user) => {
    auth.value = { user, profile: null, loading: false, ensureGuestSession: vi.fn() };
    const { container } = render(<PuzzleRushScreen onBack={() => {}} onOpenAuth={() => {}} />);
    await screen.findAllByText(/Guest runs never count toward a streak or the daily board/);
    expect(container.textContent).not.toMatch(STREAK_PROMISE);
  });

  it('the Games page offers to keep the games, not a streak', () => {
    const { container } = render(<GamesPage signedIn isGuest onOpenAuth={() => {}} onBack={() => {}} />);
    expect(container.textContent).not.toMatch(/with your streak/);
    expect(container.textContent).toMatch(/Create an account to keep them/);
  });
});

describe('deleting a guest account', () => {
  const show = (user: Record<string, unknown>, username: string) => {
    const onDeleteAccount = vi.fn(() => Promise.resolve({ error: null }));
    render(<SettingsScreen authUser={user as never} authProfile={{ id: 'u', username } as never} onDeleteAccount={onDeleteAccount} />);
    fireEvent.click(screen.getByRole('button', { name: /delete account/i }));
    return onDeleteAccount;
  };

  it('asks a guest for DELETE, never for the machine-made handle', async () => {
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
    const onDeleteAccount = show({ id: 'g1', is_anonymous: true }, 'user_1a2b3c4d');
    expect(document.body.textContent).not.toContain('user_1a2b3c4d) to confirm');
    const button = screen.getByRole('button', { name: /delete my account/i });
    const field = screen.getByLabelText('Type DELETE to confirm');
    expect(button).toHaveProperty('disabled', true);
    fireEvent.change(field, { target: { value: 'delet' } });
    expect(button).toHaveProperty('disabled', true);
    fireEvent.change(field, { target: { value: 'Delete' } });
    fireEvent.click(button);
    await waitFor(() => expect(onDeleteAccount).toHaveBeenCalledWith('Delete'));
  });

  it('also takes the username, for a guest who has just signed up and whose session has not caught up', async () => {
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
    const onDeleteAccount = show({ id: 'g1', is_anonymous: true }, 'oliver');
    fireEvent.change(screen.getByLabelText('Type DELETE to confirm'), { target: { value: 'Oliver' } });
    fireEvent.click(screen.getByRole('button', { name: /delete my account/i }));
    await waitFor(() => expect(onDeleteAccount).toHaveBeenCalledWith('Oliver'));
  });

  it('never prints an empty email address for a guest', () => {
    render(<SettingsScreen authUser={{ id: 'g1', is_anonymous: true, email: '' } as never} authProfile={{ id: 'u', username: 'user_1a2b3c4d' } as never} />);
    expect(document.body.textContent).not.toMatch(/Signed in as\s*\./);
    expect(document.body.textContent).toContain('No email on this account yet.');
  });

  it('still asks a registered account for its username', () => {
    vi.stubEnv('VITE_ENABLE_GUEST_PLAY', 'true');
    show({ id: 'u1', email: 'a@b.test' }, 'oliver');
    fireEvent.change(screen.getByLabelText(/type your username \(oliver\)/i), { target: { value: 'delete' } });
    expect(screen.getByRole('button', { name: /delete my account/i })).toHaveProperty('disabled', true);
  });
});
