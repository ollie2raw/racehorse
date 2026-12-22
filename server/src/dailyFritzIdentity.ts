export const DAILY_FRITZ_RULES_VERSION = 2;
export const DAILY_FRITZ_SEED_VERSION = 1;
export const DAILY_FRITZ_TIME_ZONE = 'America/Los_Angeles';
/** The one challenge variant besides the day's own: the gentler newcomer ramp (same seed, draws and hands; Fritz tier standard). */
export const DAILY_FRITZ_NEWCOMER_VARIANT = 'newcomer' as const;
export type DailyFritzChallengeVariant = typeof DAILY_FRITZ_NEWCOMER_VARIANT;

export function buildDailyFritzChallengeId(runDate: string, variant?: DailyFritzChallengeVariant): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(runDate)) throw new Error('Invalid Daily Fritz run date.');
  const base = `daily-fritz:${runDate}:r${DAILY_FRITZ_RULES_VERSION}:s${DAILY_FRITZ_SEED_VERSION}`;
  return variant ? `${base}:${variant}` : base;
}

/** True for the id of the newcomer variant challenge (the id is what an attempt pins, so it is the attempt's marker). */
export function isDailyFritzNewcomerChallengeId(challengeId: string | null | undefined): boolean {
  return typeof challengeId === 'string' && challengeId.endsWith(`:${DAILY_FRITZ_NEWCOMER_VARIANT}`);
}
