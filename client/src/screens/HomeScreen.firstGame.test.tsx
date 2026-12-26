// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_GAME_CARD_KEY } from '../home/firstGameCardPolicy';
import { getFirstRegularGameState } from '../home/firstRegularGamePolicy';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let model: unknown;

vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
// HomeStreakStrip reads who is signed in; this suite is about the first-game card, so the player is simply signed in.
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'tester' }, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));

import RacehorseHomeScreen from './HomeScreen';

const src = <T,>(data: T | null) => ({ data, status: 'ready', stale: false, error: null, fetchedAt: 0 });

function homeModel(over: Record<string, unknown> = {}) {
  return {
    identity: { kind: 'guest', userId: null, displayName: null },
    daily: {
      summary: src({ dateKey: null, week: [], weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false }),
      fritz: src({ state: 'unstarted' }),
      puzzle: src({ state: 'unstarted' }),
    },
    journey: src({ hasAnyProgress: false }),
    stats: src({ rankedGamesPlayed: 0 }),
    sourceStatus: { dailySummary: 'ready', dailyFritz: 'ready', dailyPuzzle: 'ready' },
    ...over,
  };
}

function mount(props: { onStartGuidedGame?: () => void; onStartRegularGame?: () => void; onOpenHowToPlay?: () => void; setAppMode?: (m: never) => void } = {}) {
  const setAppMode = props.setAppMode ?? vi.fn();
  render(
    <RacehorseHomeScreen
      setAppMode={setAppMode as never}
      tournament={{} as AppRoutesTournamentProps['tournament']}
      onStartGuidedGame={props.onStartGuidedGame}
      onStartRegularGame={props.onStartRegularGame}
      onOpenHowToPlay={props.onOpenHowToPlay}
    />,
  );
  return { setAppMode };
}

const card = () => screen.queryByRole('region', { name: 'New to Racehorse' });

beforeEach(() => {
  model = homeModel();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Home first-game card', () => {
  it('offers a guided first game to a brand-new player', () => {
    mount({ onStartGuidedGame: vi.fn() });
    expect(card()).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Play a guided game' })).toBeTruthy();
  });

  it('offers "or read How to Play first" inside the guided card; it opens How to Play and leaves the card in place', () => {
    const onStartGuidedGame = vi.fn();
    const onOpenHowToPlay = vi.fn();
    mount({ onStartGuidedGame, onOpenHowToPlay });
    // Two copies exist (the actions row, and inline in the sentence for short landscapes; CSS shows one). Either opens How to Play.
    const links = within(card()!).getAllByRole('button', { name: 'or read How to Play first' });
    expect(links).toHaveLength(2);
    fireEvent.click(links[1]);
    expect(onOpenHowToPlay).toHaveBeenCalledTimes(1);
    expect(onStartGuidedGame).not.toHaveBeenCalled();
    expect(card()).not.toBeNull();
    expect(window.localStorage.getItem(FIRST_GAME_CARD_KEY)).toBeNull();
  });

  it('starts the guided game and is gone for good afterwards', () => {
    const onStartGuidedGame = vi.fn();
    mount({ onStartGuidedGame });
    fireEvent.click(screen.getByRole('button', { name: 'Play a guided game' }));
    expect(onStartGuidedGame).toHaveBeenCalledTimes(1);
    expect(card()).toBeNull();
    expect(window.localStorage.getItem(FIRST_GAME_CARD_KEY)).toBe('1');

    cleanup();
    mount({ onStartGuidedGame });
    expect(card()).toBeNull();
  });

  it('"Not now" dismisses it permanently without starting anything', () => {
    const onStartGuidedGame = vi.fn();
    mount({ onStartGuidedGame });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(onStartGuidedGame).not.toHaveBeenCalled();
    expect(card()).toBeNull();

    cleanup();
    mount({ onStartGuidedGame });
    expect(card()).toBeNull();
  });

  it('is retired when the player picks their own way in from a daily card, and still navigates', () => {
    const { setAppMode } = mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(within(screen.getByRole('region', { name: 'Daily Fritz' })).getByRole('button'));
    expect(setAppMode).toHaveBeenCalledWith('dailyFritz');
    expect(card()).toBeNull();
    expect(window.localStorage.getItem(FIRST_GAME_CARD_KEY)).toBe('1');
  });

  it('does not retire when the player only opens Learn', () => {
    const { setAppMode } = mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: /Learn/ }));
    expect(setAppMode).toHaveBeenCalledWith('learn');
    expect(card()).not.toBeNull();
  });

  it.each([
    ['has played Daily Fritz', { daily: { ...homeModel().daily, fritz: src({ state: 'completed' }) } }],
    ['has Journey progress', { journey: src({ hasAnyProgress: true }) }],
    ['has ranked games', { stats: src({ rankedGamesPlayed: 12 }) }],
  ])('never shows for an experienced player who %s', (_label, over) => {
    model = homeModel(over);
    mount({ onStartGuidedGame: vi.fn() });
    expect(card()).toBeNull();
  });

  it('does not flash in while Home data is still loading', () => {
    model = homeModel({ sourceStatus: { dailySummary: 'loading', dailyFritz: 'ready', dailyPuzzle: 'ready' } });
    mount({ onStartGuidedGame: vi.fn() });
    expect(card()).toBeNull();
  });

  it('is not offered where no guided start is wired', () => {
    mount();
    expect(card()).toBeNull();
  });
});

