// @vitest-environment jsdom
/**
 * A connection host that unmounts while its first handshake is in flight and mounts again must reconnect (docs/CODE_HEALTH_2026-12.md section 12d).
 * `isConnecting` and `socket` live in App-level state, outside the hook, so they survive the unmount: the harness models that with a plain object.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type RecoveryEvent, type RecoveryMachineSnapshot } from './recoveryMachine';
import { useMultiplayerConnection, type UseMultiplayerConnectionParams } from './useMultiplayerConnection';

const mocks = vi.hoisted(() => ({
  io: vi.fn(),
  peekCachedSession: vi.fn(),
  autoJoin: { current: null as null | ((s: unknown) => Promise<void>) },
}));

vi.mock('socket.io-client', () => ({ io: mocks.io }));
vi.mock('../auth/sessionToken', () => ({ peekCachedSession: mocks.peekCachedSession }));
vi.mock('./registerMultiplayerConnectionSocketHandlers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./registerMultiplayerConnectionSocketHandlers')>()),
  registerMultiplayerConnectionSocketHandlers: (o: { trySavedRoomAutoJoin: (s: unknown) => Promise<void> }) => {
    mocks.autoJoin.current = o.trySavedRoomAutoJoin;
    return () => {};
  },
}));
vi.mock('./registerMultiplayerConnectionGameplaySocketHandlers', () => ({
  registerMultiplayerConnectionGameplaySocketHandlers: () => () => {},
}));
vi.mock('./terminalRoomArchiveRecovery', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./terminalRoomArchiveRecovery')>()),
  recoverTerminalMatchArchive: vi.fn(async () => ({ status: 'absent' })),
}));


const FROZEN_TOKEN = 'frozen-token';
type FakeSocket = ReturnType<typeof fakeSocket>;
let socketSeq = 0;
function fakeSocket(over: { connected?: boolean; active?: boolean } = {}) {
  socketSeq += 1;
  return {
    id: `sock-${socketSeq}`,
    connected: over.connected ?? false,
    active: over.active ?? true,
    emit: vi.fn(), connect: vi.fn(), on: vi.fn(), off: vi.fn(), once: vi.fn(), disconnect: vi.fn(),
    removeAllListeners: vi.fn(), io: { removeAllListeners: vi.fn() },
  };
}
const ref = <T,>(current: T) => ({ current });

/** App-level state, which outlives the connection host (see App.tsx / useSocketConnectionState). */
function makeApp(opts: { intentionalDisconnect?: boolean } = {}) {
  const app = { socket: null as FakeSocket | null, isConnecting: false, isConnected: false };
  const ui = {
    setSocket: vi.fn((v: FakeSocket | null | ((c: FakeSocket | null) => FakeSocket | null)) => { app.socket = typeof v === 'function' ? v(app.socket) : v; }),
    setIsConnecting: vi.fn((v: boolean) => { app.isConnecting = v; }),
    setIsConnected: vi.fn((v: boolean) => { app.isConnected = v; }),
    setError: vi.fn(), setActionError: vi.fn(), setYou: vi.fn(), setServerWaking: vi.fn(), setRoomRecoveryState: vi.fn(),
    setRoomRecoveryMessage: vi.fn(), setIsRecoveringConnection: vi.fn(),
  };
  const params = () => ({
    config: {
      serverUrl: 'http://test.invalid',
      emitWithAck: vi.fn(async () => ({ ok: true })),
      showToast: vi.fn(),
      lastRoomStorageKey: 'last-room',
      normalizeRoomCode: (v: unknown) => String(v ?? '').trim().toUpperCase(),
    },
    connectionState: {
      appMode: 'home', socket: app.socket, isConnecting: app.isConnecting,
      authUserId: 'u1', authEmail: 'me@example.com', authProfileUsername: 'me', authAccessToken: 'tok-0',
    },
    sessionRuntime: { sessionRef: ref({ phase: 'idle', context: { roomCode: null, intentionalDisconnect: opts.intentionalDisconnect ?? false } }), dispatchSession: vi.fn() },
    socketRuntime: { socketRef: ref<FakeSocket | null>(app.socket), connectRef: ref(() => undefined) },
    roomRuntime: { roomIdentityRef: ref({ username: 'me', userId: 'u1', authToken: FROZEN_TOKEN }) },
    reconnectRuntime: {
      reconnectShouldJoinRef: ref(false), preventAutoRejoinRef: ref(false), reconnectRoomCodeRef: ref<string | null>(null),
      reconnectAttemptCountRef: ref(0), rejoinInFlightRef: ref(false), reconnectAttemptTimerRef: ref(null),
    },
    joinFlightRuntime: { autoJoinAttemptedRef: ref(false), autoConnectAttemptedRef: ref(false) },
    authRuntime: {
      authProfileRef: ref({ username: 'me' }), authUserRef: ref({ id: 'u1' }), multiplayerIdentityUserIdRef: ref('u1'), authAccessTokenRef: ref('tok-0'),
    },
    gameplayRefsRuntime: {},
    recoveryRuntime: { applyJoinedRoomResponse: vi.fn(), clearReconnectAttemptTimer: vi.fn(), resyncInFlightRef: ref(false), fetchGameState: vi.fn(async () => true) },
    roomSocialRuntime: {},
    uiSetters: ui,
    navigationRuntime: { setAppMode: vi.fn() },
    roomOperationEpochRef: ref(0),
    recoveryDispatchRef: ref<(e: RecoveryEvent) => RecoveryMachineSnapshot | null>(() => null),
    setRecoveredTerminalMatchNotice: vi.fn(),
  }) as unknown as UseMultiplayerConnectionParams;
  /** Mount a connection host the way a route change does: a new hook instance reading the current app state. */
  const mountHost = () => renderHook(() => useMultiplayerConnection(params()));
  return { app, ui, mountHost };
}

