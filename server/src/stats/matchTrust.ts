import { childLogger } from '../logger';

const log = childLogger('match-trust');

/**
 * Trust tiers for `public.matches` rows (docs/design/matches-trust-tier-2026-12-23.md).
 *
 * A tier is derived on the server when a row is written, never taken from a request body. Until the `trust_tier` column exists
 * the server-set idempotency field `metadata.roomMatchId` (set by `recordPublicOnlineMatch`) stands for `server_authoritative`.
 * Any other server writer whose rows must stay visible to competitive surfaces (for example rated Fritz/Ghost authority) must set the
 * same field, or `competitiveMatchFilter` changes with it; stats/matchTrust.test.ts pins this contract.
 *
 * MATCHES_TRUST_MODE: `off`, `observe` (default), `enforce`.
 */
export type MatchesTrustMode = 'off' | 'observe' | 'enforce';

export function matchesTrustMode(): MatchesTrustMode {
  const raw = process.env.MATCHES_TRUST_MODE;
  if (raw === 'off' || raw === 'enforce') return raw;
  return 'observe';
}

/**
 * PostgREST query fragment (leading `&`) that limits a competitive read to server-authoritative rows.
 * Empty unless enforcing, so `off` and `observe` read exactly what they read before.
 */
export function competitiveMatchFilter(): string {
  return matchesTrustMode() === 'enforce' ? '&metadata->>roomMatchId=not.is.null' : '';
}

const MAX_SOCKET_ID_LENGTH = 64;
const MAX_ROOM_CODE_LENGTH = 32;
const OPPONENT_TYPES = new Set(['bot', 'online', 'guest']);

/** Known keys of a self-reported row's metadata, each with its accepted shape. Everything else is dropped. */
const METADATA_ALLOWLIST: Record<string, (value: unknown) => boolean> = {
  opponentType: (v) => typeof v === 'string' && OPPONENT_TYPES.has(v),
  roomCode: (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_ROOM_CODE_LENGTH,
  winnerSocketId: (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_SOCKET_ID_LENGTH,
  loserSocketId: (v) => typeof v === 'string' && v.length > 0 && v.length <= MAX_SOCKET_ID_LENGTH,
};

export function sanitizeSelfReportedMetadata(
  value: Record<string, unknown>,
): { clean: Record<string, unknown>; stripped: string[] } {
  const clean: Record<string, unknown> = {};
  const stripped: string[] = [];
  for (const [key, entry] of Object.entries(value)) {
    const accepts = Object.prototype.hasOwnProperty.call(METADATA_ALLOWLIST, key) ? METADATA_ALLOWLIST[key] : null;
    if (accepts && accepts(entry)) clean[key] = entry;
    else stripped.push(key);
  }
  return { clean, stripped };
}

/**
 * Pure: applies the allowlist per the mode (`enforce` restricts, `observe` and `off` return the value unchanged). `stripped` lists the keys
 * that fall outside the allowlist in `observe` and `enforce`, so the caller can count them.
 */
export function allowlistMetadata(value: Record<string, unknown>): { metadata: Record<string, unknown>; stripped: string[] } {
  const mode = matchesTrustMode();
  if (mode === 'off') return { metadata: value, stripped: [] };
  const { clean, stripped } = sanitizeSelfReportedMetadata(value);
  return { metadata: mode === 'enforce' ? clean : value, stripped };
}

/** Observe-log aggregation: one summary line per window, never one line per request. */
const SUMMARY_WINDOW_MS = 5 * 60_000;
let windowStart = 0;
let windowEvents = 0;
let windowKeys = 0;
const windowKeyNames = new Set<string>();

export function resetMatchTrustLogForTests(): void {
  windowStart = 0;
  windowEvents = 0;
  windowKeys = 0;
  windowKeyNames.clear();
}

/** Counts a self-report whose metadata held keys outside the allowlist; emits at most one summary line per window. Key names only, never values. */
export function noteStrippedMetadata(stripped: string[], now: number = Date.now()): void {
  if (stripped.length === 0) return;
  if (windowStart === 0) windowStart = now;
  windowEvents += 1;
  windowKeys += stripped.length;
  for (const key of stripped.slice(0, 10)) if (windowKeyNames.size < 20) windowKeyNames.add(key.slice(0, 40));
  if (now - windowStart < SUMMARY_WINDOW_MS) return;
  log.warn(
    { mode: matchesTrustMode(), events: windowEvents, keys: windowKeys, keyNames: [...windowKeyNames], windowMs: now - windowStart },
    'self-reported match metadata outside the allowlist (summary)',
  );
  resetMatchTrustLogForTests();
}
