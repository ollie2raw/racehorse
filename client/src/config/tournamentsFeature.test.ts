import { describe, expect, it } from 'vitest';
import { BOTTOM_BAR_TABS, getAppPrimaryTabs } from '../components/nav/appPrimaryTabs';
import { isTournamentsEnabled, parseTournamentsFlag } from './tournamentsFeature';

describe('tournaments feature flag', () => {
  it('is on only for exactly "true"', () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE', true]) expect(parseTournamentsFlag(value)).toBe(false);
    expect(parseTournamentsFlag('true')).toBe(true);
    expect(isTournamentsEnabled(undefined)).toBe(false);
  });

  it('top nav: no Tournament tab while off, the full set when on', () => {
    expect(getAppPrimaryTabs(false).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Social', 'Learn']);
    expect(getAppPrimaryTabs(true).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Social', 'Learn']);
  });

  it('bottom bars: the Tournament tab is always listed, plain (owner ruling 2026-12-27; the hub shows a neutral state while off)', () => {
    expect(BOTTOM_BAR_TABS.map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Social', 'Learn']);
  });
});
