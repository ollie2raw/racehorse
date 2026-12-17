// @vitest-environment jsdom
/**
 * Track C: spectate and create-room failures never show raw server codes or
 * transport strings, and every message says what to do next.
 *
 * REAL useMultiplayerRoomActions; transport mocked at its boundary.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useMultiplayerRoomActions } from './useMultiplayerRoomActions';

function ref<T>(current: T) {
  return { current };
}

type Seen = { toasts: string[]; errors: string[]; results: unknown[]; ms: number[] };

function Harness({
  seen,
  ack,
  createError,
}: {
  seen: Seen;
  ack?: unknown;
  createError?: Error;
}) {
  const socket = { connected: true, emit: vi.fn(), connect: vi.fn(), once: vi.fn(), on: vi.fn() };
  const actions = useMultiplayerRoomActions({
    socket: socket as never,
    socketRuntime: { socketRef: ref(socket), connectRef: ref(() => undefined) } as never,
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
      emitWithAck: vi.fn(async () => {
        if (ack instanceof Error) throw ack;
        return ack;
      }),
      emitCreateRoom: vi.fn(async () => {
        if (createError) throw createError;
        return { ok: true };
      }),
      getInviteLink: (c: string) => c,
      resolvePendingCreate: vi.fn(),
      lastRoomStorageKey: 'k',
    } as never,
    auth: {
      authUsername: 'me', authUserId: 'uid-me', authToken: 't',
      authUsernameRef: ref('me'), authUserIdRef: ref('uid-me'), authTokenRef: ref('t'),
    } as never,
    ui: {
      showToast: (m: string, ms?: number) => {
        seen.toasts.push(m);
        seen.ms.push(ms ?? 0);
      },
      setRoomCode: vi.fn(), setPlayers: vi.fn(),
      setError: (m: string) => m && seen.errors.push(m),
      setActionError: vi.fn(),
      setPendingUiAction: vi.fn(), setRoomRecoveryState: vi.fn(), setRoomRecoveryMessage: vi.fn(),
      setFriendInvite: vi.fn(), setMpSubView: vi.fn(), setOutboundChallenge: vi.fn(),
    } as never,
    roomCode: '',
    friendInvite: null,
    outboundChallenge: null,
    applyJoinedRoomResponse: vi.fn(),
  });
  return (
    <div>
      <button type="button" onClick={async () => void seen.results.push(await actions.spectateRoom('ROOM1'))}>
        spectate
      </button>
      <button type="button" onClick={() => void actions.createRoom()}>
        create
      </button>
      <button type="button" onClick={() => void actions.onCreatePrivateRoom()}>
        create-private
      </button>
    </div>
  );
}

const RAW = /not_found|match_abandoned|not_spectatable|spectate_failed|auth_required|rate_limited|missing_code|timed out after|Unable to|\b[a-z]+_[a-z_]+\b/;

describe('spectateRoom failures', () => {
  it.each([
    ['not_found', /no longer|can.t be watched|another/i],
    ['match_abandoned', /ended|another/i],
    ['not_spectatable', /can.t be watched|another/i],
    ['auth_required', /sign in/i],
    ['spectate_failed', /try again/i],
    ['rate_limited', /wait/i],
  ])('ack error %s becomes a plain sentence with a next step', async (error, expected) => {
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} ack={{ ok: false, error }} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'spectate' }));
    });
    await waitFor(() => expect(seen.toasts.length).toBe(1));
    expect(seen.toasts[0]).not.toMatch(RAW);
    expect(seen.toasts[0]).toMatch(expected);
    expect(seen.results[0]).toMatchObject({ ok: false });
  });

  it('a missing ack (no response) does not toast the developer string', async () => {
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} ack={undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'spectate' }));
    });
    await waitFor(() => expect(seen.toasts.length).toBe(1));
    expect(seen.toasts[0]).not.toMatch(/Unable to spectate room/);
    expect(seen.toasts[0]).toMatch(/try again|another/i);
  });

  it('toasts long enough to read (more than the old 2 s)', async () => {
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} ack={{ ok: false, error: 'not_found' }} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'spectate' }));
    });
    await waitFor(() => expect(seen.toasts.length).toBe(1));
    expect(seen.ms[0]).toBeGreaterThanOrEqual(3000);
  });
});

describe('create-room failures', () => {
  it.each([
    ['createRoom', 'create'],
    ['onCreatePrivateRoom', 'create-private'],
  ])('%s: a transport timeout is explained, not echoed', async (_n, button) => {
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} createError={new Error('room:create timed out after 8000ms')} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: button }));
    });
    await waitFor(() => expect(seen.toasts.length).toBeGreaterThan(0));
    for (const m of [...seen.toasts, ...seen.errors]) {
      expect(m).not.toMatch(/8000|timed out after|room:create/);
      expect(m).toMatch(/try again/i);
    }
  });

  it('a server code from the create ack is not shown raw', async () => {
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} createError={new Error('rate_limited')} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'create' }));
    });
    await waitFor(() => expect(seen.toasts.length).toBeGreaterThan(0));
    expect(seen.toasts.join(' ')).not.toContain('rate_limited');
    expect(seen.toasts.join(' ')).toMatch(/wait/i);
  });
});

describe('?room=CODE auto-join failure is a toast the player sees wherever they are', () => {
  async function runLink(ack: unknown) {
    window.history.replaceState({}, '', '/?room=ROOM1&utm=keep');
    const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
    render(<Harness seen={seen} ack={ack} />);
    await waitFor(() => expect(seen.toasts.length + seen.errors.length).toBeGreaterThan(0));
    return seen;
  }

  it.each([
    [{ ok: false, error: 'Room not found.' }, /no longer valid|new link/i],
    [{ ok: false, error: 'Room is full (v1 supports 2 players).' }, /two players|new game/i],
  ])('a failed link join toasts player copy with a next step, then removes room from the URL', async (ack, expected) => {
    try {
      const seen = await runLink(ack);
      expect(seen.toasts).toHaveLength(1);
      expect(seen.toasts[0]).toMatch(expected);
      expect(seen.toasts[0]).not.toMatch(/Room not found|v1/);
      expect(seen.ms[0]).toBeGreaterThanOrEqual(3000);
      expect(window.location.search).not.toContain('room=');
      expect(window.location.search).toContain('utm=keep');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});

describe('?room=CODE is kept only while a refresh could still help', () => {
  it.each([
    ['room:join timed out after 8000ms', true],
    ['room_persistence_unavailable', true],
    ['Room not found.', false],
    ['Room is full (v1 supports 2 players).', false],
  ])('failure %s: URL room param kept=%s', async (error, kept) => {
    window.history.replaceState({}, '', '/?room=ROOM1&utm=keep');
    try {
      const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
      render(<Harness seen={seen} ack={{ ok: false, error }} />);
      await waitFor(() => expect(seen.toasts.length).toBe(1));
      expect(window.location.search.includes('room=ROOM1')).toBe(kept);
      expect(window.location.search).toContain('utm=keep');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });

  it('a thrown transport timeout keeps the link so a refresh can retry', async () => {
    window.history.replaceState({}, '', '/?room=ROOM1');
    try {
      const seen: Seen = { toasts: [], errors: [], results: [], ms: [] };
      render(<Harness seen={seen} ack={new Error('room:join timed out after 8000ms')} />);
      await waitFor(() => expect(seen.toasts.length).toBe(1));
      expect(window.location.search).toContain('room=ROOM1');
    } finally {
      window.history.replaceState({}, '', '/');
    }
  });
});
