// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let model: unknown;
vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: { id: 'u1' }, profile: { username: 'tester' }, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../legal/LegalFooter', () => ({ LegalFooter: () => null }));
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

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe('Home account transitions', () => {
  it.each([null, '1'])('shows streaks on sign-in regardless of old dismissal (%s)', dismissed => {
    if (dismissed) window.localStorage.setItem('rh_welcome_step_done_v1:u1', dismissed);
    const guest = homeModel({ identity: { kind: 'guest', userId: null, displayName: null } });
    const home = () => <RacehorseHomeScreen tournament={{} as AppRoutesTournamentProps['tournament']}
      onStartGuidedGame={vi.fn()} onStartRegularGame={vi.fn()} onOpenHowToPlay={vi.fn()} />;
    model = guest;
    const view = render(home());
    expect(screen.getByRole('button', { name: /Play a guided match/ })).toBeTruthy();
    model = homeModel();
    view.rerender(home());
    expect(screen.queryByRole('button', { name: /guided|Not now|How to Play/i })).toBeNull();
    expect(screen.getByRole('region', { name: 'Daily streak status' })).toBeTruthy();
    model = guest;
    view.rerender(home());
    expect(screen.getByRole('button', { name: /Play a guided match/ })).toBeTruthy();
  });
});
