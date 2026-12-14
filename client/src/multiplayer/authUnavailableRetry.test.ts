import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelPresenceIdentifyRetry, sendPresenceIdentify } from './authUnavailableRetry';

const UNAVAILABLE = { ok: false, error: 'auth_unavailable', code: 'auth_unavailable', retryable: true, retryAfterMs: 1000 };
const current = { userId: 'u1', username: 'me', authToken: 'tok-now' };

function setup(responses: unknown[]) {
  const socket = { connected: true };
  const emit = vi.fn(async (..._a: unknown[]) => responses.shift() ?? { ok: true });
  const send = (payload: unknown = { userId: 'u1', authToken: 'tok-old' }, getCurrent = () => current as typeof current | null) =>
    sendPresenceIdentify(socket, payload, emit as never, getCurrent);
  return { socket, emit, send };
}

beforeEach(() => { vi.useFakeTimers(); vi.spyOn(Math, 'random').mockReturnValue(0); });
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('presence identify retry', () => {
  it('retries after the delay with the CURRENT token, then stops on success', async () => {
    const { emit, send } = setup([UNAVAILABLE, { ok: true }]);
    send();
    await vi.advanceTimersByTimeAsync(0);
    expect(emit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(999);
    expect(emit).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls[1]![2]).toEqual(current);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(emit).toHaveBeenCalledTimes(2);
  });

  it('is bounded at 3 retries', async () => {
    const { emit, send } = setup(Array(10).fill(UNAVAILABLE));
    send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(emit).toHaveBeenCalledTimes(4);
  });

  it('is cancelled by disconnect (cancel and socket.connected=false)', async () => {
    const a = setup([UNAVAILABLE]);
    a.send();
    await vi.advanceTimersByTimeAsync(0);
    cancelPresenceIdentifyRetry(a.socket);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.emit).toHaveBeenCalledTimes(1);

    const b = setup([UNAVAILABLE]);
    b.send();
    await vi.advanceTimersByTimeAsync(0);
    b.socket.connected = false;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.emit).toHaveBeenCalledTimes(1);
  });

  it('is cancelled by a newer identify (token rotation); only the newer one continues', async () => {
    const { emit, send } = setup([UNAVAILABLE, { ok: true }]);
    send({ authToken: 'old' });
    await vi.advanceTimersByTimeAsync(0);
    send({ authToken: 'newer' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(emit).toHaveBeenCalledTimes(2);
    expect(emit.mock.calls[1]![2]).toEqual({ authToken: 'newer' });
  });

  it('does not retry other failures, and does not retry once signed out (no downgrade)', async () => {
    const a = setup([{ ok: false, error: 'rate_limited' }]);
    a.send();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(a.emit).toHaveBeenCalledTimes(1);

    const b = setup([UNAVAILABLE]);
    b.send(undefined, () => null);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(b.emit).toHaveBeenCalledTimes(1);
  });
});
