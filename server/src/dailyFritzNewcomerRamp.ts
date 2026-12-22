/**
 * Daily Fritz newcomer ramp: eligibility only.
 *
 * An account with fewer than DAILY_FRITZ_NEWCOMER_SET_LIMIT completed sets is a
 * newcomer. This module decides WHO is eligible and nothing else: it changes no
 * opponent tier, no skunk rule and no ranking. Applying the ramp needs a
 * per-attempt tier pin that the current storage cannot hold without a
 * migration (see docs/audits/first-daily-ramp-design-2026-12-22.md).
 *
 * Kill switch: DAILY_FRITZ_NEWCOMER_RAMP. On when unset; exactly `false` turns it off.
 */
export const DAILY_FRITZ_NEWCOMER_SET_LIMIT = 3;

export function isDailyFritzNewcomerRampEnabled(): boolean {
  return process.env.DAILY_FRITZ_NEWCOMER_RAMP !== 'false';
}

export function isNewcomerAccount(completedSetCount: number): boolean {
  if (!isDailyFritzNewcomerRampEnabled()) return false;
  if (!Number.isInteger(completedSetCount) || completedSetCount < 0) return false;
  return completedSetCount < DAILY_FRITZ_NEWCOMER_SET_LIMIT;
}
