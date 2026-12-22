import { AuthUnavailableError, resolveAccessToken } from '../platform/auth/authResolution';
import type { RoomJoinConfig } from './roomSession';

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
  if (!authToken) {
    // Do not trust client-claimed production UUIDs without a verified token.
    // Non-UUID ids are kept for local smoke tests and legacy guest-style flows.
    return { username, userId: claimedUserId && !h.isUuidLike(claimedUserId) ? claimedUserId : null };
  }

  // A token WAS sent, so this can never fall into the claimed-guest-id path above.
  const resolution = await resolveAccessToken(authToken);
  switch (resolution.kind) {
    case 'authenticated':
      return { username, userId: resolution.userId };
    case 'auth_unavailable':
      throw new AuthUnavailableError(resolution.retryAfterMs, resolution.reason);
    case 'auth_rejected':
    case 'anonymous':
    default:
      // Policy: a conclusive rejection (invalid/expired/revoked token) leaves the player unverified (userId null),
      // exactly as before. Only the inconclusive case above is treated differently.
      return { username, userId: null };
  }
}
