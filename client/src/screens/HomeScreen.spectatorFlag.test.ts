// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { getHomeTabs } from './HomeScreen.tsx';

describe('Home Spectator Mode visibility', () => {
  it('omits Live Now by default without leaving a slot', () => {
    const tabs = getHomeTabs(false);
    expect(tabs.map((tab) => tab.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Learn', 'Social']);
  });

  it('web lists Tournament, plain (no Soon wording on any tab); the native app has no Tournament tab', () => {
    const tabs = getHomeTabs(false, false);
    expect(tabs.map((tab) => tab.label)).toContain('Tournament');
    expect(JSON.stringify(tabs).toLowerCase()).not.toContain('soon');
    expect(getHomeTabs(false, true).map((tab) => tab.label)).toEqual(['Multiplayer', 'Single Player', 'Learn', 'Social']);
  });

  it('restores Live Now only for an explicitly enabled configuration', () => {
    expect(getHomeTabs(true)[0]).toMatchObject({ label: 'Live Now', mode: 'live' });
  });
});
