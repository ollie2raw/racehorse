/**
 * Whether an identity is an account or a guest, decided in one place.
 *
 * A seat id and an account id are both UUID-shaped, and a guest has no account at all, so code that only sees a string cannot tell them
 * apart. `account` here means "the id is a canonical account id". A guest seat (no user id, or a legacy or local id) is `guest` and must
 * never reach a rating, stats or leaderboard write as if it were an account. Guest sessions are unranked everywhere: socket identity gives
 * a Supabase anonymous session no user id, so its seat is `guest`. Where a stored row does carry such an id (it is `account` by shape),
 * `guests/guestEligibility` keeps it off boards by reading `profiles.is_guest`.
 */
export type IdentityKind = 'guest' | 'account';
// Readers: test `=== 'account'` or call identityKindOf(userId); never `!== 'guest'`. The roster field is non-enumerable and is dropped by spread
// and structuredClone, so a copied seat reads undefined.

declare const accountUserIdBrand: unique symbol;
/** A user id that has passed the account-id check. */
export type AccountUserId = string & { readonly [accountUserIdBrand]: true };

const ACCOUNT_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function isAccountUserId(value: unknown): value is AccountUserId {
  return typeof value === 'string' && ACCOUNT_ID_RE.test(value);
}

export function identityKindOf(value: unknown): IdentityKind {
  return isAccountUserId(value) ? 'account' : 'guest';
}

export class GuestIdentityError extends Error {
  constructor(context: string) {
    super(`guest identity used where an account is required: ${context}`);
    this.name = 'GuestIdentityError';
  }
}

/** Runtime guard for paths that persist per-account state (ratings, stats, streaks). Throws for a guest. */
export function requireAccountUserId(value: unknown, context: string): AccountUserId {
  if (!isAccountUserId(value)) throw new GuestIdentityError(context);
  return value;
}
