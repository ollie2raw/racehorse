import { afterEach, describe, expect, it, vi } from 'vitest';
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

import {
  buildDailyFritzChallengeId,
  DAILY_FRITZ_NEWCOMER_VARIANT,
  isDailyFritzNewcomerChallengeId,
} from './dailyFritzIdentity';
import {
  decideDailyFritzNewcomerRamp,
  isDailyFritzNewcomerAttempt,
  resolveNewcomerRampTier,
} from './dailyFritzNewcomerRamp';

describe('Daily Fritz newcomer ramp: variant identity and the start decision', () => {
  const original = process.env.DAILY_FRITZ_NEWCOMER_RAMP;
  afterEach(() => {
    if (original === undefined) delete process.env.DAILY_FRITZ_NEWCOMER_RAMP;
    else process.env.DAILY_FRITZ_NEWCOMER_RAMP = original;
  });

  it('gives the newcomer variant its own challenge id and leaves the day id byte-identical', () => {
    expect(buildDailyFritzChallengeId('2026-12-22')).toBe('daily-fritz:2026-12-22:r2:s1');
    expect(DAILY_FRITZ_NEWCOMER_VARIANT).toBe('newcomer');
    expect(buildDailyFritzChallengeId('2026-12-22', 'newcomer')).toBe('daily-fritz:2026-12-22:r2:s1:newcomer');
    expect(isDailyFritzNewcomerChallengeId('daily-fritz:2026-12-22:r2:s1:newcomer')).toBe(true);
    expect(isDailyFritzNewcomerChallengeId('daily-fritz:2026-12-22:r2:s1')).toBe(false);
    expect(isDailyFritzNewcomerChallengeId(null)).toBe(false);
  });

  it('marks an attempt as a newcomer attempt only by its pinned variant challenge id', () => {
    expect(isDailyFritzNewcomerAttempt({ challengeId: 'daily-fritz:2026-12-22:r2:s1:newcomer' })).toBe(true);
    expect(isDailyFritzNewcomerAttempt({ challengeId: 'daily-fritz:2026-12-22:r2:s1' })).toBe(false);
    expect(isDailyFritzNewcomerAttempt({ challengeId: null })).toBe(false);
  });

  it('plays newcomers at the standard tier, and never harder than the day itself', () => {
    expect(resolveNewcomerRampTier('elite')).toBe('standard');
    expect(resolveNewcomerRampTier('master')).toBe('standard');
    expect(resolveNewcomerRampTier('standard')).toBe('standard');
    expect(resolveNewcomerRampTier('rookie')).toBe('rookie');
  });

  it('decides a newcomer from the completed-set count, once, and never throws', async () => {
    const count = vi.fn().mockResolvedValue(0);
    await expect(decideDailyFritzNewcomerRamp({ userId: 'u', countCompletedSets: count })).resolves.toBe(true);
    expect(count).toHaveBeenCalledWith('u');
    await expect(decideDailyFritzNewcomerRamp({ userId: 'u', countCompletedSets: async () => 3 })).resolves.toBe(false);
    await expect(decideDailyFritzNewcomerRamp({ userId: 'u', countCompletedSets: async () => 2 })).resolves.toBe(true);
    const warn = vi.fn();
    await expect(decideDailyFritzNewcomerRamp({
      userId: 'u', countCompletedSets: async () => { throw new Error('db down'); }, warn,
    })).resolves.toBe(false);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('with the kill switch off it does not even count, and the answer is "veteran" (today\'s behaviour)', async () => {
    process.env.DAILY_FRITZ_NEWCOMER_RAMP = 'false';
    const count = vi.fn().mockResolvedValue(0);
    await expect(decideDailyFritzNewcomerRamp({ userId: 'u', countCompletedSets: count })).resolves.toBe(false);
    expect(count).not.toHaveBeenCalled();
  });
});
