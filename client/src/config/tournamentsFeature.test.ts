import { describe, expect, it } from 'vitest';
import { getAppPrimaryTabs } from '../components/nav/appPrimaryTabs';
import { isTournamentsEnabled, parseTournamentsFlag } from './tournamentsFeature';

describe('tournaments feature flag', () => {
  it('is on only for exactly "true"', () => {
    for (const value of [undefined, '', 'false', '1', 'TRUE', true]) expect(parseTournamentsFlag(value)).toBe(false);
    expect(parseTournamentsFlag('true')).toBe(true);
    expect(isTournamentsEnabled(undefined)).toBe(false);
  });

  it('web and iOS alike: the Tournament tab is always listed, plain (owner ruling 2026-12-27; the hub shows a neutral state while off)', () => {
    expect(getAppPrimaryTabs().map((t) => t.label)).toEqual(['Multiplayer', 'Single Player', 'Tournament', 'Social', 'Learn']);
  });
});
