// @vitest-environment jsdom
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

describe('nav palette: one restrained system', () => {
  it('appPrimaryTabs.ts holds no hex colour and no per-tab colour map', () => {
    expect(tabsSource).not.toMatch(HEX);
    expect((tabs as Record<string, unknown>).APP_PRIMARY_TAB_COLORS).toBeUndefined();
    expect(Object.values(tabs.MODE_NAV_ACCENT ?? {}).every((v) => String(v).startsWith('var(--'))).toBe(true);
  });

  it('the active accent is the one standard-tier token; idle is a neutral token', () => {
    expect(tabs.NAV_ACTIVE_ACCENT).toBe('var(--tier-standard)');
    expect(tabs.NAV_IDLE_COLOR).toMatch(/^var\(--text-/);
  });

  it('GlobalNav: only the active tab takes the accent, even when a screen passes its own activeColor', () => {
    const { container } = render(<GlobalNav currentMode="dailyFritz" activeColor="var(--tier-elite)" />);
    const buttons = Array.from(container.querySelectorAll<HTMLButtonElement>('.rh-nav-center-desktop button.rh-nav-tab'));
    expect(buttons.length).toBeGreaterThan(1);
    const colours = buttons.map((b) => [b.getAttribute('aria-current'), b.style.color] as const);
    for (const [current, colour] of colours) {
      expect(colour).toBe(current === 'page' ? tabs.NAV_ACTIVE_ACCENT : tabs.NAV_IDLE_COLOR);
    }
    expect(colours.filter(([c]) => c === 'page')).toHaveLength(1);
  });

  it('bottom tab bar: only the active tab takes the accent; the rest share one neutral', () => {
    const { container } = render(<AppBottomTabBar primaryArea="multiplayer" onNavigate={() => {}} />);
    const labels = Array.from(container.querySelectorAll<HTMLElement>('.rh-bottom-tab__label'));
    const active = container.querySelector('.rh-bottom-tab.is-active .rh-bottom-tab__label') as HTMLElement;
    expect(active.style.color).toBe(tabs.NAV_ACTIVE_ACCENT);
    const idle = new Set(labels.filter((l) => l !== active).map((l) => l.style.color));
    expect([...idle]).toHaveLength(1);
    expect([...idle][0]).not.toBe(tabs.NAV_ACTIVE_ACCENT);
    const vars = new Set(Array.from(container.querySelectorAll<HTMLElement>('.rh-bottom-tab')).map((b) => b.style.getPropertyValue('--rh-tab-color')));
    expect([...vars]).toEqual([tabs.NAV_ACTIVE_ACCENT]);
  });
});
