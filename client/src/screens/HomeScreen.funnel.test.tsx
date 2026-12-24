// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FIRST_GAME_CARD_KEY } from '../home/firstGameCardPolicy';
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


const HERO = 'Competitive dominoes. Race Fritz to 60. Free, no account needed to play solo.';
const ENTRY = 'New here? Play the guided match \u2014 free';
const signedIn = () => homeModel({ identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' } });

beforeEach(() => { model = homeModel(); });
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('signed-out Home funnel', () => {
  it('says what the product is, once, signed out only', () => {
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.getAllByText(HERO)).toHaveLength(1);
    cleanup();
    model = signedIn();
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.queryByText(HERO)).toBeNull();
  });

  it('keeps a guided-match entry after a first play and after a dismissal', () => {
    const onStartGuidedGame = vi.fn();
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    mount({ onStartGuidedGame });
    fireEvent.click(screen.getByRole('button', { name: ENTRY }));
    expect(onStartGuidedGame).toHaveBeenCalledTimes(1);
    // still there afterwards
    expect(screen.getByRole('button', { name: ENTRY })).toBeTruthy();
  });

  it('offers "or read How to Play first" beside the permanent entry, and it opens How to Play without starting the match', () => {
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    const onStartGuidedGame = vi.fn();
    const onOpenHowToPlay = vi.fn();
    mount({ onStartGuidedGame, onOpenHowToPlay });
    fireEvent.click(screen.getByRole('button', { name: 'or read How to Play first' }));
    expect(onOpenHowToPlay).toHaveBeenCalledTimes(1);
    expect(onStartGuidedGame).not.toHaveBeenCalled();
    // The entry stays: reading the rules is not a way out of the funnel.
    expect(screen.getByRole('button', { name: ENTRY })).toBeTruthy();
  });

  it('shows no How to Play link when Home has nowhere to send it', () => {
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.queryByRole('button', { name: 'or read How to Play first' })).toBeNull();
  });

  it('does not duplicate the entry while the first-game card is showing', () => {
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.queryByRole('button', { name: ENTRY })).toBeNull();
    expect(screen.getByRole('button', { name: 'Play a guided game' })).toBeTruthy();
  });

  it('signed-in players do not get the entry', () => {
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    model = signedIn();
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.queryByRole('button', { name: ENTRY })).toBeNull();
  });

  it('no signed-out daily button says Play or Start; the puzzle one says Sign in to play', () => {
    window.localStorage.setItem(FIRST_GAME_CARD_KEY, '1');
    mount({ onStartGuidedGame: vi.fn() });
    const puzzle = screen.getByRole('region', { name: /^Puzzle Rush/ });
    expect(within(puzzle).getByRole('button', { name: /sign in to play/i })).toBeTruthy();
    expect(within(puzzle).queryByRole('button', { name: /^(play|start)/i })).toBeNull();
    const fritz = screen.getByRole('region', { name: /^Daily Fritz/ });
    expect(within(fritz).queryByRole('button', { name: /^(play|start)\b(?! as guest)/i })).toBeNull();
  });

  it('shows no zero counts to a signed-out visitor', () => {
    mount({ onStartGuidedGame: vi.fn() });
    expect(screen.queryByText(/\b0 (online|players)\b/i)).toBeNull();
  });
});