beforeEach(() => {
  mocks.io.mockReset();
  mocks.io.mockImplementation(() => fakeSocket());
  mocks.peekCachedSession.mockReturnValue(null);
});
afterEach(() => { window.localStorage.clear(); });

describe('connection host unmounted during the first handshake', () => {
  it('reconnects when a new host mounts (the stale "connecting" flag no longer blocks it)', async () => {
    const { app, mountHost } = makeApp();
    const first = mountHost();
    await act(async () => { first.rerender(); });
    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(app.isConnecting).toBe(true); // the handshake is in flight
    first.unmount(); // the route changed: cleanup drops the socket's listeners and disconnects it
    expect(app.socket).toBeNull();
    const second = mountHost();
    await act(async () => { second.rerender(); });
    expect(mocks.io).toHaveBeenCalledTimes(2);
    expect(app.socket).not.toBeNull();
  });

  it('"Retry now" (connect) is not blocked by a flag with no socket behind it', async () => {
    // The automatic connect is off (the player left a room on purpose), so only the Retry button can start a connection.
    const { app, mountHost } = makeApp({ intentionalDisconnect: true });
    app.isConnecting = true; // left over from a host that unmounted mid-handshake
    app.socket = null;
    const host = mountHost();
    await act(async () => { host.rerender(); });
    expect(mocks.io).toHaveBeenCalledTimes(0);
    await act(async () => { host.result.current.connect(); });
    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(app.socket).not.toBeNull();
  });

  it('a handshake that really is in flight is still not duplicated', async () => {
    const { app, mountHost } = makeApp();
    const host = mountHost();
    await act(async () => { host.rerender(); });
    expect(mocks.io).toHaveBeenCalledTimes(1);
    await act(async () => { host.result.current.connect(); host.result.current.connect(); });
    expect(mocks.io).toHaveBeenCalledTimes(1);
    expect(app.isConnecting).toBe(true);
  });
});
