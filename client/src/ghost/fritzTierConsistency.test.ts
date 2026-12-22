import { describe, expect, it } from 'vitest';
import { PRACTICE_TIERS } from '../matchmaking/QuickMatchFritzOffer';
import { tierDisplayLabel } from '../dailyFritz/dailyFritzScreenHelpers';
import { CANONICAL_FRITZ_DIFFICULTIES } from '../identity/playerIdentitySignals';

// docs/LAUNCH_V1.md: Play vs Fritz has four tiers. Master is a real, selectable tier wherever tiers are chosen,
// and every tier that can be shown has a plain label.
describe('Fritz tiers are four everywhere they are offered or labelled', () => {
  it('Quick Match practice offers exactly the four canonical tiers', () => {
    expect(PRACTICE_TIERS.map((t) => t.id)).toEqual([...CANONICAL_FRITZ_DIFFICULTIES]);
  });
  it('Daily Fritz labels every tier, Master included, with a word and a role', () => {
    for (const tier of CANONICAL_FRITZ_DIFFICULTIES) {
      expect(tierDisplayLabel(tier)).toMatch(/^[A-Z][a-z]+ · [A-Z][a-z]+$/);
    }
    expect(tierDisplayLabel('master')).toBe('Master · Expert');
  });
});
