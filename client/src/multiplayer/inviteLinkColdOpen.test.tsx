// @vitest-environment jsdom
/**
 * Cold-open invite link (?room=CODE). The link is consumed by an effect that needs a CONNECTED socket. A socket that is
 * created first and connects a moment later is the normal case, so the join must happen once it connects (not only if it
 * happened to be connected on the first render), and a visitor with no socket at all (a guest on Home) must get one.
 */
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMultiplayerRoomActions } from './useMultiplayerRoomActions';
import type { FriendInvitePayload } from './friendChallenge';

type Channels = { messages: string[] };

function ref<T>(current: T) {
  return { current };
}

function makeSource(opts: {
  ack: unknown;
  roomCode?: string;
  friendInvite: FriendInvitePayload | null;
  setFriendInvite: (v: unknown) => void;
  channels: Channels;
}) {
  const push = (v: unknown) => {
    if (typeof v === 'string' && v) opts.channels.messages.push(v);
  };
  const socket = { connected: true, emit: vi.fn(), connect: vi.fn(), once: vi.fn(), on: vi.fn() };
  const socketRef = ref<unknown>(socket);
  return {
    socket: socket as never,
    socketRuntime: { socketRef, connectRef: ref(() => undefined) } as never,
    sessionRuntime: { sessionRef: ref({ context: { roomCode: null } }) } as never,
    roomRuntime: { roomIdentityRef: ref(null) } as never,
    joinFlightRuntime: {
      pendingCreateOnConnectRef: ref(false),
      pendingCreateResolversRef: ref([]),
      autoJoinAttemptedRef: ref(false),
      joinInFlightRef: ref(false),
      createInFlightRef: ref(false),
      inviteJoinInFlightRef: ref(false),
      autoConnectAttemptedRef: ref(false),
    } as never,
    reconnectRuntime: {
      reconnectRoomCodeRef: ref(null),
      reconnectShouldJoinRef: ref(false),
      preventAutoRejoinRef: ref(false),
    } as never,
    navigationRuntime: { appModeRef: ref('home'), setAppMode: vi.fn() } as never,
    roomOperationEpochRef: ref(0),
    transport: {
      normalizeRoomCode: (v: unknown) => String(v ?? '').trim().toUpperCase(),
      normalizeRoomPlayers: () => [],
      emitWithAck: vi.fn(async () => opts.ack),
      emitCreateRoom: vi.fn(),
      getInviteLink: (c: string) => `https://example.com/?room=${c}`,
      resolvePendingCreate: vi.fn(),
      lastRoomStorageKey: 'k',
    } as never,
    auth: {
      authUsername: 'me',
      authUserId: 'uid-me',
      authToken: 't',
      authUsernameRef: ref('me'),
      authUserIdRef: ref('uid-me'),
      authTokenRef: ref('t'),
    } as never,
    ui: {
      showToast: (m: string) => push(m),
      setRoomCode: vi.fn(),
      setPlayers: vi.fn(),
      setError: (v: unknown) => push(v),
      setActionError: (v: unknown) => push(v),
      setPendingUiAction: vi.fn(),
      setRoomRecoveryState: vi.fn(),
      setRoomRecoveryMessage: vi.fn(),
      setFriendInvite: opts.setFriendInvite as never,
      setMpSubView: vi.fn(),
      setOutboundChallenge: vi.fn(),
    } as never,
    roomCode: opts.roomCode ?? 'ROOM1',
    friendInvite: opts.friendInvite,
    outboundChallenge: null,
    applyJoinedRoomResponse: vi.fn(),
  };
}


type FakeSocket = { connected: boolean; emit: ReturnType<typeof vi.fn>; connect: ReturnType<typeof vi.fn>; once: ReturnType<typeof vi.fn>; on: ReturnType<typeof vi.fn> };
type Src = ReturnType<typeof makeSource>;

// The source is built by the test (not during render) and passed in; `tick` only forces a re-render.
function LinkHarness({ src }: { src: Src; tick: number }) {
  useMultiplayerRoomActions(src);
  return null;
}

const mkSocket = (connected: boolean): FakeSocket => ({ connected, emit: vi.fn(), connect: vi.fn(), once: vi.fn(), on: vi.fn() });

