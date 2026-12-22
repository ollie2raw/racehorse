import { afterEach, describe, expect, it } from 'vitest';
import {
  DAILY_FRITZ_NEWCOMER_SET_LIMIT,
  isDailyFritzNewcomerRampEnabled,
  isNewcomerAccount,
} from './dailyFritzNewcomerRamp';

describe('Daily Fritz newcomer ramp eligibility', () => {
  const original = process.env.DAILY_FRITZ_NEWCOMER_RAMP;
  afterEach(() => {
    if (original === undefined) delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    else process.env.DAILY_FRITZ_NEWCOMER_RAMP = original;
  });

  it('is on when unset and off only for the exact text false', () => {
    delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    expect(isDailyFritzNewcomerRampEnabled()).toBe(true);
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'false';
    expect(isDailyFritzNewcomerRampEnabled()).toBe(false);
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'off';
    expect(isDailyFritzNewcomerRampEnabled()).toBe(true);
  });

  it('treats accounts with fewer than 3 completed sets as newcomers', () => {
    expect(DAILY_FRITZ_NEWCOMER_SET_LIMIT).toBe(3);
    expect(isNewcomerAccount(0)).toBe(true);
    expect(isNewcomerAccount(2)).toBe(true);
    expect(isNewcomerAccount(3)).toBe(false);
    expect(isNewcomerAccount(40)).toBe(false);
  });

  it('is never a newcomer when the kill switch is off', () => {
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'false';
    expect(isNewcomerAccount(0)).toBe(false);
  });

  it('fails closed (not a newcomer) on unusable counts', () => {
    expect(isNewcomerAccount(-1)).toBe(false);
    expect(isNewcomerAccount(Number.NaN)).toBe(false);
    expect(isNewcomerAccount(1.5)).toBe(false);
  });
});
