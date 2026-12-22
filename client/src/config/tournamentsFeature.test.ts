import { describe, expect, it } from 'vitest';
import { getAppPrimaryTabs } from '../components/nav/appPrimaryTabs';
import { isTournamentsEnabled, parseTournamentsFlag } from './tournamentsFeature';

describe('tournaments feature flag', () => {
  it('is on only for exactly "true"', () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE', true]) expect(parseTournamentsFlag(value)).toBe(false);
    expect(parseTournamentsFlag('true')).toBe(true);
    expect(isTournamentsEnabled(undefined)).toBe(false);
  });

  it('web and iOS alike: no Tournament tab while off, the full set in place when on', () => {
    const off = getAppPrimaryTabs(false);
    const on = getAppPrimaryTabs(true);
    expect(off.map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Social', 'Learn']);
    expect(on.map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Social', 'Learn']);
    expect(on.some((t) => t.comingSoon)).toBe(false);
    expect(off.some((t) => t.comingSoon)).toBe(false);
  });
});
