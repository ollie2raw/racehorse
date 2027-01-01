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

const card = () => screen.queryByRole('button', { name: 'Play a guided match — free' });

beforeEach(() => {
  model = homeModel();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Permanent guest entry', () => {
  it.each(['none', 'offered', 'done'])('keeps just the guest row with regular state %s', state => {
    window.localStorage.setItem('rh_first_regular_game_v1', state);
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(card()).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Not now' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Play Fritz' })).toBeNull();
  });

  it('keeps the row on return from Guided Match', () => {
    const onStartGuidedGame = vi.fn();
    mount({ onStartGuidedGame });
    fireEvent.click(card()!);
    expect(onStartGuidedGame).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(FIRST_GAME_CARD_KEY)).toBe('1');
    cleanup();
    mount({ onStartGuidedGame });
    expect(card()).toBeTruthy();
  });

  it('waits for a wired start action', () => {
    mount();
    expect(card()).toBeNull();
  });
});

describe('Home first regular game card (after Guided Match)', () => {
  beforeEach(() => {
    model = homeModel({ identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' } });
  });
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

  it('none: signed-in players see neither invitation', () => {
    mount({ onStartGuidedGame: vi.fn(), onStartRegularGame: vi.fn() });
    expect(card()).toBeNull();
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
    fireEvent.click(card()!);
    expect(getFirstRegularGameState()).toBe('new');
  });

  it('Learn and other mode entries arm nothing', () => {
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: /Learn/ }));
    expect(getFirstRegularGameState()).toBe('none');
    cleanup();
    window.localStorage.clear();
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(within(screen.getByRole('region', { name: 'Daily Fritz' })).getByRole('button'));
    expect(getFirstRegularGameState()).toBe('none');
  });

  it.each([
    { stats: src({ rankedGamesPlayed: 12 }) },
    { journey: src({ hasAnyProgress: true }) },
    { daily: { ...homeModel().daily, fritz: src({ state: 'completed' }) } },
    { sourceStatus: { dailySummary: 'loading', dailyFritz: 'ready', dailyPuzzle: 'ready' } },
  ])('starts without arming a follow-up for an unconfirmed newcomer %o', over => {
    model = homeModel(over);
    mount({ onStartGuidedGame: vi.fn() });
    fireEvent.click(card()!);
    expect(getFirstRegularGameState()).toBe('none');
  });
});

