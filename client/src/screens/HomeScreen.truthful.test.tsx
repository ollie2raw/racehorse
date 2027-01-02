// @vitest-environment jsdom
/**
 * Home must not state what it does not know. The model is faked here (as in HomeScreen.firstGame.test.tsx);
 * HomeScreen.truthfulIntegration.test.tsx covers the real hook feeding the real screen.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let model: unknown;

vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
let authUser: { id: string } | null = { id: 'u1' };
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: authUser, profile: authUser ? { username: 'tester' } : null, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));

import RacehorseHomeScreen from './HomeScreen';

const src = <T,>(data: T | null, status = 'ready') => ({ data, status, stale: false, error: status === 'error' ? 'boom' : null, fetchedAt: 0 });

const week = [
  { dateKey: '2026-07-09', label: 'WED', fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: false, isFuture: false },
  { dateKey: '2026-07-10', label: 'THU', fritzCompleted: false, puzzleCompleted: true, complete: false, isToday: true, isFuture: false },
];

function homeModel(puzzle: ReturnType<typeof src>, over: Record<string, unknown> = {}) {
  return {
    identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' },
    daily: {
      summary: src({ dateKey: '2026-07-10', week, weeklyCompletedCount: 1, currentStreakCount: 3, todayComplete: false }),
      fritz: src({ state: 'unstarted' }),
      puzzle,
    },
    journey: src({ hasAnyProgress: true }),
    stats: src({ rankedGamesPlayed: 5 }),
    sourceStatus: { dailySummary: 'ready', dailyFritz: 'ready', dailyPuzzle: puzzle.status },
    ...over,
  };
}

function mount() {
  render(<RacehorseHomeScreen setAppMode={vi.fn() as never} tournament={{} as AppRoutesTournamentProps['tournament']} />);
}

const puzzleCard = () => screen.getByRole('region', { name: /^Puzzle Rush/ });

beforeEach(() => { model = undefined; authUser = { id: 'u1' }; });
afterEach(cleanup);

describe('Home Puzzle Rush card', () => {
  it('shows the finished state, with "View Results", when today\'s Rush run is done', () => {
    model = homeModel(src({ state: 'completed', score: null, runDate: '2026-07-10', nextAvailableSlotIndex: null }));
    mount();
    const card = within(screen.getByRole('region', { name: 'Puzzle Rush completed results' }));
    expect(card.getByRole('button', { name: /View Results/ })).toBeTruthy();
    expect(card.queryByText('Not played yet today')).toBeNull();
    expect(card.queryByText('Status unavailable')).toBeNull();
  });

  it('offers Play and says "Not played yet today" only when the status is known and nothing is done', () => {
    model = homeModel(src({ state: 'unstarted', score: null, runDate: '2026-07-10', nextAvailableSlotIndex: null }));
    mount();
    const card = within(puzzleCard());
    expect(card.getByText('Not played yet today')).toBeTruthy();
    expect(card.getByRole('button', { name: /Play/ })).toBeTruthy();
  });

  it('says "Status unavailable" (not "Not played yet today") when the status failed to load', () => {
    model = homeModel(src(null, 'error'));
    mount();
    const card = within(puzzleCard());
    expect(card.getByText('Status unavailable')).toBeTruthy();
    expect(card.queryByText('Not played yet today')).toBeNull();
    // Never strand the player: the card still opens Puzzle Rush.
    expect(card.getByRole('button', { name: /Play|Continue/ })).toBeTruthy();
  });

  it('for a signed-out visitor (puzzle source unavailable) never claims a finished run and still offers Play', () => {
    authUser = null;
    model = homeModel(src(null, 'unavailable'), { identity: { kind: 'guest', userId: null, displayName: null } });
    mount();
    expect(screen.queryByRole('region', { name: 'Puzzle Rush completed results' })).toBeNull();
    expect(within(puzzleCard()).getByRole('button', { name: /^Play|Continue/ })).toBeTruthy();
  });

  it('for a signed-out visitor shows no personal status line at all (parity with Daily Fritz)', () => {
    authUser = null;
    model = homeModel(src({ state: 'unstarted', score: null, runDate: '2026-07-10', nextAvailableSlotIndex: null }), { identity: { kind: 'guest', userId: null, displayName: null } });
    mount();
    const card = within(puzzleCard());
    expect(card.queryByText('Not played yet today')).toBeNull();
    expect(card.queryByText('Status unavailable')).toBeNull();
    expect(card.getByRole('button', { name: /^Play/ })).toBeTruthy();
    expect(card.queryByRole('button', { name: /Sign in/i })).toBeNull();
  });
});

describe("Home finished Puzzle Rush result line", () => {
  const done = (score: number | null) => src({ state: 'completed', score, runDate: '2026-07-10', nextAvailableSlotIndex: null });
  const line = () => screen.getByRole('region', { name: 'Puzzle Rush completed results' }).querySelector('.home-daily-result-line')?.textContent;

  it('shows the score beside Solved', () => {
    model = homeModel(done(1840));
    mount();
    expect(line()).toBe('Solved · 1840');
  });

  it('says plain Solved when the score is missing', () => {
    model = homeModel(done(null));
    mount();
    expect(line()).toBe('Solved');
  });
});
