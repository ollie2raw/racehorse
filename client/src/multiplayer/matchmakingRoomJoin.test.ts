// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import {
  canAttemptMatchmakingRoomJoin,
  emitMatchmakingRoomJoin,
  decideBlockedRetry,
  decideMatchJoinOutcome,
  emitMatchmakingRoomJoinWithRecovery,
  MATCHMAKING_JOIN_FAILED_MESSAGE,
  handleMatchmakingRoomJoinAck,
} from './matchmakingRoomJoin';
import type { RoomJoinIdentity } from './roomTransport';

const identity: RoomJoinIdentity = {
  username: 'Player',
  userId: 'user-1',
  authToken: 'token-1',
};

describe('canAttemptMatchmakingRoomJoin', () => {
  it('does not attempt join when socket is not connected', () => {
    expect(
      canAttemptMatchmakingRoomJoin({
        socket: { connected: false, emit: vi.fn() },
        roomCode: 'ROOM1',
        currentJoinedRoom: null,
      }),
    ).toBe(false);
  });

  it('does not attempt join when already in the target room', () => {
    expect(
      canAttemptMatchmakingRoomJoin({
        socket: { connected: true, emit: vi.fn() },
        roomCode: 'room1',
        currentJoinedRoom: 'ROOM1',
      }),
    ).toBe(false);
  });
});

describe('emitMatchmakingRoomJoin', () => {
  it('resolves with the room:join ack response', async () => {
    const emit = vi.fn((...args: unknown[]) => {
      const ack = args[3] as ((resp: unknown) => void) | undefined;
      ack?.({ ok: true, roomCode: 'ROOM1' });
    });

    await expect(
      emitMatchmakingRoomJoin({
        socket: { connected: true, emit },
        roomCode: ' room1 ',
        identity,
      }),
    ).resolves.toEqual({ ok: true, roomCode: 'ROOM1' });

    expect(emit).toHaveBeenCalledWith('room:join', 'ROOM1', identity, expect.any(Function));
  });
});

