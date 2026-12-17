import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRecoveryMachine, type RecoveryEffect } from './recoveryMachine';
import { registerMultiplayerConnectionSocketHandlers } from './registerMultiplayerConnectionSocketHandlers';
import { interpretRawSocketEvent, resetSocketEventBusForTests } from './socketEventBus';
import { SOCKET_EVENTS } from './socketEventRegistry';
import type { MultiplayerConnectionScope } from './multiplayerConnectionScope';

/**
 * A graceful server restart (deploy) announces `server:shutdown` and then drops every socket. The client must still
 * rejoin its room once the server is back: rooms are rebuilt from the durable row.
 */
function setup() {
  resetSocketEventBusForTests();
  const effects: RecoveryEffect[] = [];
  const machine = createRecoveryMachine({ scheduler: { schedule: () => undefined, cancel: () => undefined } as never, onLog: () => undefined, onEffect: (e) => effects.push(e) });
  const showToast = vi.fn();
  const scope = { config: { showToast } } as unknown as MultiplayerConnectionScope;
  const unregister = registerMultiplayerConnectionSocketHandlers({
    getScope: () => scope,
    recoveryMachineRef: { current: machine },
    dispatchRecovery: (event) => { machine.dispatch(event); },
    syncMachineToLegacy: () => undefined,
    trySavedRoomAutoJoin: async () => undefined,
    recoverState: () => undefined,
  });
  return { machine, effects, showToast, unregister };
}

describe('server:shutdown then reconnect', () => {
  afterEach(() => resetSocketEventBusForTests());

  it('control: an ordinary drop and reconnect re-joins the room', () => {
    const { machine, effects, unregister } = setup();
    machine.dispatch({ type: 'SET_TARGET_ROOM', roomCode: 'ABCD' });
    machine.dispatch({ type: 'SOCKET_LOST', roomCode: 'ABCD' });
    machine.dispatch({ type: 'SOCKET_CONNECTED' });
    expect(effects.some((e) => e.type === 'room_join' && e.roomCode === 'ABCD')).toBe(true);
    unregister();
  });

  it('still re-joins the room after the server comes back', () => {
    const { machine, effects, unregister } = setup();
    machine.dispatch({ type: 'SET_TARGET_ROOM', roomCode: 'ABCD' });

    interpretRawSocketEvent(SOCKET_EVENTS.SERVER_SHUTDOWN, { reason: 'server_restart', signal: 'SIGTERM' });
    machine.dispatch({ type: 'SOCKET_LOST', roomCode: 'ABCD' }); // the server then drops the socket
    machine.dispatch({ type: 'SOCKET_CONNECTED' }); // and the client reconnects to the restarted server

    expect(effects.some((e) => e.type === 'room_join' && e.roomCode === 'ABCD')).toBe(true);
    expect(machine.getSnapshot().policy).not.toBe('disabled');
    unregister();
  });
});
