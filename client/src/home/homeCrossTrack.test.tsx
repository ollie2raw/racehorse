// @vitest-environment jsdom
/**
 * Cross-track: a player whose Daily Fritz run today was REJECTED but who finished Puzzle Rush today and had verified
 * Fritz yesterday and the day before, with an older rejected Fritz day. FIXTURE_WEEK / SERVER_RULE_STREAK mirror the
 * "fixture shared with client" test in server/src/crossTrackStreakRush.test.ts (the server rule produces exactly this).
 * Final owner decisions asserted: week[].complete = counted toward the streak; the unranked Fritz card says
 * Finished + outcome + 'Saved locally — not ranked' with no Placement / Fritz streak (rejected earns no streak credit); the combined streak is 'Daily streak';
 * played-but-not-counted days are a hollow dot named 'Played, not counted toward your streak'.
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';
import { getLocalDateKey } from '../dailyPuzzle/date';

let model: unknown;
vi.mock('./useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
vi.mock('../config/guestPlayFeature', () => ({ isGuestPlayEnabled: () => false }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'tester' }, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));

import RacehorseHomeScreen from '../screens/HomeScreen';

const TODAY = getLocalDateKey();
const src = <T,>(data: T) => ({ data, status: 'ready', stale: false, error: null, fetchedAt: 0 });
const SERVER_RULE_STREAK = 3;
const labels = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'];
// [fritzCompleted, puzzleCompleted, complete] for MON..THU(today); FRI..SUN are future.
const played: Array<[boolean, boolean, boolean]> = [[true, false, false], [true, false, true], [true, false, true], [true, true, true]];
const FIXTURE_WEEK = labels.map((label, i) => {
  const p = played[i];
  return {
    dateKey: i === 3 ? TODAY : `fixture-${i}`, label, fritzCompleted: p?.[0] ?? false, puzzleCompleted: p?.[1] ?? false,
    complete: p?.[2] ?? false, isToday: i === 3, isFuture: i > 3,
  };
});

afterEach(cleanup);

function mount() {
  model = {
    identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' },
    daily: {
      summary: src({ dateKey: TODAY, week: FIXTURE_WEEK, weeklyCompletedCount: 3, currentStreakCount: SERVER_RULE_STREAK, todayComplete: true }),
      fritz: src({
        state: 'completed', outcome: 'win', rank: null, currentGame: null, streak: 2, runDate: TODAY,
        nextAction: 'view_results', verificationStatus: 'rejected',
      }),
      puzzle: src({ state: 'completed', score: 7, runDate: TODAY, nextAvailableSlotIndex: null }),
    },
    journey: src({ hasAnyProgress: true }),
    stats: src({ rankedGamesPlayed: 5 }),
    sourceStatus: { dailySummary: 'ready', dailyFritz: 'ready', dailyPuzzle: 'ready' },
    refreshDailyFritz: vi.fn(() => Promise.resolve(true)),
  };
  render(<RacehorseHomeScreen setAppMode={vi.fn() as never} tournament={{} as AppRoutesTournamentProps['tournament']} />);
}

describe('Home with a rejected Daily Fritz run today (cross-track)', () => {
  it('Fritz card: Finished + outcome + Saved locally, no Placement or Fritz streak', () => {
    mount();
    const card = within(screen.getByRole('region', { name: /^Daily Fritz/ }));
    expect(card.getByText('Finished')).toBeTruthy();
    expect(card.getByText('Win')).toBeTruthy();
    expect(card.getByText('Saved locally — not ranked')).toBeTruthy();
    expect(card.queryByText('Placement')).toBeNull();
    expect(card.queryByText('Fritz streak')).toBeNull();
    expect(card.queryByText(/\bstreak\b/i)).toBeNull();
  });

  it("Puzzle Rush card and the strip show the server rule's combined 'Daily streak'", () => {
    mount();
    const puzzleSummary = within(screen.getByLabelText('Puzzle Rush result summary'));
    const num = puzzleSummary.getByText('Daily streak', { selector: 'span' }).querySelector('strong');
    expect(num?.textContent).toBe(String(SERVER_RULE_STREAK));
    expect(document.querySelector('.streak-count')?.textContent).toBe(String(SERVER_RULE_STREAK));
  });

  it('the strip draws a hollow, named dot for the played-but-not-counted day only', () => {
    mount();
    const hollow = screen.getAllByRole('img', { name: /Played, not counted toward your streak/ });
    expect(hollow).toHaveLength(1);
    expect(hollow[0].getAttribute('aria-label')).toBe('MON: Played, not counted toward your streak');
    expect(hollow[0].className).toContain('day-dot-played');
    // Today (Fritz rejected but Rush counted) is a normal lit dot, not hollow.
    expect(document.querySelectorAll('.day-dot-done')).toHaveLength(3);
  });
});
