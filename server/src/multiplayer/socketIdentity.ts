import { AuthUnavailableError, resolveAccessToken } from '../platform/auth/authResolution';
import type { RoomJoinConfig } from './roomSession';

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
  const username = h.normalizeUsername(config.username);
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
