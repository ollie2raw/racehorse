import { InMemoryRateLimiter } from '../rateLimit';

/**
 * Account deletion guards (Tier C, L5 item C). Pure helpers; the route owns the order in which they run.
 *
 * ACCOUNT_DELETE_REAUTH_MODE: `off` (no sign-in age check and no throttle),
 * `observe` (default: a stale session is logged as "would refuse", the deletion proceeds; nothing else changes), `enforce` (stale session answers
 * 403 reauth_required and 5 attempts per hour per account are allowed, then 429). In every mode a second request while one is deleting is
 * refused (409), a repeat of a finished deletion answers ok, and the audit line carries an outcome only.
 */
export type ReauthMode = 'off' | 'observe' | 'enforce';

export function accountDeleteReauthMode(): ReauthMode {
  const raw = (process.env.ACCOUNT_DELETE_REAUTH_MODE ?? '').trim().toLowerCase();
  return raw === 'off' || raw === 'enforce' ? raw : 'observe';
}

export function accountDeleteReauthMaxAgeMs(): number {
  const minutes = Number.parseInt(process.env.ACCOUNT_DELETE_REAUTH_MAX_AGE_MIN ?? '', 10);
  return (Number.isFinite(minutes) && minutes > 0 ? Math.min(minutes, 24 * 60) : 10) * 60_000;
}

/**
 * When this session last proved a credential, in epoch ms, from the access token's `amr` claim (the newest method timestamp).
 * The token was already verified by the auth server in requireAuth; this only reads claims. `iat` is NOT used: it moves on every
 * token refresh, so it would call a days-old session fresh. null = the token carries no sign-in time.
 */
export function signInTimeMsFromToken(token: string | null): number | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  try {
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { amr?: unknown };
    if (!Array.isArray(claims.amr)) return null;
    let newest: number | null = null;
    for (const entry of claims.amr) {
      const ts = entry && typeof entry === 'object' ? (entry as { timestamp?: unknown }).timestamp : undefined;
      if (typeof ts === 'number' && Number.isFinite(ts) && ts > 0 && (newest === null || ts > newest)) newest = ts;
    }
    return newest === null ? null : newest * 1000;
  } catch {
    return null;
  }
}

export function bearerTokenFromHeader(header: unknown): string | null {
  return typeof header === 'string' && header.startsWith('Bearer ') ? header.slice(7) : null;
}

export function isSignInFresh(token: string | null, nowMs: number, maxAgeMs: number): boolean {
  const at = signInTimeMsFromToken(token);
  // A time in the future is not credible either; only a past time inside the window counts.
  return at !== null && at <= nowMs + 60_000 && nowMs - at <= maxAgeMs;
}

/** 5 attempts (any outcome that got past authentication) per user per hour. */
export const ACCOUNT_DELETE_ATTEMPT_RULE = { windowMs: 60 * 60_000, max: 5 } as const;
const attempts = new InMemoryRateLimiter(ACCOUNT_DELETE_ATTEMPT_RULE, { maxKeys: 10_000 });
export function takeDeleteAttempt(userId: string): { allowed: boolean; retryAfterMs: number } {
  const r = attempts.take(userId, ACCOUNT_DELETE_ATTEMPT_RULE);
  return { allowed: r.allowed, retryAfterMs: r.retryAfterMs };
}

/** Ids deleted by this process in the last 10 minutes (bounded), so a repeated request answers ok instead of 404. */
const RECENT_TTL_MS = 10 * 60_000;
const RECENT_MAX = 1_000;
const recentlyDeleted = new Map<string, number>();
const inFlight = new Set<string>();

export function markDeleted(userId: string, now = Date.now()): void {
  if (recentlyDeleted.size >= RECENT_MAX) {
    for (const [id, at] of recentlyDeleted) if (now - at > RECENT_TTL_MS) recentlyDeleted.delete(id);
    if (recentlyDeleted.size >= RECENT_MAX) recentlyDeleted.delete(recentlyDeleted.keys().next().value as string);
  }
  recentlyDeleted.set(userId, now);
}
export function wasRecentlyDeleted(userId: string, now = Date.now()): boolean {
  const at = recentlyDeleted.get(userId);
  if (at === undefined) return false;
  if (now - at > RECENT_TTL_MS) { recentlyDeleted.delete(userId); return false; }
  return true;
}
export function beginDeletion(userId: string): boolean {
  if (inFlight.has(userId)) return false;
  inFlight.add(userId);
  return true;
}
export function endDeletion(userId: string): void { inFlight.delete(userId); }

export function resetAccountDeleteGuardsForTests(): void {
  attempts.clear();
  recentlyDeleted.clear();
  inFlight.clear();
}
