import { AuthUnavailableError, resolveAccessToken } from '../platform/auth/authResolution';
import type { RoomJoinConfig } from './roomSession';
import { guestDisplayLabel } from './profileDisplayName';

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
};

/**
 * Resolve who a socket request is. Throws AuthUnavailableError when a token WAS sent but could not be verified
 * right now (429/5xx/timeout): that is not an identity, so callers answer `auth_unavailable` and change nothing.
 */
export async function resolveSocketIdentityFromConfig(
  config: RoomJoinConfig,
  h: SocketIdentityHelpers,
): Promise<{ username: string; userId: string | null }> {
  const username = boundDisplayName(h.normalizeUsername(config.username), h.normalizeUsername(undefined));
  const claimedUserId = h.normalizeUserId(config.userId);
  const authToken = h.normalizeAuthToken(config.authToken);
  const fromProfile = h.displayNameFromProfile === true;
  const guestName = () => guestDisplayLabel(username, claimedUserId, h.normalizeUsername(undefined));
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
      return { username: fromProfile ? await profileOrClientName(resolution.userId, username, h) : username, userId: resolution.userId };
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
 * The name of a token-verified player is their profile username, not what the socket payload says. If the profile
 * cannot be read right now (or has no username) this fails closed to the bounded client-sent name, which is what
 * every player saw before this change, and the next event looks the profile up again (failures are not cached).
 */
async function profileOrClientName(userId: string, clientName: string, h: SocketIdentityHelpers): Promise<string> {
  if (!h.lookupProfileUsername) return clientName;
  try {
    const profileName = await h.lookupProfileUsername(userId);
    if (profileName) return boundDisplayName(profileName, clientName);
  } catch {
    /* fall through to the bounded client name */
  }
  return clientName;
}
