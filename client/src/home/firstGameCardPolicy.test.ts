// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FIRST_GAME_CARD_KEY,
  hasFinishedWithFirstGameCard,
  isNewPlayer,
  markFirstGameCardDone,
  shouldShowFirstGameCard,
} from './firstGameCardPolicy';

type Signals = Parameters<typeof isNewPlayer>[0];

function src<T>(data: T | null) {
  return { data, status: 'ready', stale: false, error: null, fetchedAt: 0 };
}

/** A visitor with nothing recorded anywhere. Override one signal at a time. */
function brandNew(over: Record<string, unknown> = {}): Signals {
  return {
    daily: {
      summary: src({ dateKey: null, week: [], weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false }),
      fritz: src({ state: 'unstarted' }),
      puzzle: src({ state: 'unstarted' }),
    },
    journey: src({ hasAnyProgress: false }),
    stats: src({ rankedGamesPlayed: 0 }),
    sourceStatus: {
      dailySummary: 'ready',
      dailyFritz: 'ready',
      dailyPuzzle: 'ready',
    },
    ...over,
  } as unknown as Signals;
}

afterEach(() => {
  window.localStorage.clear();
});

describe('isNewPlayer', () => {
  it('is true when nothing has been played anywhere', () => {
    expect(isNewPlayer(brandNew())).toBe(true);
  });

  it('is true for a guest whose sources returned no data at all', () => {
    expect(
      isNewPlayer(
        brandNew({
          daily: { summary: src(null), fritz: src(null), puzzle: src(null) },
          journey: src(null),
          stats: src(null),
        }),
      ),
    ).toBe(true);
  });

  it.each([
    ['started Daily Fritz', { daily: { ...brandNew().daily, fritz: src({ state: 'started' }) } }],
    ['finished Daily Fritz', { daily: { ...brandNew().daily, fritz: src({ state: 'completed' }) } }],
    ['started the Daily Puzzle', { daily: { ...brandNew().daily, puzzle: src({ state: 'started' }) } }],
    [
      'has a streak',
      { daily: { ...brandNew().daily, summary: src({ weeklyCompletedCount: 0, currentStreakCount: 3 }) } },
    ],
    [
      'completed a daily this week',
      { daily: { ...brandNew().daily, summary: src({ weeklyCompletedCount: 2, currentStreakCount: 0 }) } },
    ],
    [
      'only has a rejected (played, not counted) Fritz day today and the Fritz fetch failed',
      {
        daily: {
          summary: src({ week: [{ dateKey: '2026-12-13', isToday: true, fritzCompleted: true, puzzleCompleted: false }], weeklyCompletedCount: 0, currentStreakCount: 0 }),
          fritz: src(null),
          puzzle: src({ state: 'unstarted' }),
        },
      },
    ],
    [
      'only played a not-counted Fritz day earlier this week',
      { daily: { ...brandNew().daily, summary: src({ week: [{ dateKey: '2026-12-10', isToday: false, fritzCompleted: true, puzzleCompleted: false }, { dateKey: '2026-12-13', isToday: true, fritzCompleted: false, puzzleCompleted: false }], weeklyCompletedCount: 0, currentStreakCount: 0 }) } },
    ],
    [
      'only played a Rush day this week',
      { daily: { ...brandNew().daily, summary: src({ week: [{ dateKey: '2026-12-11', isToday: false, fritzCompleted: false, puzzleCompleted: true }], weeklyCompletedCount: 0, currentStreakCount: 0 }) } },
    ],
    ['has Journey progress', { journey: src({ hasAnyProgress: true }) }],
    ['has ranked games', { stats: src({ rankedGamesPlayed: 4 }) }],
  ])('is false for a player who %s', (_label, over) => {
    expect(isNewPlayer(brandNew(over))).toBe(false);
  });

  it('is true when the week lists days but none were played', () => {
    const week = [{ dateKey: '2026-12-13', isToday: true, fritzCompleted: false, puzzleCompleted: false }];
    expect(isNewPlayer(brandNew({ daily: { ...brandNew().daily, summary: src({ week, weeklyCompletedCount: 0, currentStreakCount: 0 }) } }))).toBe(true);
  });

  it('waits while any Home source is still loading, so a returning player never sees a flash', () => {
    expect(
      isNewPlayer(brandNew({ sourceStatus: { dailySummary: 'ready', dailyFritz: 'loading', dailyPuzzle: 'ready' } })),
    ).toBe(false);
  });
});

describe('shouldShowFirstGameCard', () => {
  it('shows for a new player who has not finished with it', () => {
    expect(shouldShowFirstGameCard(brandNew(), false)).toBe(true);
  });

  it('stays hidden once finished with, even for someone who still looks new', () => {
    expect(shouldShowFirstGameCard(brandNew(), true)).toBe(false);
  });
});

describe('first-game card storage', () => {
  it('starts unfinished, and remembers once marked done', () => {
    expect(hasFinishedWithFirstGameCard()).toBe(false);
    markFirstGameCardDone();
    expect(window.localStorage.getItem(FIRST_GAME_CARD_KEY)).toBe('1');
    expect(hasFinishedWithFirstGameCard()).toBe(true);
  });

  describe('when storage is blocked (the accessor itself throws)', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    beforeEach(() => {
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new Error('SecurityError');
        },
      });
    });
    afterEach(() => Object.defineProperty(window, 'localStorage', real));

    it('treats it as done, so nobody is nagged with a card that cannot stay dismissed', () => {
      expect(hasFinishedWithFirstGameCard()).toBe(true);
    });

    it('does not throw when marking done', () => {
      expect(() => markFirstGameCardDone()).not.toThrow();
    });
  });
});

import { pickFirstGameCard, shouldShowRegularGameCard } from './firstGameCardPolicy';

describe('regular-game follow-up card', () => {
  const base = { regularState: 'offered' as const, guidedCardFinished: true, regularDismissed: false };

  it('shows only when offered, not dismissed, and the player is not established', () => {
    expect(shouldShowRegularGameCard(brandNew(), 'offered', false)).toBe(true);
    expect(shouldShowRegularGameCard(brandNew(), 'offered', true)).toBe(false);
    expect(shouldShowRegularGameCard(brandNew(), 'none', false)).toBe(false);
    expect(shouldShowRegularGameCard(brandNew(), 'done', false)).toBe(false);
  });

  it('never nags an established player', () => {
    expect(shouldShowRegularGameCard(brandNew({ stats: src({ rankedGamesPlayed: 3 }) }), 'offered', false)).toBe(false);
    expect(shouldShowRegularGameCard(brandNew({ journey: src({ hasAnyProgress: true }) }), 'offered', false)).toBe(false);
  });

  it('picks the card: offered replaces the guided invite even when its own flag is set; done shows neither', () => {
    expect(pickFirstGameCard(brandNew(), base)).toBe('regular');
    expect(pickFirstGameCard(brandNew(), { ...base, regularState: 'none', guidedCardFinished: false })).toBe('guided');
    expect(pickFirstGameCard(brandNew(), { ...base, regularState: 'none', guidedCardFinished: true })).toBeNull();
    expect(pickFirstGameCard(brandNew(), { ...base, regularState: 'done', guidedCardFinished: false })).toBeNull();
  });
});
