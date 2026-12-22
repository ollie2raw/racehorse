import { supabaseFetch } from '../supabaseUtils';

/** How long a profile username is reused before it is read again. A rename shows up in live rosters within this time. */
export const PROFILE_USERNAME_TTL_MS = 60_000;
const MAX_CACHED_PROFILES = 5_000;

type ProfileRows = Array<{ username: string | null }>;

export type ProfileUsernameLookup = (userId: string) => Promise<string | null>;

/**
 * Reads `profiles.username` for a token-verified user id (service-role lookup, the same one the server already uses),
 * remembering a found name for a short time so repeated socket events cost no extra database call. A failed lookup
 * throws and is never cached, so the next event tries again. When a read fails but an earlier read of the same user succeeded, that last known name
 * is returned; with none, the error propagates and the caller shows a neutral label.
 */
export function createProfileUsernameLookup(
  deps: {
    fetchRows?: (userId: string) => Promise<ProfileRows>;
    now?: () => number;
    ttlMs?: number;
  } = {},
): ProfileUsernameLookup {
  const fetchRows =
    deps.fetchRows ??
    ((userId: string) =>
      supabaseFetch<ProfileRows>(`/rest/v1/profiles?select=username&id=eq.${encodeURIComponent(userId)}&limit=1`));
  const now = deps.now ?? Date.now;
  const ttlMs = deps.ttlMs ?? PROFILE_USERNAME_TTL_MS;
  const cache = new Map<string, { username: string; expiresAt: number }>();
  /** Last successfully read name per user, served only when a later read fails (bounded like the cache). */
  const lastKnown = new Map<string, string>();
  const inflight = new Map<string, Promise<string | null>>();

  return async (userId: string) => {
    const hit = cache.get(userId);
    if (hit && hit.expiresAt > now()) return hit.username;
    const pending = inflight.get(userId);
    if (pending) return pending;
    const run = (async () => {
      let rows: ProfileRows;
      try {
        rows = await fetchRows(userId);
      } catch (err) {
        const known = lastKnown.get(userId);
        if (known) return known;
        throw err;
      }
      const username = typeof rows[0]?.username === 'string' ? rows[0].username.trim() : '';
      if (!username) return null;
      if (cache.size >= MAX_CACHED_PROFILES) cache.clear();
      if (lastKnown.size >= MAX_CACHED_PROFILES) lastKnown.clear();
      lastKnown.set(userId, username);
      cache.set(userId, { username, expiresAt: now() + ttlMs });
      return username;
    })().finally(() => inflight.delete(userId));
    inflight.set(userId, run);
    return run;
  };
}

/** Kill switch: on unless DISPLAY_NAME_FROM_PROFILE is exactly "false". */
export function displayNameFromProfileEnabled(): boolean {
  return process.env.DISPLAY_NAME_FROM_PROFILE !== 'false';
}

/** Shown for a signed-in player whose profile name cannot be read; never anything the client sent. Has a space, which the username policy rejects, so no account can carry it. */
export const NEUTRAL_PLAYER_LABEL = 'Unknown player';

/**
 * A guest has no profile, so the name is never client text: it is always `Guest NNNN` derived from the guest id with
 * the same hash as the client's getOrCreateGuestDisplayName (client/src/match/recovery/matchRecovery.ts), or the plain
 * fallback when there is no id. Any client-sent `Guest NNNN` or `Guest` string is ignored.
 */
export function guestDisplayLabel(guestId: string | null, fallback: string): string {
  if (!guestId) return fallback;
  let hash = 0;
  for (let i = 0; i < guestId.length; i += 1) hash = (hash * 31 + guestId.charCodeAt(i)) >>> 0;
  return `Guest ${String(hash % 10000).padStart(4, '0')}`;
}
