/**
 * The result of verifying an access token. Shared contract between the verifier (supabaseAuth) and its callers
 * (socket identity, HTTP auth). The one rule every caller must keep: `auth_unavailable` is NOT an identity.
 * It means "verification could not be completed right now"; never treat it as anonymous, never as a rejection.
 */
export type AuthUnavailableReason = 'rate_limited' | 'upstream_error' | 'timeout' | 'network' | 'overloaded' | 'config';

export type AuthResolution =
  /** Identity verified with the auth provider. */
  | { kind: 'authenticated'; userId: string; isAnonymous: boolean }
  /** No credentials were supplied. */
  | { kind: 'anonymous' }
  /** Verification could not be completed (429, 5xx, timeout, reset, overload, config). Retry after retryAfterMs. */
  | { kind: 'auth_unavailable'; retryAfterMs: number; reason: AuthUnavailableReason }
  /** The provider conclusively rejected the credentials (invalid, expired, revoked, malformed). */
  | { kind: 'auth_rejected' };

export class AuthUnavailableError extends Error {
  readonly retryAfterMs: number;
  readonly reason: AuthUnavailableReason;
  constructor(retryAfterMs: number, reason: AuthUnavailableReason) {
    super(`auth_unavailable:${reason}`);
    this.name = 'AuthUnavailableError';
    this.retryAfterMs = retryAfterMs;
    this.reason = reason;
  }
}
