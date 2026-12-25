// @vitest-environment jsdom
/** Every Daily Fritz card state Home can render, from a faked model (as in HomeScreen.truthful.test.tsx). */
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';
import { getLocalDateKey } from '../dailyPuzzle/date';

let model: unknown;
let guestPlay = false;
vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
vi.mock('../config/guestPlayFeature', () => ({ isGuestPlayEnabled: () => guestPlay }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'tester' }, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));

import RacehorseHomeScreen from './HomeScreen';

const TODAY = getLocalDateKey();
const src = <T,>(data: T | null, status = 'ready', stale = false) => ({ data, status, stale, error: status === 'error' ? 'boom' : null, fetchedAt: 0, errorStatus: null as number | null });
const fritzData = (over: Record<string, unknown> = {}) => ({
  state: 'unstarted', outcome: null, rank: null, currentGame: null, streak: 6, runDate: TODAY, nextAction: 'play_hand', verificationStatus: null, ...over,
});
const done = (over: Record<string, unknown> = {}) => fritzData({ state: 'completed', nextAction: 'view_results', outcome: 'win', ...over });

const refreshDailyFritz = vi.fn(() => Promise.resolve(true));
const setAppMode = vi.fn();

function mount(fritz: ReturnType<typeof src>, identity: Record<string, unknown> = { kind: 'authenticated', userId: 'u1', displayName: 'tester' }) {
  model = {
    identity,
    daily: {
      summary: src({ dateKey: TODAY, week: [], weeklyCompletedCount: 0, currentStreakCount: 3, todayComplete: false }),
      fritz,
      puzzle: src({ state: 'unstarted', score: null, runDate: TODAY, nextAvailableSlotIndex: null }),
    },
    journey: src({ hasAnyProgress: true }),
    stats: src({ rankedGamesPlayed: 5 }),
    sourceStatus: { dailySummary: 'ready', dailyFritz: fritz.status, dailyPuzzle: 'ready' },
    refreshDailyFritz,
  };
  render(<RacehorseHomeScreen setAppMode={setAppMode as never} tournament={{} as AppRoutesTournamentProps['tournament']} />);
  return within(screen.getByRole('region', { name: /^Daily Fritz/ }));
}

beforeEach(() => { guestPlay = false; vi.clearAllMocks(); });
afterEach(cleanup);

