import { describe, expect, it } from 'vitest';
import { BOTTOM_BAR_TABS, getAppPrimaryTabs, getBottomBarTabs, tournamentTabHidden } from '../components/nav/appPrimaryTabs';
import { isTournamentsEnabled, parseTournamentsFlag } from './tournamentsFeature';

describe('tournaments feature flag', () => {
  it('is on only for exactly "true"', () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE', true]) expect(parseTournamentsFlag(value)).toBe(false);
    expect(parseTournamentsFlag('true')).toBe(true);
    expect(isTournamentsEnabled(undefined)).toBe(false);
  });

  it('top nav: no Tournament tab while off, the full set when on', () => {
    expect(getAppPrimaryTabs(false).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Learn', 'Social']);
    expect(getAppPrimaryTabs(true).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Learn', 'Social']);
  });

  it('bottom bars: the web lists a plain Tournament tab while off (the hub shows a neutral state); the native app has none and no entry point', () => {
    expect(tournamentTabHidden(false, false)).toBe(false);
    expect(tournamentTabHidden(false, true)).toBe(true);
    expect(tournamentTabHidden(true, true)).toBe(false);
    expect(getBottomBarTabs(false).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Learn', 'Social']);
    expect(getBottomBarTabs(true).map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Learn', 'Social']);
    expect(BOTTOM_BAR_TABS.map((t) => t.label)).toContain('Tournament'); // the unit-test platform is not native
  });
});
