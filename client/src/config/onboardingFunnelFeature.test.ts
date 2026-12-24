import { describe, expect, it } from 'vitest';
import { isOnboardingFunnelEnabled } from './onboardingFunnelFeature';

describe('onboarding funnel flag', () => {
  it('is on only for the exact string "true"', () => {
    expect(isOnboardingFunnelEnabled('true')).toBe(true);
    for (const v of [undefined, null, '', 'TRUE', 'True', '1', 'yes', 'false', true, 1]) {
      expect(isOnboardingFunnelEnabled(v)).toBe(false);
    }
  });

  it('is off in a build that does not set it (the default)', () => {
    expect(isOnboardingFunnelEnabled()).toBe(false);
  });
});
