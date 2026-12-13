/**
 * Pure decisions for re-driving a room:join when the transport is already up but the machine is stuck
 * 'connecting' / 'failed' (join rejected with a stale token, rate limit, shutdown ack). The recovery machine stays
 * the single owner: these only decide WHEN to dispatch SOCKET_CONNECTED / USER_RETRY, never emit anything.
 */
import type { RecoveryPolicy, RecoveryState } from './recoveryMachine';

export const FOREGROUND_RETRY_MIN_INTERVAL_MS = 5000;
export const REJOIN_DELAY_MAX_MS = 30_000;

export function shouldRejoinOnConnectEffect(args: {
  socketConnected: boolean;
  machineState: RecoveryState;
  targetRoom: string | null;
  policyDisabled?: boolean;
}): boolean {
  return (
    args.socketConnected &&
    args.machineState === 'connecting' &&
    Boolean(args.targetRoom) &&
    !args.policyDisabled
  );
}

export function shouldRetryOnTokenRefresh(args: {
  prevToken: string | null | undefined;
  nextToken: string | null | undefined;
  userIdBefore: string | null | undefined;
  userIdAfter: string | null | undefined;
  isGuestIdentity: boolean;
  socketConnected: boolean;
  machineState: RecoveryState;
  targetRoom: string | null;
  policy: RecoveryPolicy;
}): boolean {
  if (args.isGuestIdentity) return false;
  if (!args.nextToken || args.prevToken === args.nextToken) return false;
  if (!args.userIdAfter || args.userIdBefore !== args.userIdAfter) return false;
  if (!args.socketConnected || !args.targetRoom || args.policy === 'disabled') return false;
  return args.machineState === 'connecting' || args.machineState === 'failed';
}

export function shouldRetryOnForeground(args: {
  machineState: RecoveryState;
  targetRoom: string | null;
  policy: RecoveryPolicy;
  intentionalDisconnect: boolean;
  socketConnected: boolean;
  socketActive: boolean;
  nowMs: number;
  lastForegroundRetryAtMs: number;
}): boolean {
  if (args.machineState !== 'failed' && args.machineState !== 'connecting') return false;
  if (!args.targetRoom || args.policy === 'disabled' || args.intentionalDisconnect) return false;
  if (args.nowMs - args.lastForegroundRetryAtMs < FOREGROUND_RETRY_MIN_INTERVAL_MS) return false;
  // Socket.io is still reconnecting on its own while `active` is true; only step in once it gave up or is up-but-stuck.
  return args.socketConnected || !args.socketActive;
}

/**
 * Fresher token for a rejoin. When `identityUserId` is given (signed-in rejoin), a candidate token is only used if the
 * user it belongs to is known AND equals the identity's user; otherwise the frozen first-join token is kept, so an
 * account switch can never produce {userId: A, authToken: B's JWT}. Without `identityUserId` the legacy order applies.
 */
export function pickRejoinAuthToken(args: {
  cachedSessionToken: string | null | undefined;
  refToken: string | null | undefined;
  frozenIdentityToken: string | null | undefined;
  isGuest: boolean;
  identityUserId?: string | null;
  cachedSessionUserId?: string | null;
  refTokenUserId?: string | null;
}): string | null | undefined {
  if (args.isGuest) return args.frozenIdentityToken;
  if (args.identityUserId === undefined) {
    return args.cachedSessionToken || args.refToken || args.frozenIdentityToken;
  }
  const owner = args.identityUserId;
  if (!owner) return args.frozenIdentityToken;
  const cachedOk = args.cachedSessionUserId === owner ? args.cachedSessionToken : null;
  const refOk = args.refTokenUserId === owner ? args.refToken : null;
  return cachedOk || refOk || args.frozenIdentityToken;
}

/** Currently unused: kept for a future ROOM_JOIN_TRANSIENT retryAfterMs delay (needs a machine/scheduler change). */
export function rejoinDelayMs(args: { backoffMs: number; retryAfterMs?: number | null }): number {
  const retryAfter = Number.isFinite(args.retryAfterMs) ? Math.max(0, args.retryAfterMs as number) : 0;
  return Math.min(REJOIN_DELAY_MAX_MS, Math.max(args.backoffMs, retryAfter));
}
