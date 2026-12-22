// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getHomeTabs } from './HomeScreen.tsx';

describe('Home Spectator Mode visibility', () => {
  it('omits Live Now by default without leaving a slot', () => {
    const tabs = getHomeTabs(false, true);
    expect(tabs.map((tab) => tab.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Social', 'Learn']);
  });

  it('drops Tournament while live tournaments are switched off (the default), no Soon tab', () => {
    const tabs = getHomeTabs(false, false);
    expect(tabs.map((tab) => tab.label)).toEqual(['Multiplayer', 'Single Player', 'Social', 'Learn']);
    expect(tabs.some((tab) => tab.comingSoon)).toBe(false);
    expect(getHomeTabs(false, true).map((tab) => tab.label)).toContain('Tournament');
  });

  it('restores Live Now only for an explicitly enabled configuration', () => {
    expect(getHomeTabs(true, false)[0]).toMatchObject({ label: 'Live Now', mode: 'live' });
  });
});
