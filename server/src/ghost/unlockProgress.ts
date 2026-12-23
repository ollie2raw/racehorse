/**
 * Progress toward unlocking a player's own ghost (docs/audits/ghost-unlock-daily-fritz-design-2026-12-22.md, option C).
 *
 * A pure read. The count is derived on every call from existing facts: `profiles.ranked_games_played` (read only, never written here)
 * plus, only while GHOST_UNLOCK_DAILY_FRITZ is exactly "true", the number of distinct days with a completed, verified Daily Fritz set.
 * Nothing in this file writes a ranked game, a rating or a counter.
 */
export const GHOST_UNLOCK_THRESHOLD = 5;

export type GhostUnlockProgress = {
  /** min(threshold, ranked + daily). */
  counted: number;
  threshold: number;
  /** True only when the Daily term was read and added. False when the flag is off or the Daily read failed. */
  dailyCounted: boolean;
  /** `daily` is null when the flag is off: the client chooses its copy from this, never from a build flag. */
  sources: { ranked: number; daily: number | null };
};

/** Off unless exactly "true" (registered in envSchema.ts). */
export function ghostUnlockDailyFritzEnabled(setting: string | undefined = process.env.GHOST_UNLOCK_DAILY_FRITZ): boolean {
  return setting === 'true';
}

function clampCount(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(GHOST_UNLOCK_THRESHOLD, Math.floor(n));
}

export async function computeGhostUnlockProgress(params: {
  userId: string;
  dailyEnabled: boolean;
  readRankedGames: (userId: string) => Promise<number>;
  readDailySetDays: (userId: string, limit: number) => Promise<number>;
}): Promise<GhostUnlockProgress> {
  const ranked = clampCount(await params.readRankedGames(params.userId));
  if (!params.dailyEnabled) {
    return { counted: ranked, threshold: GHOST_UNLOCK_THRESHOLD, dailyCounted: false, sources: { ranked, daily: null } };
  }
  try {
    const daily = clampCount(await params.readDailySetDays(params.userId, GHOST_UNLOCK_THRESHOLD));
    return {
      counted: Math.min(GHOST_UNLOCK_THRESHOLD, ranked + daily),
      threshold: GHOST_UNLOCK_THRESHOLD,
      dailyCounted: true,
      sources: { ranked, daily },
    };
  } catch {
    // Fail closed: the ranked count alone, never a false unlock.
    return { counted: ranked, threshold: GHOST_UNLOCK_THRESHOLD, dailyCounted: false, sources: { ranked, daily: 0 } };
  }
}
