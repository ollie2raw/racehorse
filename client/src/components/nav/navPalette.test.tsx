// @vitest-environment jsdom
import { MODE_BAR_ACCENT } from './modeBarAccent';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import * as tabs from './appPrimaryTabs';
import tabsSource from './appPrimaryTabs.ts?raw';

vi.mock('../../auth/useAuth', () => ({ useAuth: () => ({ user: null, profile: null, loading: false }) }));
vi.mock('../../friends/friendsApi', () => ({ fetchFriends: () => new Promise(() => {}) }));
vi.mock('../BrandLogo', () => ({ BrandLogo: () => null }));
vi.mock('./AppBottomTabBar', async (orig) => ({ ...(await orig<typeof import('./AppBottomTabBar')>()) }));

const { GlobalNav } = await import('../GlobalNav');
const { AppBottomTabBar } = await import('./AppBottomTabBar');

const HEX = /#[0-9a-fA-F]{3,8}\b/;

describe('nav palette: one accent mapping', () => {
  it('appPrimaryTabs.ts holds no hex colour and no per-tab colour map', () => {
    expect(tabsSource).not.toMatch(HEX);
    expect((tabs as Record<string, unknown>).APP_PRIMARY_TAB_COLORS).toBeUndefined();
    expect(Object.values(tabs.MODE_NAV_ACCENT ?? {}).every((v) => String(v).startsWith('var(--'))).toBe(true);
  });

  it('idle is a neutral token; the active accent comes from the mode', () => {
    expect((tabs as Record<string, unknown>).NAV_ACTIVE_ACCENT).toBeUndefined();
    expect(tabs.NAV_IDLE_COLOR).toMatch(/^var\(--text-/);
  });

  it('GlobalNav: only the active tab takes the accent, the current mode accent, whatever activeColor a screen passes', () => {
    for (const [mode, area, expected] of [['dailyFritz', 'solo', 'var(--tier-elite)'], ['puzzleRush', 'solo', 'var(--tier-standard)'], ['multiplayer', 'multiplayer', tabs.AREA_ACCENT.multiplayer], ['learn', 'learn', tabs.AREA_ACCENT.learn]] as const) {
      const { container, unmount } = render(<GlobalNav currentMode={mode} primaryArea={area} activeColor="var(--tier-rookie)" />);
      const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.rh-nav-center-desktop button.rh-nav-tab'));
      expect(buttons.length).toBeGreaterThan(1);
      const active = buttons.filter((b) => b.getAttribute('aria-current') === 'page');
      expect(active).toHaveLength(1);
      expect(active[0].style.color).toBe(expected);
      for (const b of buttons.filter((x) => x !== active[0])) expect(b.style.color).toBe(tabs.NAV_IDLE_COLOR);
      unmount();
    }
  });

  it('Tournament is orange, never the Daily Fritz gold', () => {
    expect(tabs.AREA_ACCENT.tournament).toBe('var(--accent-orange)');
    expect(tabs.AREA_ACCENT.tournament).not.toBe(tabs.MODE_NAV_ACCENT.dailyFritz);
  });

  it('one accent per area, all tokens, all distinct', () => {
    const v = Object.values(tabs.AREA_ACCENT);
    expect(new Set(v).size).toBe(v.length);
    expect(v.every((c) => /^var\(--(tier|accent)-/.test(c))).toBe(true);
  });

  it('bottom tab bar: every tab has its own area accent token; only the active one is marked', () => {
    const { container } = render(<AppBottomTabBar primaryArea="multiplayer" onNavigate={() => {}} />);
    const btns = Array.from(container.querySelectorAll<HTMLElement>('.rh-bottom-tab'));
    const vars = btns.map((b) => b.style.getPropertyValue('--rh-tab-color'));
    expect(new Set(vars).size).toBe(btns.length);
    for (const v of vars) expect(Object.values(MODE_BAR_ACCENT)).toContain(v);
    const labels = btns.map((b) => b.style.getPropertyValue('--rh-tab-label'));
    // Each label has its tab's accent (Social: white), at full brightness at rest.
    expect(labels).toEqual(vars.map((v) => (v === MODE_BAR_ACCENT.social ? 'var(--text-primary)' : v)));
    expect(container.querySelectorAll('.rh-bottom-tab.is-active')).toHaveLength(1);
    expect(container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  });
});
