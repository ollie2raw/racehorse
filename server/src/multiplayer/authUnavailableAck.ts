import { AuthUnavailableError } from '../platform/auth/authResolution';

/**
 * `auth_unavailable` means "we could not verify this player's token right now" (429/5xx/timeout). It is NOT an identity:
 * handlers must answer it before changing any room, seat, socket or presence state, and the client retries.
 */
export function isAuthUnavailableError(err: unknown): err is AuthUnavailableError {
  return (
    err instanceof AuthUnavailableError ||
    (err instanceof Error && err.name === 'AuthUnavailableError' && typeof (err as AuthUnavailableError).retryAfterMs === 'number')
  );
}

export function authUnavailableAckPayload(err: AuthUnavailableError): {
  ok: false;
  error: 'auth_unavailable';
  code: 'auth_unavailable';
  retryable: true;
  retryAfterMs: number;
} {
  return { ok: false, error: 'auth_unavailable', code: 'auth_unavailable', retryable: true, retryAfterMs: err.retryAfterMs };
}
