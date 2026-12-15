// @vitest-environment jsdom
/** Saved-room auto-join on auth_unavailable (harness adapted from useMultiplayerConnection.joinRecovery.test.tsx). */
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

const ROOM = 'ABCD';
const FROZEN_TOKEN = 'frozen-token';

type FakeSocket = ReturnType<typeof fakeSocket>;
let socketSeq = 0;
function fakeSocket(over: { connected?: boolean; active?: boolean; id?: string } = {}) {
  socketSeq += 1;
  return {
    id: over.id ?? `sock-${socketSeq}`,
    connected: over.connected ?? true,
    active: over.active ?? over.connected ?? true,
    emit: vi.fn(),
    connect: vi.fn(),
    on: vi.fn(),
    off: vi.fn(),
    once: vi.fn(),
    disconnect: vi.fn(),
    removeAllListeners: vi.fn(),
    io: { removeAllListeners: vi.fn() },
  };
}

const ref = <T,>(current: T) => ({ current });

type Ack = { ok: boolean; error?: string; retryAfterMs?: number };
type Opts = { socket?: FakeSocket; token?: string | null; userId?: string | null; refUserId?: string | null };

function setup(opts: Opts = {}) {
  const showToast = vi.fn();
  const socket = opts.socket ?? fakeSocket();
  const acks: Ack[] = [];
  const emitWithAck = vi.fn(async (_s: unknown, event: string, ..._args: unknown[]): Promise<unknown> => {
    if (event !== 'room:join') return { ok: true };
    const next = acks.shift() ?? { ok: true };
    return next;
  });
  const dispatchRef = ref<(e: RecoveryEvent) => RecoveryMachineSnapshot | null>(() => null);
  const socketRef = ref<FakeSocket | null>(socket);
  const authAccessTokenRef = ref<string | null>(opts.token === undefined ? 'tok-0' : opts.token);
  const ui = {
    setSocket: vi.fn(),
    setIsConnecting: vi.fn(),
    setIsConnected: vi.fn(),
    setError: vi.fn(),
    setActionError: vi.fn(),
    setYou: vi.fn(),
    setServerWaking: vi.fn(),
    setRoomRecoveryState: vi.fn(),
    setRoomRecoveryMessage: vi.fn(),
    setIsRecoveringConnection: vi.fn(),
  };
  const setAppMode = vi.fn();
  const setRecoveredTerminalMatchNotice = vi.fn();
  const applyJoinedRoomResponse = vi.fn();

  const buildParams = (props: { token: string | null; userId: string | null; socket: FakeSocket | null }) =>
    ({
      config: {
        serverUrl: 'http://test.invalid',
        emitWithAck,
        showToast,
        lastRoomStorageKey: 'last-room',
        normalizeRoomCode: (v: unknown) => String(v ?? '').trim().toUpperCase(),
      },
      connectionState: {
        appMode: 'home',
        socket: props.socket,
        isConnecting: false,
        authUserId: props.userId,
        authEmail: props.userId ? 'me@example.com' : null,
        authProfileUsername: props.userId ? 'me' : null,
        authAccessToken: props.token,
      },
      sessionRuntime: {
        sessionRef: ref({ phase: 'idle', context: { roomCode: null, intentionalDisconnect: false } }),
        dispatchSession: vi.fn(),
      },
      socketRuntime: { socketRef, connectRef: ref(() => undefined) },
      roomRuntime: { roomIdentityRef: ref({ username: 'me', userId: props.userId, authToken: FROZEN_TOKEN }) },
      reconnectRuntime: {
        reconnectShouldJoinRef: ref(false),
        preventAutoRejoinRef: ref(false),
        reconnectRoomCodeRef: ref<string | null>(null),
        reconnectAttemptCountRef: ref(0),
        rejoinInFlightRef: ref(false),
        reconnectAttemptTimerRef: ref(null),
      },
      joinFlightRuntime: { autoJoinAttemptedRef: ref(false), autoConnectAttemptedRef: ref(false) },
      authRuntime: {
        authProfileRef: ref({ username: 'me' }),
        authUserRef: ref(opts.refUserId !== undefined ? (opts.refUserId ? { id: opts.refUserId } : null) : props.userId ? { id: props.userId } : null),
        multiplayerIdentityUserIdRef: ref(props.userId),
        authAccessTokenRef,
      },
      gameplayRefsRuntime: {},
      recoveryRuntime: {
        applyJoinedRoomResponse,
        clearReconnectAttemptTimer: vi.fn(),
        resyncInFlightRef: ref(false),
        fetchGameState: vi.fn(async () => true),
      },
      roomSocialRuntime: {},
      uiSetters: ui,
      navigationRuntime: { setAppMode },
      roomOperationEpochRef: ref(0),
      recoveryDispatchRef: dispatchRef,
      setRecoveredTerminalMatchNotice,
    }) as unknown as UseMultiplayerConnectionParams;

  const initial = { token: opts.token === undefined ? 'tok-0' : opts.token, userId: opts.userId === undefined ? 'u1' : opts.userId, socket: socket as FakeSocket | null };
  const hook = renderHook((props: typeof initial) => useMultiplayerConnection(buildParams(props)), { initialProps: initial });

  const dispatch = (e: RecoveryEvent) => dispatchRef.current(e);
  const joinCalls = () => emitWithAck.mock.calls.filter((c) => c[1] === 'room:join');
  const h = {
    socket,
    socketRef,
    acks,
    emitWithAck,
    ui,
    setAppMode,
    authAccessTokenRef,
    joinCalls,
    showToast,
    dispatch,
    snap: () => dispatch({ type: 'RESYNC_OK' }) as RecoveryMachineSnapshot, // RESYNC_OK outside `resyncing` is a no-op
    /** The machine as a socket-lost handler would start it: connecting, first retry scheduled. */
    async socketLost() {
      await act(async () => {
        dispatch({ type: 'SOCKET_LOST', roomCode: ROOM });
      });
    },
    async advance(ms: number) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(ms);
      });
    },
    /** Props rerender with a refreshed token, as the auth layer does (ref first, then state). */
    /** Synchronous part of a token refresh; call it inside act(). */
    applyToken(token: string | null, userId: string | null = initial.userId) {
      authAccessTokenRef.current = token;
      hook.rerender({ token, userId, socket });
    },
    async refreshToken(token: string | null, userId: string | null = initial.userId) {
      await act(async () => {
        h.applyToken(token, userId);
      });
    },
    async foreground() {
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    },
  };
  return h;
}