describe('handleMatchmakingRoomJoinAck', () => {
  it('applies joined-room response on successful ack', () => {
    const applyJoinedRoomResponse = vi.fn();
    const showToast = vi.fn();

    handleMatchmakingRoomJoinAck(
      { ok: true, roomCode: 'ROOM1' },
      { applyJoinedRoomResponse, showToast },
    );

    expect(applyJoinedRoomResponse).toHaveBeenCalledWith({ ok: true, roomCode: 'ROOM1' });
    expect(showToast).not.toHaveBeenCalled();
  });

  it('shows toast and skips apply on failed ack', () => {
    const applyJoinedRoomResponse = vi.fn();
    const showToast = vi.fn();

    handleMatchmakingRoomJoinAck(
      { ok: false, error: 'Room full' },
      { applyJoinedRoomResponse, showToast },
    );

    expect(showToast).toHaveBeenCalledTimes(1);
    const [message, ms] = showToast.mock.calls[0];
    expect(message).not.toBe('Room full');
    expect(message).toMatch(/search again/i);
    expect(ms).toBeGreaterThanOrEqual(3000);
    expect(applyJoinedRoomResponse).not.toHaveBeenCalled();
  });

  it('a failed ack with no code still gives the player a next step', () => {
    const showToast = vi.fn();
    handleMatchmakingRoomJoinAck({ ok: false }, { applyJoinedRoomResponse: vi.fn(), showToast });
    expect(showToast.mock.calls[0][0]).toMatch(/search again/i);
  });
});
describe('emitMatchmakingRoomJoinWithRecovery', () => {
  const setup = () => {
    const acks: Array<(resp: unknown) => void> = [];
    const emit = vi.fn((...args: unknown[]) => {
      acks.push(args[3] as (resp: unknown) => void);
    });
    return { acks, emit, socket: { connected: true, emit } };
  };

  it('retries once after the ack timeout and resolves with the retry ack', async () => {
    vi.useFakeTimers();
    const { acks, emit, socket } = setup();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket, roomCode: 'room1', identity, ackTimeoutMs: 1000, maxAttempts: 2 });
    expect(emit).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(1000);
    expect(emit).toHaveBeenCalledTimes(2);
    acks[1]({ ok: true, roomCode: 'ROOM1' });
    await expect(r.promise).resolves.toEqual({ ok: true, roomCode: 'ROOM1' });
    vi.useRealTimers();
  });

  it('resolves a plain failed ack after every attempt times out', async () => {
    vi.useFakeTimers();
    const { emit, socket } = setup();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket, roomCode: 'ROOM1', identity, ackTimeoutMs: 1000, maxAttempts: 2 });
    vi.advanceTimersByTime(2000);
    await expect(r.promise).resolves.toEqual({ ok: false, error: MATCHMAKING_JOIN_FAILED_MESSAGE });
    expect(emit).toHaveBeenCalledTimes(2);
    expect(MATCHMAKING_JOIN_FAILED_MESSAGE).not.toMatch(/timed out|_/);
    vi.useRealTimers();
  });

  it('ignores a stale ack from a timed-out attempt', async () => {
    vi.useFakeTimers();
    const { acks, socket } = setup();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket, roomCode: 'ROOM1', identity, ackTimeoutMs: 1000, maxAttempts: 2 });
    vi.advanceTimersByTime(1000);
    acks[0]({ ok: true, roomCode: 'STALE' });
    acks[1]({ ok: false, error: 'Room full' });
    await expect(r.promise).resolves.toEqual({ ok: false, error: 'Room full' });
    vi.useRealTimers();
  });

  it('cancel stops retries and drops late acks', async () => {
    vi.useFakeTimers();
    const { acks, emit, socket } = setup();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket, roomCode: 'ROOM1', identity, ackTimeoutMs: 1000, maxAttempts: 2 });
    const settled = vi.fn();
    void r.promise.then(settled);
    r.cancel();
    vi.advanceTimersByTime(5000);
    acks[0]({ ok: true });
    await Promise.resolve();
    expect(emit).toHaveBeenCalledTimes(1);
    expect(settled).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });

  it('a live ok:false ack settles immediately: no retry, no leaked timer, duplicate ack ignored', async () => {
    vi.useFakeTimers();
    const { acks, emit, socket } = setup();
    const r = emitMatchmakingRoomJoinWithRecovery({ socket, roomCode: 'ROOM1', identity, ackTimeoutMs: 1000, maxAttempts: 2 });
    acks[0]({ ok: false, error: 'Room full' });
    acks[0]({ ok: true, roomCode: 'ROOM1' });
    vi.advanceTimersByTime(5000);
    await expect(r.promise).resolves.toEqual({ ok: false, error: 'Room full' });
    expect(emit).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    vi.useRealTimers();
  });
});

describe('decideMatchJoinOutcome / decideBlockedRetry', () => {
  it('applies a live ok ack', () => {
    expect(decideMatchJoinOutcome({ ok: true, roomCode: 'ROOM1' }, false)).toBe('apply');
    expect(decideMatchJoinOutcome({ ok: true }, true)).toBe('apply');
  });
  it('shows the failed overlay for a failed or missing ack when not seated', () => {
    expect(decideMatchJoinOutcome({ ok: false, error: 'Room full' }, false)).toBe('show-failed');
    expect(decideMatchJoinOutcome(undefined, false)).toBe('show-failed');
  });
  it('ignores a failed ack when already seated in the room (never "no longer available")', () => {
    expect(decideMatchJoinOutcome({ ok: false, error: 'room_not_found' }, true)).toBe('ignore');
  });
  it('a blocked retry dismisses when connected and reports offline otherwise', () => {
    expect(decideBlockedRetry(true)).toBe('dismiss');
    expect(decideBlockedRetry(false)).toBe('offline');
  });
});
