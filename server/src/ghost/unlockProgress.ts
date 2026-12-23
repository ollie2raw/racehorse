/**
 * Progress toward unlocking a player's own ghost (docs/audits/ghost-unlock-daily-fritz-design-2026-12-22.md, option C).
 *
 * A pure read. The count is derived on every call from existing facts: `profiles.ranked_games_played` (read only, never written here)
 * plus, only while GHOST_UNLOCK_DAILY_FRITZ is exactly "true", the number of distinct days with a completed, verified Daily Fritz set.
 * Nothing in this file writes a ranked game, a rating or a counter.
 *
 * Grandfather marker (only while the flag is on): `profiles.ghost_unlocked_at` records the first moment a player reached the threshold.
 * It is written once (only while null), never overwritten, never cleared; a set marker counts as unlocked whatever the recount says.
 * If the column does not exist yet (migration not applied) every marker step silently does nothing, so today's behaviour stands.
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
  /** Present only while the flag is on: counted >= threshold, or the grandfather marker is set. */
  unlocked?: boolean;
};

export type GhostUnlockMarkerStore = {
  /** True when the player's marker is set. Throws on a real read failure; false when the column does not exist yet. */
  isSet: (userId: string) => Promise<boolean>;
  /** Sets the marker only while it is null. Best effort: never throws. */
  setOnce: (userId: string) => Promise<void>;
};

/** PostgREST/Postgres "this column is not there yet" for the marker column (42703 undefined_column, PGRST204 schema cache). */
export function isMissingMarkerColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /\b(42703|PGRST204)\b/.test(message) && message.includes('ghost_unlocked_at');
}

export function createGhostUnlockMarkerStore(
  supabaseFetch: <T>(path: string, init?: RequestInit) => Promise<T>,
  now: () => Date = () => new Date(),
): GhostUnlockMarkerStore {
  return {
    async isSet(userId) {
      try {
        const rows = await supabaseFetch<Array<{ ghost_unlocked_at: string | null }>>(
          `/rest/v1/profiles?select=ghost_unlocked_at&id=eq.${encodeURIComponent(userId)}&limit=1`,
          { method: 'GET' },
        );
        return rows?.[0]?.ghost_unlocked_at != null;
      } catch (error) {
        if (isMissingMarkerColumn(error)) return false;
        throw error;
      }
    },
    async setOnce(userId) {
      try {
        // The filter makes the write atomic and write-once: a second writer matches no row and changes nothing.
        await supabaseFetch(
          `/rest/v1/profiles?id=eq.${encodeURIComponent(userId)}&ghost_unlocked_at=is.null`,
          { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ ghost_unlocked_at: now().toISOString() }) },
        );
      } catch {
        // Best effort: the next read retries. A missing column is the expected pre-migration case, so nothing is logged.
      }
    },
  };
}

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
  marker?: GhostUnlockMarkerStore;
}): Promise<GhostUnlockProgress> {
  const ranked = clampCount(await params.readRankedGames(params.userId));
  if (!params.dailyEnabled) {
    return { counted: ranked, threshold: GHOST_UNLOCK_THRESHOLD, dailyCounted: false, sources: { ranked, daily: null } };
  }
  const progress = await computeWithDaily(params, ranked);
  const marker = params.marker;
  if (!marker) return progress;
  let alreadyUnlocked = false;
  try {
    alreadyUnlocked = await marker.isSet(params.userId);
  } catch {
    // Fail closed: an unreadable marker is treated as unset (the recount decides), never as an unlock.
  }
  if (alreadyUnlocked) return { ...progress, counted: GHOST_UNLOCK_THRESHOLD, unlocked: true };
  const unlocked = progress.counted >= GHOST_UNLOCK_THRESHOLD;
  if (unlocked) await marker.setOnce(params.userId);
  return { ...progress, unlocked };
}

async function computeWithDaily(
  params: { userId: string; readDailySetDays: (userId: string, limit: number) => Promise<number> },
  ranked: number,
): Promise<GhostUnlockProgress> {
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
