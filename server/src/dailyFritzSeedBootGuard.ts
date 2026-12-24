import { findDailySeedMismatches, getDailySeedConfig } from './dailyFritzSeedCommitment';

export class DailySeedConsistencyError extends Error {
  constructor(readonly dates: string[]) {
    super(`Stored Daily Fritz run seeds disagree with the configured seed source for ${dates.length} date(s): ${dates.slice(0, 5).join(', ')}. Refusing to start.`);
    this.name = 'DailySeedConsistencyError';
  }
}

/**
 * Read-only pre-flight, run at boot when DAILY_FRITZ_HMAC_SEED_FROM is set. Every recently stored run must derive to exactly the seed it holds, so a
 * cutover set too close, a moved rotation date or a dropped previous secret refuses to start instead of stranding a day. Nothing is written.
 */
export async function assertStoredDailySeedsConsistent(
  loadRecentRuns: () => Promise<ReadonlyArray<{ runDate: string; seed: string }>>,
  env: Record<string, string | undefined> = process.env,
): Promise<void> {
  const config = getDailySeedConfig(env);
  if (config.mode === 'legacy') return;
  const mismatches = findDailySeedMismatches(config, await loadRecentRuns());
  if (mismatches.length > 0) throw new DailySeedConsistencyError(mismatches);
}
