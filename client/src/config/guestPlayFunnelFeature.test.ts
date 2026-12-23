import { describe, expect, it } from 'vitest';
import { isGuestPlayFunnelEnabled, parseGuestPlayFunnelFlag } from './guestPlayFunnelFeature';

describe('guest play funnel flag', () => {
  it('is on only for the exact string "true"', () => {
    expect(parseGuestPlayFunnelFlag('true')).toBe(true);
    for (const v of [undefined, null, '', 'TRUE', 'True', '1', 'yes', 'false', true, 1]) {
      expect(parseGuestPlayFunnelFlag(v)).toBe(false);
    }
  });

  it('is off in a build that does not set it (the default)', () => {
    expect(isGuestPlayFunnelEnabled(undefined)).toBe(false);
    expect(isGuestPlayFunnelEnabled()).toBe(false);
  });
});
