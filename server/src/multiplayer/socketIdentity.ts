import { AuthUnavailableError, resolveAccessToken } from '../platform/auth/authResolution';
import type { RoomJoinConfig } from './roomSession';
import { NEUTRAL_PLAYER_LABEL, guestDisplayLabel } from './profileDisplayName';

/** Longest display name a socket may carry. The name is client-supplied, so it is bounded before it reaches rosters and invites. */
export const MAX_SOCKET_DISPLAY_NAME_LENGTH = 32;

/** Drops control characters and bounds the length of a client-supplied display name; an emptied name falls back to the helper's default. */
function boundDisplayName(name: string, fallback: string): string {
  // eslint-disable-next-line no-control-regex
  const cleaned = name.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, MAX_SOCKET_DISPLAY_NAME_LENGTH).trim();
  return cleaned || fallback;
}

export type SocketIdentityHelpers = {
  normalizeUsername: (value: unknown) => string;
  normalizeUserId: (value: unknown) => string | null;
  normalizeAuthToken: (value: unknown) => string | null;
  isUuidLike: (value: string | null | undefined) => boolean;
  /** DISPLAY_NAME_FROM_PROFILE kill switch. Off or absent: the (bounded) client name is used, as before. */
  displayNameFromProfile?: boolean;
  /** Reads profiles.username for a verified user id; throws when the lookup fails. */
  lookupProfileUsername?: (userId: string) => Promise<string | null>;
  /** How long to wait for the profile read before showing the neutral label (default 1000 ms). */
  lookupTimeoutMs?: number;
};

/**
 * Resolve who a socket request is. Throws AuthUnavailableError when a token WAS sent but could not be verified
 * right now (429/5xx/timeout): that is not an identity, so callers answer `auth_unavailable` and change nothing.
 */
export async function resolveSocketIdentityFromConfig(
  config: RoomJoinConfig,
  h: SocketIdentityHelpers,
): Promise<{ username: string; userId: string | null; guestSession?: boolean; guestAccountId?: string }> {
  const username = boundDisplayName(h.normalizeUsername(config.username), h.normalizeUsername(undefined));
  const claimedUserId = h.normalizeUserId(config.userId);
  const authToken = h.normalizeAuthToken(config.authToken);
  const fromProfile = h.displayNameFromProfile === true;
  const guestName = () => guestDisplayLabel(claimedUserId, h.normalizeUsername(undefined));
  if (!authToken) {
    // Do not trust client-claimed production UUIDs without a verified token.
    // Non-UUID ids are kept for local smoke tests and legacy guest-style flows.
    return {
      username: fromProfile ? guestName() : username,
      userId: claimedUserId && !h.isUuidLike(claimedUserId) ? claimedUserId : null,
    };
  }

  // A token WAS sent, so this can never fall into the claimed-guest-id path above.
  const resolution = await resolveAccessToken(authToken);
  switch (resolution.kind) {
    case 'authenticated':
      // Guest sessions are unranked everywhere: no userId. guestAccountId only lets the same session back into its own seat.
      if (resolution.isAnonymous) {
        return { username: fromProfile ? guestName() : username, userId: null, guestSession: true, guestAccountId: resolution.userId };
      }
      return { username: fromProfile ? await profileOrNeutralName(resolution.userId, h) : username, userId: resolution.userId };
    case 'auth_unavailable':
      throw new AuthUnavailableError(resolution.retryAfterMs, resolution.reason);
    case 'auth_rejected':
    case 'anonymous':
    default:
      // Policy: a conclusive rejection (invalid/expired/revoked token) leaves the player unverified (userId null),
      // exactly as before. Only the inconclusive case above is treated differently.
      return { username: fromProfile ? guestName() : username, userId: null };
  }
}

/**
 * The name of a token-verified player is their profile username, never what the socket payload says. If the profile
 * cannot be read right now (throws or times out) or has no username, the player is shown the neutral label (or the
 * last name successfully read for them, which the lookup supplies); failures are not cached, so the next event retries.
 */
async function profileOrNeutralName(userId: string, h: SocketIdentityHelpers): Promise<string> {
  if (!h.lookupProfileUsername) return NEUTRAL_PLAYER_LABEL;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('profile lookup timed out')), h.lookupTimeoutMs ?? 1000);
    });
    const profileName = await Promise.race([h.lookupProfileUsername(userId), timeout]);
    if (profileName) return boundDisplayName(profileName, NEUTRAL_PLAYER_LABEL);
  } catch {
    /* fall through to the neutral label */
  } finally {
    if (timer) clearTimeout(timer);
  }
  return NEUTRAL_PLAYER_LABEL;
}
