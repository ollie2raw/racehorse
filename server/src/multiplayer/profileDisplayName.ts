import { supabaseFetch } from '../supabaseUtils';

/** How long a profile username is reused before it is read again. A rename shows up in live rosters within this time. */
export const PROFILE_USERNAME_TTL_MS = 60_000;
const MAX_CACHED_PROFILES = 5_000;

type ProfileRows = Array<{ username: string | null }>;

export type ProfileUsernameLookup = (userId: string) => Promise<string | null>;

/**
 * Reads `profiles.username` for a token-verified user id (service-role lookup, the same one the server already uses),
 * remembering a found name for a short time so repeated socket events cost no extra database call. A failed lookup
 * throws and is never cached, so the next event tries again; the caller decides what to show meanwhile.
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
  const inflight = new Map<string, Promise<string | null>>();

  return async (userId: string) => {
    const hit = cache.get(userId);
    if (hit && hit.expiresAt > now()) return hit.username;
    const pending = inflight.get(userId);
    if (pending) return pending;
    const run = (async () => {
      const rows = await fetchRows(userId);
      const username = typeof rows[0]?.username === 'string' ? rows[0].username.trim() : '';
      if (!username) return null;
      if (cache.size >= MAX_CACHED_PROFILES) cache.clear();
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

/**
 * A guest has no profile, so the name is never client free text. A name already in the client's own `Guest NNNN`
 * format is kept as is (so existing guests, e2e specs and harnesses see no change); anything else becomes `Guest NNNN`
 * derived from the guest id with the same hash the client uses, or plain `Guest` when there is no id.
 */
export function guestDisplayLabel(clientName: string, guestId: string | null, fallback: string): string {
  if (/^Guest( \d{4})?$/.test(clientName)) return clientName;
  if (!guestId) return fallback;
  let hash = 0;
  for (let i = 0; i < guestId.length; i += 1) hash = (hash * 31 + guestId.charCodeAt(i)) >>> 0;
  return `Guest ${String(hash % 10000).padStart(4, '0')}`;
}
