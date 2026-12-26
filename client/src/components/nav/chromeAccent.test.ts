import { describe, expect, it } from 'vitest';
import { AREA_ACCENT, getChromeAccent } from './appPrimaryTabs';

describe('getChromeAccent (brand ring and rating star)', () => {
  it('uses the mode accent where one is registered', () => {
    expect(getChromeAccent('dailyFritz', 'solo', 'var(--accent-amber)')).toBe('var(--tier-elite)');
    expect(getChromeAccent('puzzleRush', 'solo', undefined)).toBe('var(--tier-standard)');
  });
  it('uses the area accent otherwise and ignores the screen hint', () => {
    expect(getChromeAccent('feed', 'social', 'var(--tier-elite)')).toBe(AREA_ACCENT.social);
    expect(getChromeAccent('tournament', 'tournament', 'var(--accent-amber)')).toBe(AREA_ACCENT.tournament);
    expect(getChromeAccent('learn', 'learn', 'var(--accent-green)')).toBe(AREA_ACCENT.learn);
    expect(getChromeAccent('singlePlayerHub', 'solo', undefined)).toBe(AREA_ACCENT.solo);
  });
  it('areas without a primary area keep the screen hint, else the mode accent', () => {
    expect(getChromeAccent('settings', null, 'var(--tier-standard)')).toBe('var(--tier-standard)');
    expect(getChromeAccent('home', null, undefined)).toBeUndefined();
    expect(getChromeAccent('puzzleRush', null, undefined)).toBe('var(--tier-standard)');
  });
});
