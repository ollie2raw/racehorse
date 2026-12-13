import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  decideBlockedRetry,
  decideMatchJoinOutcome,
  emitMatchmakingRoomJoinWithRecovery,
  MATCHMAKING_JOIN_FAILED_MESSAGE,
} from './matchmakingRoomJoin';
import type { RoomJoinIdentity } from './roomTransport';

const identity = { username: 'u', userId: 'id', authToken: 't' } as unknown as RoomJoinIdentity;

afterEach(() => vi.useRealTimers());

describe('emitMatchmakingRoomJoinWithRecovery adversarial', () => {
  it('a synchronous ack settles once and leaves no timer behind', async () => {
    vi.useFakeTimers();
    const emit = vi.fn((...a: unknown[]) => (a[3] as (r: unknown) => void)({ ok: true, roomCode: 'R' }));
    const r = emitMatchmakingRoomJoinWithRecovery({ socket: { connected: true, emit }, roomCode: ' r ', identity });
    await expect(r.promise).resolves.toEqual({ ok: true, roomCode: 'R' });
    expect(emit.mock.calls[0][1]).toBe('R');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('maxAttempts 1 fails after a single timeout without a second emit', async () => {
    vi.useFakeTimers();
    const emit = vi.fn();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket: { connected: true, emit }, roomCode: 'R', identity, ackTimeoutMs: 10, maxAttempts: 1 });
    vi.advanceTimersByTime(50);
    await expect(r.promise).resolves.toEqual({ ok: false, error: MATCHMAKING_JOIN_FAILED_MESSAGE });
    expect(emit).toHaveBeenCalledTimes(1);
  });

  it('a null ack from the server becomes a failed (not ok) result', async () => {
    vi.useFakeTimers();
    const emit = vi.fn((...a: unknown[]) => (a[3] as (r: unknown) => void)(undefined));
    const r = emitMatchmakingRoomJoinWithRecovery({ socket: { connected: true, emit }, roomCode: 'R', identity });
    const resp = await r.promise;
    expect(resp.ok).toBeFalsy();
    expect(decideMatchJoinOutcome(resp, false)).toBe('show-failed');
  });

  it('cancel after the first timeout fired still prevents the final failure and further emits', async () => {
    vi.useFakeTimers();
    const emit = vi.fn();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket: { connected: true, emit }, roomCode: 'R', identity, ackTimeoutMs: 100, maxAttempts: 3 });
    vi.advanceTimersByTime(100);
    expect(emit).toHaveBeenCalledTimes(2);
    r.cancel();
    vi.advanceTimersByTime(10_000);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('seated-ignore never applies to an ok ack, and offline retry is reported', () => {
    expect(decideMatchJoinOutcome({ ok: true }, true)).toBe('apply');
    expect(decideBlockedRetry(false)).toBe('offline');
  });
});