beforeEach(() => {
  vi.useFakeTimers();
  mocks.io.mockReset();
  mocks.io.mockImplementation(() => fakeSocket({ connected: false, active: true }));
  mocks.peekCachedSession.mockReturnValue(null);
  window.localStorage.setItem('last-room', ROOM);
});
afterEach(() => {
  vi.useRealTimers();
  window.localStorage.clear();
});

describe('saved-room auto-join and auth_unavailable', () => {
  it('keeps the saved code, shows no "no longer available" toast and leaves the one-shot flag free', async () => {
    const h = setup();
    h.emitWithAck.mockImplementation(async (_s: unknown, event: string) =>
      event === 'room:join' ? { ok: false, error: 'auth_unavailable', retryAfterMs: 250 } : { ok: true });
    await act(async () => { await mocks.autoJoin.current!(h.socket); });
    expect(h.joinCalls()).toHaveLength(1);
    expect(window.localStorage.getItem('last-room')).toBe(ROOM);
    expect(h.showToast).not.toHaveBeenCalledWith('Saved room is no longer available.', expect.anything());
    // The flag is free, so the next trigger (reconnect/foreground) retries and can succeed.
    h.emitWithAck.mockImplementation(async () => ({ ok: true, roomCode: ROOM, matchmakingMatchId: 'm' }));
    await act(async () => { await mocks.autoJoin.current!(h.socket); });
    expect(h.joinCalls()).toHaveLength(2);
  });
});
