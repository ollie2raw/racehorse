/**
 * The ghost unlock grandfather marker (`profiles.ghost_unlocked_at`). This is the ONLY file allowed to PATCH profiles, and only that column
 * (pinned in ranking/rankedWriteCallers.test.ts); ghost/unlockProgress.ts stays free of writes. Used only while GHOST_UNLOCK_DAILY_FRITZ is on.
 */
import type { GhostUnlockMarkerStore } from './unlockProgress';

/** PostgREST/Postgres "this column is not there yet" for the marker column (42703 undefined_column, PGRST204 schema cache). */
export function isMissingMarkerColumn(error: unknown): boolean {
  const message = error instanceof Error ? error.message : '';
  return /\b(42703|PGRST204)\b/.test(message) && message.includes('ghost_unlocked_at');
}

const WARN_EVERY_MS = 10 * 60 * 1000;
let lastWarnAt = 0;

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
      } catch (error) {
        // A missing column is the expected pre-migration case: silent. Anything else is swallowed (the next read retries) but warned
        // about at most once per 10 minutes, without the error body.
        if (isMissingMarkerColumn(error)) return;
        const t = Date.now();
        if (t - lastWarnAt >= WARN_EVERY_MS) {
          lastWarnAt = t;
          console.warn('[ghost-unlock] marker write failed; will retry on the next unlock-progress read');
        }
      }
    },
  };
}
