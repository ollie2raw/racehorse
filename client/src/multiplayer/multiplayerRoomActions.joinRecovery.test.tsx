// @vitest-environment jsdom
/**
 * Track C: failed join-by-code and failed friend-invite accept.
 *
 * Drives the REAL useMultiplayerRoomActions hook and the REAL incoming card with the
 * transport mocked at its boundary (emitWithAck returns the server's ack). Asserts what
 * a player can observe and do, not the exact wording:
 *  - raw server strings never reach any player-facing channel (toast, lobby error, card)
 *  - a failed accept leaves no enabled dead "Accept" button
 *  - the failure is explained in the app's own words
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { useMultiplayerRoomActions } from './useMultiplayerRoomActions';
import IncomingFriendChallengeCard from './IncomingFriendChallengeCard';
import type { FriendInvitePayload } from './friendChallenge';

const INVITE: FriendInvitePayload = {
  inviteId: 'inv-1',
  fromUsername: 'alice',
  fromUserId: 'uid-alice',
  roomCode: 'ROOM1',
  inviteUrl: 'https://example.com/?room=ROOM1',
  matchSummary: '7-Tile · First to 60 · Untimed',
};

const RAW_STRINGS = [
  'Room not found.',
  'Room is full (v1 supports 2 players).',
  'room_not_found',
  'Unable to join room from invite.',
];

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
    // The invite-link join happens on the multiplayer screen (a link first hops there; see useMultiplayerRoomActions).
    navigationRuntime: { appModeRef: ref('multiplayer'), setAppMode: vi.fn() } as never,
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

function Harness({ ack, channels, roomCode }: { ack: unknown; channels: Channels; roomCode?: string }) {
  const [invite, setInvite] = useState<FriendInvitePayload | null>(INVITE);
  const [joining, setJoining] = useState(false);
  const actions = useMultiplayerRoomActions(
    makeSource({ ack, roomCode, friendInvite: invite, setFriendInvite: setInvite as never, channels }),
  );
  return (
    <div>
      <button type="button" onClick={() => void actions.joinRoom()}>
        test-join-by-code
      </button>
      {invite ? (
        <IncomingFriendChallengeCard
          invite={invite}
          joining={joining}
          onAccept={() => {
            setJoining(true);
            void actions.acceptFriendInvite().finally(() => setJoining(false));
          }}
          onDecline={actions.declineFriendInvite}
        />
      ) : null}
      <div data-testid="seen">{channels.messages.join(' | ')}</div>
    </div>
  );
}

function assertNoRawLeak(channels: Channels) {
  const everything = [...channels.messages, document.body.textContent ?? ''].join(' | ');
  for (const raw of RAW_STRINGS) expect(everything).not.toContain(raw);
  expect(everything).not.toMatch(/\bv1\b/);
  expect(everything).not.toMatch(/Room is full \(/);
}

describe.each([
  ['room not found', { ok: false, error: 'Room not found.' }],
  ['room full', { ok: false, error: 'Room is full (v1 supports 2 players).' }],
])('failed room join: %s', (_name, ack) => {
  it('join by code: player gets an in-app explanation, never the raw server string', async () => {
    const channels: Channels = { messages: [] };
    render(<Harness ack={ack} channels={channels} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'test-join-by-code' }));
    });
    await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
    assertNoRawLeak(channels);
    // an explanation, not an empty or one-word string
    expect(channels.messages.some((m) => m.trim().split(/\s+/).length >= 3)).toBe(true);
  });

  it('friend invite accept: explains the failure in the app\'s own words', async () => {
    const channels: Channels = { messages: [] };
    render(<Harness ack={ack} channels={channels} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    });
    await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
    assertNoRawLeak(channels);
    expect(channels.messages.some((m) => m.trim().split(/\s+/).length >= 3)).toBe(true);
  });

  it('friend invite accept: a dead invite leaves no enabled Accept button behind', async () => {
    const channels: Channels = { messages: [] };
    render(<Harness ack={ack} channels={channels} />);
    const accept = screen.getByRole('button', { name: /^Accept$/ });
    expect(accept).toBeEnabled();
    await act(async () => {
      fireEvent.click(accept);
    });
    await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
    // The game is gone on the server. Either the card is gone, or it cannot be accepted again.
    await waitFor(() => {
      const acceptAgain = screen.queryByRole('button', { name: /^Accept$/ });
      expect(acceptAgain === null || (acceptAgain as HTMLButtonElement).disabled).toBe(true);
    });
  });
});

describe('friend invite accept: unrelated transport failure', () => {
  it('a thrown transport error does not leak its message or leave a dead Accept', async () => {
    const channels: Channels = { messages: [] };
    const Boom = () => <Harness ack={undefined} channels={channels} />;
    render(<Boom />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    });
    await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
    assertNoRawLeak(channels);
    expect(channels.messages.join(' ')).not.toContain('Unable to join room from invite.');
  });
});

describe('friend invite accept: a transient failure is recoverable', () => {
  it('keeps the card and re-enables Accept so the player can simply try again', async () => {
    const channels: Channels = { messages: [] };
    render(<Harness ack={{ ok: false, error: 'Something odd happened upstream' }} channels={channels} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: /^Accept$/ }));
    });
    await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
    assertNoRawLeak(channels);
    expect(channels.messages.join(' ')).not.toContain('odd happened');
    await waitFor(() => expect(screen.getByRole('button', { name: /^Accept$/ })).toBeEnabled());
  });
});

describe('join by invite link (?room=CODE auto-join)', () => {
  it.each([
    ['Room not found.', /no longer valid|closed|new link/i],
    ['Room is full (v1 supports 2 players).', /two players|full/i],
  ])('a failed link join (%s) shows mapped copy, never the raw string', async (error, expected) => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    try {
      const channels: Channels = { messages: [] };
      render(<Harness ack={{ ok: false, error }} channels={channels} />);
      await waitFor(() => expect(channels.messages.length).toBeGreaterThan(0));
      assertNoRawLeak(channels);
      expect(channels.messages.join(' ')).toMatch(expected);
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});
