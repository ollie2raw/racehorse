import { describe, expect, it } from 'vitest';
import {
  FOREGROUND_RETRY_MIN_INTERVAL_MS,
  REJOIN_DELAY_MAX_MS,
  pickRejoinAuthToken,
  rejoinDelayMs,
  shouldRejoinOnConnectEffect,
  shouldRetryOnForeground,
  shouldRetryOnTokenRefresh,
} from './joinRecoveryTriggers';
import type { RecoveryState } from './recoveryMachine';

const STATES: RecoveryState[] = ['idle', 'connecting', 'joining', 'resyncing', 'failed'];

describe('shouldRejoinOnConnectEffect', () => {
  const base = { socketConnected: true, machineState: 'connecting' as RecoveryState, targetRoom: 'ABCD' };

  it('is true only for a live socket, machine connecting, with a target room', () => {
    expect(shouldRejoinOnConnectEffect(base)).toBe(true);
    expect(shouldRejoinOnConnectEffect({ ...base, policyDisabled: false })).toBe(true);
  });

  it.each(STATES.filter((s) => s !== 'connecting'))('is false while the machine is %s', (machineState) => {
    expect(shouldRejoinOnConnectEffect({ ...base, machineState })).toBe(false);
  });

  it('is false with the socket down, no target room, or a disabled policy', () => {
    expect(shouldRejoinOnConnectEffect({ ...base, socketConnected: false })).toBe(false);
    expect(shouldRejoinOnConnectEffect({ ...base, targetRoom: null })).toBe(false);
    expect(shouldRejoinOnConnectEffect({ ...base, targetRoom: '' })).toBe(false);
    expect(shouldRejoinOnConnectEffect({ ...base, policyDisabled: true })).toBe(false);
  });
});

describe('shouldRetryOnTokenRefresh', () => {
  const base = {
    prevToken: 'old',
    nextToken: 'new',
    userIdBefore: 'u1',
    userIdAfter: 'u1',
    isGuestIdentity: false,
    socketConnected: true,
    machineState: 'failed' as RecoveryState,
    targetRoom: 'ABCD',
    policy: 'manual_only' as const,
  };

  it.each(['connecting', 'failed'] as RecoveryState[])('retries a changed token, same user, machine %s', (machineState) => {
    expect(shouldRetryOnTokenRefresh({ ...base, machineState })).toBe(true);
  });

  it('retries under the auto policy too', () => {
    expect(shouldRetryOnTokenRefresh({ ...base, policy: 'auto' })).toBe(true);
  });

  it.each(['idle', 'joining', 'resyncing'] as RecoveryState[])('does nothing while the machine is %s', (machineState) => {
    expect(shouldRetryOnTokenRefresh({ ...base, machineState })).toBe(false);
  });

  it('does nothing for an unchanged token, a missing next token, or a first-ever token', () => {
    expect(shouldRetryOnTokenRefresh({ ...base, nextToken: 'old' })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, nextToken: null })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, nextToken: undefined })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, prevToken: null })).toBe(true);
  });

  it('does nothing for a different user or a sign-out', () => {
    expect(shouldRetryOnTokenRefresh({ ...base, userIdAfter: 'u2' })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, userIdAfter: null })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, userIdBefore: null, userIdAfter: 'u1' })).toBe(false);
  });

  it('does nothing for a guest, a down socket, no target room, or a disabled policy', () => {
    expect(shouldRetryOnTokenRefresh({ ...base, isGuestIdentity: true })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, socketConnected: false })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, targetRoom: null })).toBe(false);
    expect(shouldRetryOnTokenRefresh({ ...base, policy: 'disabled' })).toBe(false);
  });
});

describe('shouldRetryOnForeground', () => {
  const base = {
    machineState: 'failed' as RecoveryState,
    targetRoom: 'ABCD',
    policy: 'manual_only' as const,
    intentionalDisconnect: false,
    socketConnected: false,
    socketActive: false,
    nowMs: 100_000,
    lastForegroundRetryAtMs: 0,
  };

  it.each(['failed', 'connecting'] as RecoveryState[])('retries a %s machine whose socket gave up', (machineState) => {
    expect(shouldRetryOnForeground({ ...base, machineState })).toBe(true);
  });

  it('retries an up-but-stuck socket (connected) and an exhausted one (inactive)', () => {
    expect(shouldRetryOnForeground({ ...base, socketConnected: true, socketActive: true })).toBe(true);
    expect(shouldRetryOnForeground({ ...base, socketConnected: false, socketActive: false })).toBe(true);
  });

  it('leaves a socket that socket.io is still retrying (down but active) alone', () => {
    expect(shouldRetryOnForeground({ ...base, socketConnected: false, socketActive: true })).toBe(false);
  });

  it.each(['idle', 'joining', 'resyncing'] as RecoveryState[])('does nothing while the machine is %s', (machineState) => {
    expect(shouldRetryOnForeground({ ...base, machineState })).toBe(false);
  });

  it('does nothing after an intentional disconnect, without a target room, or when disabled', () => {
    expect(shouldRetryOnForeground({ ...base, intentionalDisconnect: true })).toBe(false);
    expect(shouldRetryOnForeground({ ...base, targetRoom: null })).toBe(false);
    expect(shouldRetryOnForeground({ ...base, policy: 'disabled' })).toBe(false);
  });

  it('is rate limited to one retry per FOREGROUND_RETRY_MIN_INTERVAL_MS', () => {
    expect(FOREGROUND_RETRY_MIN_INTERVAL_MS).toBe(5000);
    const last = 50_000;
    expect(shouldRetryOnForeground({ ...base, lastForegroundRetryAtMs: last, nowMs: last + 4999 })).toBe(false);
    expect(shouldRetryOnForeground({ ...base, lastForegroundRetryAtMs: last, nowMs: last })).toBe(false);
    expect(shouldRetryOnForeground({ ...base, lastForegroundRetryAtMs: last, nowMs: last + 5000 })).toBe(true);
  });
});

