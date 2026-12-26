// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_GAME_CARD_KEY } from '../home/firstGameCardPolicy';
import { getFirstRegularGameState } from '../home/firstRegularGamePolicy';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let model: unknown;
let modalVisible = false;

vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'tester' }, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));
vi.mock('../components/welcomeModalPolicy.ts', () => ({ get WELCOME_MODAL_VISIBLE() { return modalVisible; } }));

import RacehorseHomeScreen from './HomeScreen';

const src = <T,>(data: T | null) => ({ data, status: 'ready', stale: false, error: null, fetchedAt: 0 });

function homeModel(over: Record<string, unknown> = {}) {
  return {
    identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' },
    daily: {
      summary: src({ dateKey: null, week: [], weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false }),
      fritz: src({ state: 'unstarted', nextAction: 'play', newcomerRamp: true }),
      puzzle: src({ state: 'unstarted' }),
    },
    journey: src({ hasAnyProgress: false }),
    stats: src({ rankedGamesPlayed: 0 }),
    sourceStatus: { dailySummary: 'ready', dailyFritz: 'ready', dailyPuzzle: 'ready' },
    ...over,
  };
}

function mount(props: { guided?: () => void; regular?: () => void; howTo?: () => void; setAppMode?: (m: never) => void } = {}) {
  const setAppMode = props.setAppMode ?? vi.fn();
  render(
    <RacehorseHomeScreen
      setAppMode={setAppMode as never}
      tournament={{} as AppRoutesTournamentProps['tournament']}
      onStartGuidedGame={props.guided}
      onStartRegularGame={props.regular}
      onOpenHowToPlay={props.howTo}
    />,
  );
  return { setAppMode };
}

const welcome = () => screen.queryByRole('region', { name: 'Welcome to Racehorse' });
const oldCard = () => screen.queryByRole('region', { name: 'New to Racehorse' });
const KEY = 'rh_welcome_step_done_v1:u1';

beforeEach(() => {
  model = homeModel();
  modalVisible = false;
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Home new-account welcome card', () => {
  it('a new signed-in account sees ONE card, the guided step, and not the old first-game card', () => {
    mount({ guided: vi.fn(), regular: vi.fn() });
    expect(welcome()).not.toBeNull();
    expect(oldCard()).toBeNull();
    expect(screen.getByRole('button', { name: 'Play your guided first match' })).toBeTruthy();
  });

  it('the guided welcome step carries "or read How to Play first"; it opens How to Play and keeps the step on offer', () => {
    const guided = vi.fn();
    const howTo = vi.fn();
    mount({ guided, regular: vi.fn(), howTo });
    const links = within(welcome()!).getAllByRole('button', { name: 'or read How to Play first' });
    expect(links).toHaveLength(2); // actions row + inline in the sentence (CSS shows one)
    fireEvent.click(links[1]);
    expect(howTo).toHaveBeenCalledTimes(1);
    expect(guided).not.toHaveBeenCalled();
    expect(welcome()).not.toBeNull();
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('tapping the step starts it, persists per user, arms the first regular game, and never returns', () => {
    const guided = vi.fn();
    mount({ guided, regular: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Play your guided first match' }));
    expect(guided).toHaveBeenCalledTimes(1);
    expect(window.localStorage.getItem(KEY)).toBe('1');
    expect(getFirstRegularGameState()).toBe('new');
    expect(welcome()).toBeNull();
    cleanup();
    window.localStorage.removeItem(FIRST_GAME_CARD_KEY);
    window.localStorage.removeItem('rh_first_regular_game_v1');
    mount({ guided, regular: vi.fn() });
    expect(welcome()).toBeNull();
    expect(oldCard()).toBeNull();
  });

  it('Not now persists and nothing starts', () => {
    const guided = vi.fn();
    mount({ guided, regular: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(guided).not.toHaveBeenCalled();
    expect(window.localStorage.getItem(KEY)).toBe('1');
    cleanup();
    mount({ guided, regular: vi.fn() });
    expect(welcome()).toBeNull();
  });

  it('does not promise a warm-up when the server did not put the account on the newcomer ramp (flag off, migration missing): offers Play Fritz', () => {
    model = homeModel({ daily: { ...homeModel().daily, fritz: src({ state: 'unstarted', nextAction: 'play', newcomerRamp: false }) } });
    mount({ regular: vi.fn() });
    expect(screen.queryByRole('button', { name: "Play today's warm-up set" })).toBeNull();
    expect(screen.getByRole('button', { name: 'Play Fritz' })).toBeTruthy();
  });

  it('with no guided entry, offers today\'s warm-up set and navigates to Daily Fritz', () => {
    const { setAppMode } = mount({ regular: vi.fn() });
    fireEvent.click(screen.getByRole('button', { name: "Play today's warm-up set" }));
    expect(setAppMode).toHaveBeenCalledWith('dailyFritz');
    expect(window.localStorage.getItem(KEY)).toBe('1');
  });

  it('with guided done and Daily Fritz unavailable, offers Play Fritz', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'none');
    model = homeModel({ daily: { ...homeModel().daily, fritz: src(null), }, sourceStatus: { dailySummary: 'ready', dailyFritz: 'error', dailyPuzzle: 'ready' } });
    const regular = vi.fn();
    mount({ regular });
    fireEvent.click(screen.getByRole('button', { name: 'Play Fritz' }));
    expect(regular).toHaveBeenCalledTimes(1);
  });

  it('a second account on the same device still gets its own card', () => {
    window.localStorage.setItem('rh_welcome_step_done_v1:someone-else', '1');
    mount({ guided: vi.fn() });
    expect(welcome()).not.toBeNull();
  });

  it.each([
    ['has ranked games', { stats: src({ rankedGamesPlayed: 3 }) }],
    ['has finished a Daily Fritz', { daily: { ...homeModel().daily, fritz: src({ state: 'completed' }) } }],
    ['has Journey progress', { journey: src({ hasAnyProgress: true }) }],
    ['is still loading', { sourceStatus: { dailySummary: 'loading', dailyFritz: 'ready', dailyPuzzle: 'ready' } }],
  ])('a player who %s sees nothing', (_l, over) => {
    model = homeModel(over);
    mount({ guided: vi.fn(), regular: vi.fn() });
    expect(welcome()).toBeNull();
    expect(oldCard()).toBeNull();
  });

  it('a guest keeps the existing first-game card and never the welcome card', () => {
    model = homeModel({ identity: { kind: 'guest', userId: null, displayName: null } });
    mount({ guided: vi.fn() });
    expect(welcome()).toBeNull();
    expect(oldCard()).not.toBeNull();
  });

  it('the welcome modal wins: no card while it is pending, card after hasSeenWelcome is set', () => {
    modalVisible = true;
    mount({ guided: vi.fn() });
    expect(welcome()).toBeNull();
    cleanup();
    window.localStorage.setItem('hasSeenWelcome', '1');
    mount({ guided: vi.fn() });
    expect(welcome()).not.toBeNull();
  });

  it('blocked storage shows nothing', () => {
    const real = Object.getOwnPropertyDescriptor(window, 'localStorage');
    Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new Error('blocked'); } });
    try {
      mount({ guided: vi.fn() });
      expect(welcome()).toBeNull();
    } finally {
      if (real) Object.defineProperty(window, 'localStorage', real);
    }
  });

  it('the follow-up regular card is not stacked with the welcome card', () => {
    window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    mount({ guided: vi.fn(), regular: vi.fn() });
    expect(welcome()).toBeNull();
    expect(screen.getByRole('region', { name: 'Ready for a real game' })).toBeTruthy();
  });
});
