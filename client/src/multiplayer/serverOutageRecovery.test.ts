import { describe, expect, it } from 'vitest';
import { createRecoveryMachine, type RecoveryEffect } from './recoveryMachine';
import { SOCKET_RECONNECT_OPTIONS } from './socketReconnectPolicy';

/**
 * Simulates socket.io's reconnection against a server that is away for `outageS` seconds, using its nominal delays
 * (jitter ignored). Each attempt before the server is back is a `connect_error`; the first attempt after it is a
 * connect. If socket.io runs out of attempts first it reports `reconnect_failed` (also a transport failure).
 */
function runOutage(outageS: number) {
  const effects: RecoveryEffect[] = [];
  const machine = createRecoveryMachine({ scheduler: { schedule: () => undefined, cancel: () => undefined } as never, onLog: () => undefined, onEffect: (e) => effects.push(e) });
  machine.dispatch({ type: 'SET_TARGET_ROOM', roomCode: 'ABCD' });
  machine.dispatch({ type: 'SOCKET_LOST', roomCode: 'ABCD' });
  const { reconnectionAttempts, reconnectionDelay, reconnectionDelayMax } = SOCKET_RECONNECT_OPTIONS;
  let t = 0;
  let reachedServerAt: number | null = null;
  for (let n = 1; n <= reconnectionAttempts; n += 1) {
    t += Math.min(reconnectionDelay * 2 ** (n - 1), reconnectionDelayMax) / 1000;
    if (t >= outageS) {
      reachedServerAt = t;
      machine.dispatch({ type: 'SOCKET_CONNECTED' });
      break;
    }
    machine.dispatch({ type: 'TRANSPORT_FAIL', reason: 'connect_error' });
  }
  if (reachedServerAt === null) machine.dispatch({ type: 'TRANSPORT_FAIL', reason: 'reconnect_failed' });
  return { machine, effects, reachedServerAt };
}

describe('recovery across a server outage', () => {
  it('control: a 10 s outage re-joins the room', () => {
    const { effects } = runOutage(10);
    expect(effects.some((e) => e.type === 'room_join' && e.roomCode === 'ABCD')).toBe(true);
  });

  it.each([90, 180])('a %i s outage still ends with the client re-joining its room', (outageS) => {
    const { machine, effects } = runOutage(outageS);
    expect(machine.getSnapshot().state, 'client gave up before the server came back').not.toBe('failed');
    expect(effects.some((e) => e.type === 'room_join' && e.roomCode === 'ABCD')).toBe(true);
  });

  it('is still bounded: an outage longer than the window ends in failed / manual_only', () => {
    const { machine } = runOutage(10_000);
    expect(machine.getSnapshot().state).toBe('failed');
    expect(machine.getSnapshot().policy).toBe('manual_only');
  });
});