describe('pickRejoinAuthToken', () => {
  it('prefers the cached session token, then the ref, then the frozen identity token (signed in)', () => {
    const args = { isGuest: false, cachedSessionToken: 'cached', refToken: 'ref', frozenIdentityToken: 'frozen' };
    expect(pickRejoinAuthToken(args)).toBe('cached');
    expect(pickRejoinAuthToken({ ...args, cachedSessionToken: null })).toBe('ref');
    expect(pickRejoinAuthToken({ ...args, cachedSessionToken: undefined, refToken: '' })).toBe('frozen');
    expect(pickRejoinAuthToken({ ...args, cachedSessionToken: null, refToken: null, frozenIdentityToken: null })).toBeNull();
  });

  describe('identity-checked (identityUserId given)', () => {
    const a = { isGuest: false, refToken: 'ref-A', frozenIdentityToken: 'frozen-A', identityUserId: 'A' };

    it('uses a cached/ref token only when its owner is the identity user', () => {
      expect(pickRejoinAuthToken({ ...a, cachedSessionToken: 'cached-A', cachedSessionUserId: 'A', refTokenUserId: 'A' })).toBe('cached-A');
      expect(pickRejoinAuthToken({ ...a, cachedSessionToken: 'cached-B', cachedSessionUserId: 'B', refTokenUserId: 'A' })).toBe('ref-A');
    });

    it('account switch: identity A with B-owned cached and ref tokens keeps the frozen A token', () => {
      const out = pickRejoinAuthToken({ ...a, cachedSessionToken: 'cached-B', cachedSessionUserId: 'B', refToken: 'ref-B', refTokenUserId: 'B' });
      expect(out).toBe('frozen-A');
    });

    it('a missing owner id is a mismatch', () => {
      expect(pickRejoinAuthToken({ ...a, cachedSessionToken: 'cached-A' })).toBe('frozen-A');
      expect(pickRejoinAuthToken({ ...a, cachedSessionToken: 'cached-A', cachedSessionUserId: null, refTokenUserId: undefined })).toBe('frozen-A');
    });

    it('an empty or null identity user keeps the frozen token; undefined keeps the legacy order', () => {
      const t = { isGuest: false, cachedSessionToken: 'c', cachedSessionUserId: 'A', refToken: 'r', refTokenUserId: 'A', frozenIdentityToken: 'f' };
      expect(pickRejoinAuthToken({ ...t, identityUserId: null })).toBe('f');
      expect(pickRejoinAuthToken({ ...t, identityUserId: '' })).toBe('f');
      expect(pickRejoinAuthToken({ ...t, identityUserId: undefined })).toBe('c');
    });

    it('guest ignores the owner logic', () => {
      expect(pickRejoinAuthToken({ ...a, isGuest: true, cachedSessionToken: 'c', cachedSessionUserId: 'A', refTokenUserId: 'A' })).toBe('frozen-A');
    });
  });

  it('always keeps the frozen token for a guest', () => {
    expect(
      pickRejoinAuthToken({ isGuest: true, cachedSessionToken: 'cached', refToken: 'ref', frozenIdentityToken: 'frozen' }),
    ).toBe('frozen');
  });
});

describe('rejoinDelayMs', () => {
  it('uses the larger of backoff and retryAfter', () => {
    expect(rejoinDelayMs({ backoffMs: 2000 })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: undefined })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: null })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: 1000 })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: 7000 })).toBe(7000);
  });

  it('ignores negative or non-finite retryAfter', () => {
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: -5 })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: Number.NaN })).toBe(2000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: Infinity })).toBe(2000);
  });

  it('caps at 30s', () => {
    expect(REJOIN_DELAY_MAX_MS).toBe(30_000);
    expect(rejoinDelayMs({ backoffMs: 2000, retryAfterMs: 600_000 })).toBe(30_000);
    expect(rejoinDelayMs({ backoffMs: 99_000 })).toBe(30_000);
    expect(rejoinDelayMs({ backoffMs: 30_000, retryAfterMs: 30_000 })).toBe(30_000);
  });
});
