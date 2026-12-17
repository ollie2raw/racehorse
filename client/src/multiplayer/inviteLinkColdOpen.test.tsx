// @vitest-environment jsdom
/**
 * Cold-open invite link (?room=CODE). The link is consumed by an effect that needs a CONNECTED socket. A socket that is
 * created first and connects a moment later is the normal case, so the join must happen once it connects (not only if it
 * happened to be connected on the first render), and a visitor with no socket at all (a guest on Home) must get one.
 */
import { act, render, waitFor } from '@testing-library/react';
import { useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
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

function LinkHarness({ socket, connectRef, emitWithAck, bump, probe }: { socket: FakeSocket | null; connectRef: { current: () => void }; emitWithAck: ReturnType<typeof vi.fn>; bump: { fn: () => void }; probe?: { src: unknown } }) {
  const [, setN] = useState(0);
  bump.fn = () => setN((n) => n + 1);
  // Built once, like the real app's stable callbacks: only the socket object (and its `connected` flag) can differ.
  const srcRef = useRef<ReturnType<typeof makeSource> | null>(null);
  if (!srcRef.current) {
    const channels: Channels = { messages: [] };
    srcRef.current = makeSource({ ack: { ok: true, roomCode: 'ROOM1' }, friendInvite: null as FriendInvitePayload | null, setFriendInvite: () => undefined, channels });
    (srcRef.current.socketRuntime as { connectRef: { current: () => void } }).connectRef = connectRef;
    (srcRef.current.transport as { emitWithAck: unknown }).emitWithAck = emitWithAck;
  }
  const src = srcRef.current;
  if (probe) probe.src = src;
  (src as { socket: unknown }).socket = socket as never;
  (src.socketRuntime as { socketRef: { current: unknown } }).socketRef.current = socket;
  useMultiplayerRoomActions(src);
  return null;
}

const mkSocket = (connected: boolean): FakeSocket => ({ connected, emit: vi.fn(), connect: vi.fn(), once: vi.fn(), on: vi.fn() });

describe('cold-open invite link', () => {
  it('joins once the socket connects, even though it was not connected on the first render', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    try {
      const socket = mkSocket(false);
      const emitWithAck = vi.fn(async (..._args: unknown[]) => ({ ok: true, roomCode: 'ROOM1' }));
      const bump = { fn: () => undefined as void };
      render(<LinkHarness socket={socket} connectRef={{ current: vi.fn() }} emitWithAck={emitWithAck} bump={bump} />);
      expect(emitWithAck).not.toHaveBeenCalled();
      socket.connected = true; // the transport connects; the app re-renders on its isConnected state
      await act(async () => { bump.fn(); });
      await waitFor(() => expect(emitWithAck).toHaveBeenCalledTimes(1));
      expect(emitWithAck.mock.calls[0].slice(1, 3)).toEqual(['room:join', 'ROOM1']);
      expect(emitWithAck.mock.calls[0][3]).toMatchObject({ userId: 'uid-me', authToken: 't' });
      await act(async () => { bump.fn(); });
      expect(emitWithAck).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('asks for exactly one connection when a link is present and there is no socket yet', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    try {
      const connect = vi.fn();
      const bump = { fn: () => undefined as void };
      render(<LinkHarness socket={null} connectRef={{ current: connect }} emitWithAck={vi.fn()} bump={bump} />);
      await waitFor(() => expect(connect).toHaveBeenCalledTimes(1));
      await act(async () => { bump.fn(); bump.fn(); });
      expect(connect).toHaveBeenCalledTimes(1);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});