describe('Home first regular game card (after Guided Match)', () => {
  const regularCard = () => screen.queryByRole('region', { name: 'Ready for a real game' });

  it('offered: shows the follow-up instead of the guided invite, even with the guided flag set', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(regularCard()).not.toBeNull();
    expect(screen.getByText('Ready for a real game?')).toBeTruthy();
    expect(screen.getByText('Same Fritz you just beat. One tap, no setup.')).toBeTruthy();
    expect(card()).toBeNull();
  });

  it('Play Fritz starts the regular game', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    const onStartRegularGame = vi.fn();
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame });
    fireEvent.click(screen.getByRole('button', { name: 'Play Fritz' }));
    expect(onStartRegularGame).toHaveBeenCalledTimes(1);
  });

  it('Not now hides it for this visit only and does not mark done', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(regularCard()).toBeNull();
    expect(window.localStorage.getItem('rh_first_regular_game_v1')).toBe('offered');
    cleanup();
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(regularCard()).not.toBeNull();
  });

  it('done: no first-game card of either kind', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'done');
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(regularCard()).toBeNull();
    expect(card()).toBeNull();
  });

  it('none: the guided invite behaves as before and the follow-up is absent', () => {
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(card()).not.toBeNull();
    expect(regularCard()).toBeNull();
  });

  it('an established player never sees the offered card', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    model = homeModel({ stats: src({ rankedGamesPlayed: 12 }) });
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(regularCard()).toBeNull();
  });
});

describe('Home first-game card arms the first-regular-game state', () => {
  it('Start on the guided card (an accepted new player) arms new', () => {
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Play a guided game' }));
    expect(getFirstRegularGameState()).toBe('new');
  });

  it('Not now, Learn and other mode entries arm nothing', () => {
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: /Learn/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(getFirstRegularGameState()).toBe('none');
    cleanup();
    window.localStorage.clear();
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(within(screen.getByRole('region', { name: 'Daily Fritz' })).getByRole('button'));
    expect(getFirstRegularGameState()).toBe('none');
  });

  it('an established player never sees the card, so is never armed', () => {
    model = homeModel({ stats: src({ rankedGamesPlayed: 12 }) });
    mount({ onStartGuidedGame: vi.fn() });
    expect(card()).toBeNull();
    expect(getFirstRegularGameState()).toBe('none');
  });
});

