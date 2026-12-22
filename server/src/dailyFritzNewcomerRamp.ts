import type { DailyFritzTier } from './dailyFritz';
import { isDailyFritzNewcomerChallengeId } from './dailyFritzIdentity';

/**
 * Daily Fritz newcomer ramp.
 *
 * An account with fewer than DAILY_FRITZ_NEWCOMER_SET_LIMIT completed sets is a newcomer. At the start of the attempt (once, never
 * recomputed) a newcomer is pinned to the "newcomer" challenge variant: the SAME seed, draws and hands as the day, with the Fritz
 * tier standard instead of the day's, and a game 1 skunk that does not end the set. The pin is the variant challenge id on the
 * attempt (and `daily_fritz_attempts.newcomer_ramp` in the database, which the SQL finalize guard reads). The verifier is not
 * involved: it takes the tier from the pinned challenge as before. A newcomer set is a completed set (streaks count) but is
 * excluded from the ranked board. See docs/audits/first-daily-ramp-design-2026-12-22.md and
 * docs/ops/daily-fritz-newcomer-ramp-owner-steps.md.
 *
 * Kill switch: DAILY_FRITZ_NEWCOMER_RAMP. On when unset; exactly `false` turns it off (nobody is a newcomer: today's behaviour).
 * Missing migration: the variant cannot be published, so the start route logs one warning and the player gets today's challenge.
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


/** Newcomers meet Standard Fritz, but never a harder opponent than the day itself (a rookie day stays rookie). */
export function resolveNewcomerRampTier(runTier: DailyFritzTier): DailyFritzTier {
  return runTier === 'rookie' ? 'rookie' : 'standard';
}

/** An attempt is a newcomer attempt exactly when it is pinned to the newcomer variant challenge. */
export function isDailyFritzNewcomerAttempt(attempt: { challengeId: string | null }): boolean {
  return isDailyFritzNewcomerChallengeId(attempt.challengeId);
}

/**
 * Decide, once at start, whether this player's attempt is a newcomer attempt. Never throws: any failure to count means "not a
 * newcomer" (today's behaviour), with one warning. With the kill switch off it does not count at all.
 */
export async function decideDailyFritzNewcomerRamp(input: {
  userId: string;
  countCompletedSets: (userId: string) => Promise<number>;
  warn?: (message: string, detail?: Record<string, unknown>) => void;
}): Promise<boolean> {
  if (!isDailyFritzNewcomerRampEnabled()) return false;
  try {
    return isNewcomerAccount(await input.countCompletedSets(input.userId));
  } catch (error) {
    input.warn?.('daily fritz newcomer ramp: could not count completed sets; treating as a veteran', {
      error: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}