describe('Home Daily Fritz card states', () => {
  it('not started: "Not played yet today" + Play', () => {
    const card = mount(src(fritzData()));
    expect(card.getByText('Not played yet today')).toBeTruthy();
    expect(card.getByRole('button', { name: /Play/ })).toBeTruthy();
  });

  it('in progress: Continue', () => {
    const card = mount(src(fritzData({ state: 'started', currentGame: 2 })));
    expect(card.getByText('In Progress')).toBeTruthy();
    expect(card.getByRole('button', { name: /Continue/ })).toBeTruthy();
  });

  it('completed and verified: Finished, Placement, Streak, Win, View Results', () => {
    const card = mount(src(done({ verificationStatus: 'verified', rank: 3 })));
    expect(card.getByText('Finished')).toBeTruthy();
    expect(card.getByText('Placement')).toBeTruthy();
    expect(card.getByText('Fritz streak')).toBeTruthy();
    expect(card.getByText('Win')).toBeTruthy();
    expect(card.getByRole('button', { name: /View Results/ })).toBeTruthy();
  });

  it.each(['pending_verification', 'legacy_unverified', null])('completed, not on leaderboard (%s): Not on leaderboard, no Placement, Fritz streak STILL shown (earns credit)', (status) => {
    const card = mount(src(done({ verificationStatus: status, rank: null })));
    expect(card.getByText('Finished')).toBeTruthy();
    expect(card.getByText('Not on leaderboard')).toBeTruthy();
    expect(card.queryByText('Saved locally — not ranked')).toBeNull();
    expect(card.queryByText('Placement')).toBeNull();
    expect(card.getByText('Fritz streak')).toBeTruthy();
    expect(card.getByText('Win')).toBeTruthy();
    expect(card.getByRole('button', { name: /View Results/ })).toBeTruthy();
  });

  it.each(['rejected'])('completed but rejected (%s): says so, no Placement, no Fritz streak, outcome still shown', (status) => {
    const card = mount(src(done({ verificationStatus: status, rank: null })));
    expect(card.getByText('Finished')).toBeTruthy();
    expect(card.getByText('Saved locally — not ranked')).toBeTruthy();
    expect(card.queryByText('Placement')).toBeNull();
    expect(card.queryByText('Fritz streak')).toBeNull();
    expect(card.queryByText(/\bstreak\b/i)).toBeNull();
    expect(card.getByText('Win')).toBeTruthy();
    expect(card.getByRole('button', { name: /View Results/ })).toBeTruthy();
  });

  it('abandoned / locked: "Locked today", and the CTA still opens the hub', () => {
    const card = mount(src(fritzData({ nextAction: 'locked' })));
    expect(card.getByText('Locked today')).toBeTruthy();
    expect(card.queryByText('Not played yet today')).toBeNull();
    fireEvent.click(card.getByRole('button', { name: /View Daily Fritz/ }));
    expect(setAppMode).toHaveBeenCalledWith('dailyFritz');
  });

  it.each([['401 sign-in expired'], ['409 invalidated'], ['500 server error']])('unavailable (%s): primary CTA opens the hub; Retry only refreshes; never "Play"', () => {
    const card = mount(src(null, 'error'));
    expect(card.getByText('Status unavailable')).toBeTruthy();
    expect(card.queryByRole('button', { name: /^Play/ })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: /Retry/ }));
    expect(refreshDailyFritz).toHaveBeenCalledTimes(1);
    expect(setAppMode).not.toHaveBeenCalled();
    fireEvent.click(card.getByRole('button', { name: /Open Daily Fritz/ }));
    expect(setAppMode).toHaveBeenCalledWith('dailyFritz');
    expect(refreshDailyFritz).toHaveBeenCalledTimes(1);
  });

  it('unavailable because of an HTTP 429: says to wait a moment (not "Status unavailable"), Retry still offered', () => {
    const rateLimited = { ...src(null, 'error'), error: 'Too many requests. Please slow down.', errorStatus: 429 };
    const card = mount(rateLimited);
    expect(card.getByText('Busy. Wait a moment')).toBeTruthy();
    expect(card.queryByText('Status unavailable')).toBeNull();
    expect(card.getByRole('button', { name: /Retry/ })).toBeTruthy();
  });

  // Decided on the HTTP status, never on the error text: the same words under another status are not "busy".
  it.each([[500], [503]])('unavailable with HTTP %i and rate-limit wording: still "Status unavailable"', (errorStatus) => {
    const card = mount({ ...src(null, 'error'), error: 'Too many requests. Please slow down.', errorStatus });
    expect(card.getByText('Status unavailable')).toBeTruthy();
    expect(card.queryByText('Busy. Wait a moment')).toBeNull();
  });

  it('Retry is a separate 44px control', () => {
    const card = mount(src(null, 'error'));
    const retry = card.getByRole('button', { name: /Retry/ });
    expect(retry.style.minHeight).toBe('44px');
    expect(retry).not.toBe(card.getByRole('button', { name: /Open Daily Fritz/ }));
  });

  it('a failed refresh after a successful same-day load keeps the completed card', () => {
    const card = mount(src(done({ verificationStatus: 'verified', rank: 2 }), 'error', true));
    expect(card.getByText('Finished')).toBeTruthy();
    expect(card.queryByText('Status unavailable')).toBeNull();
    expect(card.getByRole('button', { name: /View Results/ })).toBeTruthy();
  });

  it('yesterday\'s finished result is never shown today', () => {
    const card = mount(src(done({ verificationStatus: 'verified', rank: 2, runDate: '2000-01-01' }), 'ready', true));
    expect(card.queryByText('Finished')).toBeNull();
    expect(card.queryByRole('button', { name: /View Results/ })).toBeNull();
    expect(card.getByText('Checking today…')).toBeTruthy();
  });

  it('signed out: Play (no sign-in ask on the card), with no "Not played yet today"', () => {
    const card = mount(src(null, 'unavailable'), { kind: 'guest', userId: null, displayName: null });
    expect(card.getByRole('button', { name: /^Play/ })).toBeTruthy();
    expect(card.queryByRole('button', { name: /Sign in/i })).toBeNull();
    expect(card.queryByText('Not played yet today')).toBeNull();
  });

  it('signed out with guest play on: Play as guest', () => {
    guestPlay = true;
    const card = mount(src(null, 'unavailable'), { kind: 'guest', userId: null, displayName: null });
    expect(card.getByRole('button', { name: /Play as guest/ })).toBeTruthy();
  });
});