function mkSrc(socket: FakeSocket | null, connect: () => void, emitWithAck: ReturnType<typeof vi.fn>): Src {
  const channels: Channels = { messages: [] };
  const src = makeSource({ ack: { ok: true, roomCode: 'ROOM1' }, friendInvite: null as FriendInvitePayload | null, setFriendInvite: () => undefined, channels });
  (src as { socket: unknown }).socket = socket as never;
  (src.socketRuntime as unknown as { socketRef: { current: unknown }; connectRef: { current: () => void } }).socketRef.current = socket;
  (src.socketRuntime as unknown as { connectRef: { current: () => void } }).connectRef = { current: connect };
  (src.transport as unknown as { emitWithAck: unknown }).emitWithAck = emitWithAck;
  return src;
}

function setAppMode(src: Src): ReturnType<typeof vi.fn> {
  return (src.navigationRuntime as unknown as { setAppMode: ReturnType<typeof vi.fn> }).setAppMode;
}

function setMode(src: Src, mode: string): void {
  (src.navigationRuntime as unknown as { appModeRef: { current: string } }).appModeRef.current = mode;
}

type AuthRefs = { authUserIdRef: { current: string | null }; authUserId: string | null };
function setIdentity(src: Src, userId: string | null): void {
  const auth = src.auth as unknown as AuthRefs;
  auth.authUserIdRef.current = userId;
  auth.authUserId = userId;
}

describe('cold-open invite link (one owner: hop to the multiplayer screen, then join)', () => {
  beforeEach(() => { window.localStorage.clear(); });
  afterEach(() => { vi.useRealTimers(); window.history.replaceState({}, '', '/'); });

  it('joins once the socket connects, even though it was not connected on the first render', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    const socket = mkSocket(false);
    const emitWithAck = vi.fn(async (..._args: unknown[]) => ({ ok: true, roomCode: 'ROOM1' }));
    const src = mkSrc(socket, vi.fn(), emitWithAck);
    setMode(src, 'multiplayer');
    const view = render(<LinkHarness src={src} tick={0} />);
    expect(emitWithAck).not.toHaveBeenCalled();
    socket.connected = true; // the transport connects; the app re-renders on its isConnected state
    view.rerender(<LinkHarness src={src} tick={1} />);
    await waitFor(() => expect(emitWithAck).toHaveBeenCalledTimes(1));
    expect(emitWithAck.mock.calls[0].slice(1, 3)).toEqual(['room:join', 'ROOM1']);
    expect(emitWithAck.mock.calls[0][3]).toMatchObject({ userId: 'uid-me', authToken: 't' });
    view.rerender(<LinkHarness src={src} tick={2} />);
    expect(emitWithAck).toHaveBeenCalledTimes(1);
  });

  it('on Home with a link it enters the multiplayer screen first (its own connect path), and neither joins nor connects itself', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    const emitWithAck = vi.fn();
    const connect = vi.fn();
    const src = mkSrc(null, connect, emitWithAck);
    render(<LinkHarness src={src} tick={0} />);
    await waitFor(() => expect(setAppMode(src)).toHaveBeenCalledWith('multiplayer'));
    expect(emitWithAck).not.toHaveBeenCalled();
    expect(connect).not.toHaveBeenCalled();
  });

  it('a stored sign-in that has not loaded yet is waited for: the join carries the account, not a guest identity', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    window.localStorage.setItem('sb-127-auth-token', '{}');
    const emitWithAck = vi.fn(async (..._args: unknown[]) => ({ ok: true, roomCode: 'ROOM1' }));
    const src = mkSrc(mkSocket(true), vi.fn(), emitWithAck);
    setMode(src, 'multiplayer');
    setIdentity(src, null);
    const view = render(<LinkHarness src={src} tick={0} />);
    await new Promise((r) => setTimeout(r, 50));
    expect(emitWithAck).not.toHaveBeenCalled(); // waiting for the account
    setIdentity(src, 'uid-me');
    view.rerender(<LinkHarness src={src} tick={1} />);
    await waitFor(() => expect(emitWithAck).toHaveBeenCalledTimes(1));
    expect(emitWithAck.mock.calls[0][3]).toMatchObject({ userId: 'uid-me' });
  });

  it('if the stored sign-in never loads, the join still happens after the bounded wait', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    window.localStorage.setItem('sb-127-auth-token', '{}');
    vi.useFakeTimers();
    const emitWithAck = vi.fn(async (..._args: unknown[]) => ({ ok: true, roomCode: 'ROOM1' }));
    const src = mkSrc(mkSocket(true), vi.fn(), emitWithAck);
    setMode(src, 'multiplayer');
    setIdentity(src, null);
    render(<LinkHarness src={src} tick={0} />);
    await act(async () => { await vi.advanceTimersByTimeAsync(4_900); });
    expect(emitWithAck).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
    expect(emitWithAck).toHaveBeenCalledTimes(1);
  });
});
