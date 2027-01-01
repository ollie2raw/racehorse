// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppRoutesTournamentProps } from '../appRouteTypes';

let model: unknown;

vi.mock('../home/useHomeCommandCenter', () => ({ useHomeCommandCenter: () => model }));
vi.mock('../auth/useAuth', () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }));
vi.mock('../components', () => ({ GlobalNav: () => null }));
// LegalFooter is deliberately NOT mocked here: this suite is about whether Home renders it.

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
const mount = () => render(<RacehorseHomeScreen setAppMode={vi.fn() as never} tournament={{} as AppRoutesTournamentProps['tournament']} />);

beforeEach(() => { window.localStorage.setItem('rh_first_game_card_done_v1', '1'); });
afterEach(() => { cleanup(); window.localStorage.clear(); });

describe('Home legal footer', () => {
  it('signed out: the one-line footer with Privacy, Terms and Support closes Home', () => {
    model = homeModel();
    const { container } = mount();
    const footer = container.querySelector('footer.rh-site-footer');
    expect(footer).not.toBeNull();
    for (const name of ['Privacy', 'Terms', 'Support']) expect(footer!.textContent).toContain(name);
  });

  it('signed in: Home is one screen with no footer strip (legal links live in Settings, the account menu path and the hubs)', () => {
    model = homeModel({ identity: { kind: 'authenticated', userId: 'u1', displayName: 'tester' } });
    const { container } = mount();
    expect(container.querySelector('footer.rh-site-footer')).toBeNull();
    expect(container.querySelector('.rh-legal-links')).toBeNull();
  });

  it('auth still bootstrapping (loading, no user yet): no footer, so a signed-in player never sees it flash in', () => {
    model = homeModel({ authLoading: true });
    const { container } = mount();
    expect(container.querySelector('footer.rh-site-footer')).toBeNull();
  });

  it('auth still bootstrapping: no Guided row either, so the row below the cards never jumps for a signed-in player', () => {
    const guided = (authLoading: boolean) => {
      cleanup();
      model = homeModel({ authLoading });
      const view = render(<RacehorseHomeScreen setAppMode={vi.fn() as never} onStartGuidedGame={vi.fn()} tournament={{} as AppRoutesTournamentProps['tournament']} />);
      return view.container.querySelector('.rh-guided-entry');
    };
    expect(guided(true)).toBeNull();
    expect(guided(false)).not.toBeNull();
  });

  it('auth settled with no user: the footer is back for the signed-out visitor', () => {
    model = homeModel({ authLoading: false });
    const { container } = mount();
    expect(container.querySelector('footer.rh-site-footer')).not.toBeNull();
  });
});
