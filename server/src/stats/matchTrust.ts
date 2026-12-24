import { childLogger } from '../logger';

const log = childLogger('match-trust');

/**
 * Trust tiers for `public.matches` rows (docs/design/matches-trust-tier-2026-12-23.md).
 *
 * A tier is derived on the server when a row is written, never taken from a request body. Until the `trust_tier` column exists
 * the server-only idempotency marker `metadata.roomMatchId` (written only by `recordPublicOnlineMatch`) stands for
 * `server_authoritative`; that is only sound while clients cannot write the marker, which `sanitizeSelfReportedMetadata` guarantees.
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

/** Applies the allowlist per the mode: `enforce` strips, `observe` only counts, `off` does nothing. */
export function applyMetadataAllowlist(value: Record<string, unknown>): Record<string, unknown> {
  const mode = matchesTrustMode();
  if (mode === 'off') return value;
  const { clean, stripped } = sanitizeSelfReportedMetadata(value);
  if (stripped.length > 0) {
    // Key names only: values are caller-controlled and never logged.
    log.warn({ mode, strippedCount: stripped.length, strippedKeys: stripped.slice(0, 10) }, 'self-reported match metadata outside the allowlist');
  }
  return mode === 'enforce' ? clean : value;
}
