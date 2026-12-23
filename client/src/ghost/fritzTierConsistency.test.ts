import { describe, expect, it } from 'vitest';
import { PRACTICE_TIERS } from '../matchmaking/QuickMatchFritzOffer';
import { CANONICAL_FRITZ_DIFFICULTIES } from '../identity/playerIdentitySignals';

// docs/LAUNCH_V1.md: Play vs Fritz has four tiers. Master is a real, selectable tier wherever tiers are chosen,
// (Daily Fritz plays one policy for every tier, so it shows no tier label: see dailyFritzCopy.noStrengthClaims.test.tsx).
describe('Fritz tiers are four everywhere they are offered or labelled', () => {
  it('Quick Match practice offers exactly the four canonical tiers', () => {
    expect(PRACTICE_TIERS.map((t) => t.id)).toEqual([...CANONICAL_FRITZ_DIFFICULTIES]);
  });
});
