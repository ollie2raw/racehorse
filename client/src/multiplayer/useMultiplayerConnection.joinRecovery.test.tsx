// @vitest-environment jsdom
/**
 * Hook-level regression coverage for join recovery with the transport UP (PR #563 follow-up): a join rejected for a
 * stale token / rate limit must be re-driven, a refreshed token or a foreground event must un-stick a failed
 * recovery, duplicate triggers must not double-emit, and terminal acks must never be retried.
 *
 * Boundary mocks: socket.io-client `io`, the two socket-handler registrars (no real socket events; we drive the
 * recovery machine through `recoveryDispatchRef`, exactly as those handlers do), the archive recovery fetch, and the
 * session-token cache. The REAL recovery machine, joinRecoveryTriggers, handleTerminalJoinFailure and the hook run.
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isTerminalJoinError, MAX_TRANSPORT_RECOVERY_ATTEMPTS, recoveryBackoffMs, type RecoveryEvent, type RecoveryMachineSnapshot } from './recoveryMachine';
import { useMultiplayerConnection, type UseMultiplayerConnectionParams } from './useMultiplayerConnection';

const mocks = vi.hoisted(() => ({
  io: vi.fn(),
  peekCachedSession: vi.fn(),
}));

vi.mock('socket.io-client', () => ({ io: mocks.io }));
vi.mock('../auth/sessionToken', () => ({ peekCachedSession: mocks.peekCachedSession }));
vi.mock('./registerMultiplayerConnectionSocketHandlers', () => ({
  registerMultiplayerConnectionSocketHandlers: () => () => {},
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
type Deferred = { promise: Promise<Ack>; resolve: (a: Ack) => void };
function deferred(): Deferred {
  let resolve!: (a: Ack) => void;
  const promise = new Promise<Ack>((r) => (resolve = r));
  return { promise, resolve };
}

type Opts = { socket?: FakeSocket; token?: string | null; userId?: string | null; refUserId?: string | null };

function setup(opts: Opts = {}) {
  const socket = opts.socket ?? fakeSocket();
  const acks: Array<Ack | Deferred> = [];
  const emitWithAck = vi.fn(async (_s: unknown, event: string, ..._args: unknown[]): Promise<unknown> => {
    if (event !== 'room:join') return { ok: true };
    const next = acks.shift() ?? { ok: true };
    return 'promise' in next ? next.promise : next;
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
        showToast: vi.fn(),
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
    async exhaustToFailed() {
      for (let i = 0; i < 5; i += 1) acks.push({ ok: false, error: 'rate_limited' });
      await h.socketLost();
      await h.advance(recoveryBackoffMs(1));
      for (let attempt = 2; attempt <= 5; attempt += 1) await h.advance(recoveryBackoffMs(attempt));
      expect(h.snap().state).toBe('failed');
      expect(joinCalls()).toHaveLength(5);
    },
  };
  return h;
}

let current: ReturnType<typeof setup> | null = null;
const make = (opts?: Opts) => (current = setup(opts));

function setVisibility(value: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { value, configurable: true });
}

beforeEach(() => {
  vi.useFakeTimers();
  setVisibility('visible');
  mocks.io.mockReset();
  mocks.io.mockImplementation(() => fakeSocket({ connected: false, active: true }));
  mocks.peekCachedSession.mockReset();
  mocks.peekCachedSession.mockReturnValue(null);
});

afterEach(() => {
  // Invariant for every scenario: recovery re-joins; it never creates a room.
  if (current) {
    expect(current.emitWithAck.mock.calls.filter((c) => c[1] === 'room:create')).toHaveLength(0);
    expect(current.socket.emit.mock.calls.filter((c) => c[0] === 'room:create')).toHaveLength(0);
  }
  current = null;
  vi.useRealTimers();
  Reflect.deleteProperty(document, 'visibilityState');
});

describe('useMultiplayerConnection join recovery (transport up)', () => {
  it.each([
    ['stale token / room full', { ok: false, error: 'Room is full (v1 supports 2 players).' }],
    ['guest reconnect denied', { ok: false, error: 'guest_reconnect_denied' }],
  ])('re-runs the join after a %s rejection with the SAME room and the FRESH token', async (_name, rejection) => {
    const h = make();
    mocks.peekCachedSession.mockReturnValue({ token: 'fresh-1', userId: 'u1' });
    h.acks.push(rejection);
    await h.socketLost();
    await h.advance(recoveryBackoffMs(1));

    expect(h.joinCalls()).toHaveLength(1);
    expect(h.joinCalls()[0].slice(2)).toEqual([ROOM, expect.objectContaining({ authToken: 'fresh-1', userId: 'u1' })]);
    expect(h.snap()).toMatchObject({ state: 'connecting', attempt: 2, targetRoom: ROOM });

    // The session refreshed in the meantime; the retry must not replay the frozen / first token.
    mocks.peekCachedSession.mockReturnValue({ token: 'fresh-2', userId: 'u1' });
    await h.advance(recoveryBackoffMs(2) - 1);
    expect(h.joinCalls()).toHaveLength(1);
    await h.advance(1);

    expect(h.joinCalls()).toHaveLength(2);
    const [, , code, identity] = h.joinCalls()[1];
    expect(code).toBe(ROOM);
    expect(identity).toMatchObject({ authToken: 'fresh-2', userId: 'u1', username: 'me' });
    expect(h.joinCalls().some((c) => (c[3] as { authToken: string }).authToken === FROZEN_TOKEN)).toBe(false);
    expect(h.snap().state).toBe('idle'); // second ack ok => ROOM_JOIN_OK
  });

  it('treats a rate_limited ack as transient: not terminal, retried once after the backoff', async () => {
    const h = make();
    h.acks.push({ ok: false, error: 'rate_limited', retryAfterMs: 1000 });
    await h.socketLost();
    await h.advance(recoveryBackoffMs(1));
    expect(h.joinCalls()).toHaveLength(1);
    expect(h.snap()).toMatchObject({ state: 'connecting', policy: 'auto', targetRoom: ROOM });
    expect(h.setAppMode).not.toHaveBeenCalled(); // terminal handling would navigate

    await h.advance(recoveryBackoffMs(2));
    expect(h.joinCalls()).toHaveLength(2);
    expect(h.joinCalls().map((c) => c[2])).toEqual([ROOM, ROOM]);
  });

  it('caps a rejecting server at five joins, then waits for the user (no retry storm)', async () => {
    const h = make();
    await h.exhaustToFailed();
    await h.advance(120_000);
    expect(h.joinCalls()).toHaveLength(5);
    expect(h.snap()).toMatchObject({ state: 'failed', policy: 'manual_only', targetRoom: ROOM });
  });

  describe('token refresh while connected', () => {
    it('failed machine: a refreshed token for the same user triggers exactly one new join carrying it', async () => {
      const h = make();
      await h.exhaustToFailed();
      await h.refreshToken('tok-new');
      await h.advance(0);
      expect(h.joinCalls()).toHaveLength(6);
      const [, , code, identity] = h.joinCalls()[5];
      expect(code).toBe(ROOM);
      expect(identity).toMatchObject({ authToken: 'tok-new', userId: 'u1' });
      await h.advance(60_000);
      expect(h.joinCalls()).toHaveLength(6);
    });

    it('connecting machine: the refreshed token joins immediately instead of waiting for the backoff', async () => {
      const h = make();
      await h.socketLost();
      expect(h.joinCalls()).toHaveLength(0);
      await h.refreshToken('tok-new');
      expect(h.joinCalls()).toHaveLength(1);
      expect(h.joinCalls()[0][3]).toMatchObject({ authToken: 'tok-new' });
      await h.advance(60_000); // the old scheduled retry was cancelled
      expect(h.joinCalls()).toHaveLength(1);
    });

    it.each([
      ['a different user', 'tok-other', 'u2'],
      ['a sign-out', null, null],
    ])('does nothing for %s', async (_name, token, userId) => {
      const h = make();
      await h.exhaustToFailed();
      await h.refreshToken(token, userId);
      await h.advance(60_000);
      expect(h.joinCalls()).toHaveLength(5);
      expect(h.snap().state).toBe('failed');
    });

    it('does nothing when the token is unchanged or the machine is idle', async () => {
      const h = make();
      await h.refreshToken('tok-0');
      await h.refreshToken('tok-1'); // idle machine, no target room
      expect(h.joinCalls()).toHaveLength(0);
    });
  });

  describe('foreground recovery after the transport gave up', () => {
    const exhaustedSocket = () => fakeSocket({ connected: false, active: false });

    it.each(['connecting', 'failed'] as const)(
      'machine %s: a foreground event builds a fresh connection and the join then happens exactly once',
      async (state) => {
        const stale = exhaustedSocket();
        const h = make({ socket: stale });
        await h.socketLost();
        if (state === 'failed') {
          // reconnect exhaustion: socket.io gave up and the machine ran out of transport attempts
          for (let i = 0; i < MAX_TRANSPORT_RECOVERY_ATTEMPTS; i += 1) await act(async () => void h.dispatch({ type: 'TRANSPORT_FAIL', reason: 'down' }));
          expect(h.snap().state).toBe('failed');
        } else {
          expect(h.snap().state).toBe('connecting');
        }

        await h.foreground();
        expect(mocks.io).toHaveBeenCalledTimes(1);
        expect(stale.disconnect).toHaveBeenCalledTimes(1);
        expect(h.ui.setSocket).toHaveBeenCalledWith(mocks.io.mock.results[0].value);
        expect(h.joinCalls()).toHaveLength(0); // no join until the new transport is up
        expect(h.snap()).toMatchObject({ state: 'connecting', manualRetry: true, attempt: 1, targetRoom: ROOM });

        // The new socket connects (what the connect handler does): SOCKET_CONNECTED, twice for good measure.
        const fresh = mocks.io.mock.results[0].value as FakeSocket;
        fresh.connected = true;
        h.socketRef.current = fresh;
        await act(async () => {
          h.dispatch({ type: 'SOCKET_CONNECTED' });
          h.dispatch({ type: 'SOCKET_CONNECTED' });
        });
        expect(h.joinCalls()).toHaveLength(1);
        expect(h.joinCalls()[0][2]).toBe(ROOM);
      },
    );

    it('is rate limited: a second foreground event inside 5s does nothing, one after 5s retries again', async () => {
      const h = make({ socket: exhaustedSocket() });
      await h.socketLost();
      await h.foreground();
      expect(mocks.io).toHaveBeenCalledTimes(1);
      await h.advance(4900);
      await h.foreground();
      expect(mocks.io).toHaveBeenCalledTimes(1);
      await h.advance(200);
      await h.foreground();
      expect(mocks.io).toHaveBeenCalledTimes(2);
    });

    it('leaves a socket that socket.io is still retrying (down but active) alone', async () => {
      const h = make({ socket: fakeSocket({ connected: false, active: true }) });
      await h.socketLost();
      await h.foreground();
      expect(mocks.io).not.toHaveBeenCalled();
      expect(h.joinCalls()).toHaveLength(0);
    });

    it('ignores the event while the tab is hidden', async () => {
      const h = make({ socket: exhaustedSocket() });
      await h.socketLost();
      setVisibility('hidden');
      await h.foreground();
      expect(mocks.io).not.toHaveBeenCalled();
    });
  });

  describe('account switch', () => {
    it('never sends the first account\'s userId with another account\'s cached or ref token', async () => {
      const h = make({ refUserId: 'u2' }); // roomIdentity: u1 + frozen token; the live auth ref already belongs to u2
      mocks.peekCachedSession.mockReturnValue({ token: 'token-of-B', userId: 'u2' });
      h.acks.push({ ok: false, error: 'rate_limited' });
      await h.socketLost();
      await h.advance(recoveryBackoffMs(1));
      await h.advance(recoveryBackoffMs(2));
      expect(h.joinCalls()).toHaveLength(2);
      for (const c of h.joinCalls()) {
        const identity = c[3] as { userId: string; authToken: string };
        expect(identity.userId).toBe('u1');
        expect(identity.authToken).toBe(FROZEN_TOKEN);
        expect(identity.authToken).not.toBe('token-of-B');
      }
    });
  });

  describe('single flight per socket', () => {
    it('a reconnect (different socket id) is not dropped while a join is pending on the old socket', async () => {
      const h = make();
      const pending = deferred();
      h.acks.push(pending);
      await h.socketLost();
      await h.advance(recoveryBackoffMs(1));
      expect(h.joinCalls()).toHaveLength(1);

      const socket2 = fakeSocket({ connected: true });
      h.socketRef.current = socket2;
      await act(async () => {
        h.dispatch({ type: 'USER_RETRY' }); // connect effect on the live socket2 => SOCKET_CONNECTED => room_join
      });
      expect(h.joinCalls()).toHaveLength(2);
      expect(h.joinCalls()[1][0]).toBe(socket2);
      await act(async () => pending.resolve({ ok: false, error: 'rate_limited' }));
    });

    it('a same-socket double trigger emits once and becomes a non-terminal join_in_flight TRANSIENT with a backoff', async () => {
      expect(isTerminalJoinError('join_in_flight')).toBe(false);
      const h = make();
      const pending = deferred();
      h.acks.push(pending);
      await h.socketLost();
      await h.advance(recoveryBackoffMs(1));
      expect(h.joinCalls()).toHaveLength(1);

      await act(async () => {
        h.dispatch({ type: 'MANUAL_JOIN', roomCode: ROOM }); // a second room_join effect on the same socket
      });
      expect(h.joinCalls()).toHaveLength(1);
      expect(h.snap()).toMatchObject({ state: 'connecting', targetRoom: ROOM });
      // the machine armed a retry rather than sitting in 'joining' with no timer
      await act(async () => pending.resolve({ ok: true }));
      await h.advance(recoveryBackoffMs(5));
      expect(h.joinCalls().length).toBeGreaterThanOrEqual(1);
      expect(h.joinCalls().length).toBeLessThanOrEqual(2);
    });
  });

  describe('duplicate prevention and terminal acks', () => {
    it('retry timer + token refresh + foreground inside one act emit ONE room:join while one is in flight', async () => {
      const h = make();
      const pending = deferred();
      h.acks.push(pending);
      await h.socketLost();
      await h.advance(recoveryBackoffMs(1));
      expect(h.joinCalls()).toHaveLength(1); // in flight, unanswered

      await act(async () => {
        // each trigger re-enters connecting then joining; none may start a second room:join
        h.dispatch({ type: 'TRANSPORT_FAIL', reason: 'ack timeout' });
        h.applyToken('tok-new');
        h.dispatch({ type: 'TRANSPORT_FAIL', reason: 'ack timeout' });
        document.dispatchEvent(new Event('visibilitychange'));
        h.dispatch({ type: 'TRANSPORT_FAIL', reason: 'ack timeout' });
        await vi.advanceTimersByTimeAsync(recoveryBackoffMs(2));
      });
      expect(h.joinCalls()).toHaveLength(1);

      // Once the original ack lands the guard is released: a later retry joins again.
      await act(async () => {
        pending.resolve({ ok: false, error: 'rate_limited' });
      });
      await h.refreshToken('tok-newer');
      await h.advance(recoveryBackoffMs(5));
      expect(h.joinCalls().length).toBeGreaterThanOrEqual(2);
    });

    it.each(['match_abandoned', 'match_completed', 'Room not found.'])(
      'a %j ack is never retried, even after a minute, a token refresh and a foreground event',
      async (error) => {
        const h = make();
        h.acks.push({ ok: false, error });
        await h.socketLost();
        await h.advance(recoveryBackoffMs(1));
        expect(h.joinCalls()).toHaveLength(1);
        expect(h.snap().state).toBe('idle'); // policy is disabled (completed) or the episode closed (terminal): nothing re-arms it

        await h.advance(60_000);
        await h.refreshToken('tok-new');
        await h.foreground();
        await h.advance(60_000);
        expect(h.joinCalls()).toHaveLength(1);
        expect(mocks.io).not.toHaveBeenCalled();
      },
    );
  });
});
