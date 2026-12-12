// @vitest-environment jsdom
/**
 * Track C: failed accepts with terminal codes close the card, and the 60 s inbound
 * expiry cannot race an Accept that is waiting on the server.
 *
 * REAL useSocialInviteState (owns the invite + its expiry timer) + REAL
 * useMultiplayerRoomActions + REAL IncomingFriendChallengeCard; only the transport
 * ack is faked (a deferred promise so the test decides when the server answers).
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as friendChallenge from './friendChallenge';
import type { FriendInvitePayload } from './friendChallenge';
import IncomingFriendChallengeCard from './IncomingFriendChallengeCard';
import { useMultiplayerRoomActions } from './useMultiplayerRoomActions';
import { useSocialInviteState } from './useSocialInviteState';

function ref<T>(current: T) {
  return { current };
}

type Deferred = { promise: Promise<unknown>; resolve: (v: unknown) => void; reject: (e: unknown) => void };
function deferred(): Deferred {
  let resolve!: (v: unknown) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<unknown>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const INVITE: FriendInvitePayload = {
  inviteId: 'inv-1',
  fromUsername: 'alice',
  fromUserId: 'uid-alice',
  roomCode: 'ROOM1',
  inviteUrl: 'https://example.com/?room=ROOM1',
  matchSummary: '7-Tile · First to 60 · Untimed',
  expiresAt: Date.now() + 60_000,
};

type Env = { connected: boolean; socketHandlers: Map<string, () => void>; toasts: string[]; socketEmit: ReturnType<typeof vi.fn>; applied: ReturnType<typeof vi.fn>; ack: Deferred };

function Harness({ env }: { env: Env }) {
  const toastFn = (m: string) => env.toasts.push(m);
  const social = useSocialInviteState({ playerCount: 0, showToast: toastFn });
  const socket = {
    connected: env.connected,
    emit: env.socketEmit,
    connect: vi.fn(),
    once: vi.fn((name: string, fn: () => void) => void env.socketHandlers.set(name, fn)),
    on: vi.fn(),
  };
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
    navigationRuntime: { appModeRef: ref('home'), setAppMode: vi.fn() } as never,
    roomOperationEpochRef: ref(0),
    transport: {
      normalizeRoomCode: (v: unknown) => String(v ?? '').trim().toUpperCase(),
      normalizeRoomPlayers: () => [],
      emitWithAck: vi.fn(() => env.ack.promise),
      emitCreateRoom: vi.fn(),
      getInviteLink: (c: string) => c,
      resolvePendingCreate: vi.fn(),
      lastRoomStorageKey: 'k',
    } as never,
    auth: {
      authUsername: 'me', authUserId: 'uid-me', authToken: 't',
      authUsernameRef: ref('me'), authUserIdRef: ref('uid-me'), authTokenRef: ref('t'),
    } as never,
    ui: {
      showToast: toastFn,
      setRoomCode: vi.fn(), setPlayers: vi.fn(), setError: vi.fn(), setActionError: vi.fn(),
      setPendingUiAction: vi.fn(), setRoomRecoveryState: vi.fn(), setRoomRecoveryMessage: vi.fn(),
      setFriendInvite: social.setFriendInvite as never,
      setMpSubView: vi.fn(), setOutboundChallenge: vi.fn(),
    } as never,
    roomCode: '',
    friendInvite: social.friendInvite,
    outboundChallenge: null,
    applyJoinedRoomResponse: env.applied as never,
  });
  return (
    <div>
      <button type="button" onClick={() => social.setFriendInvite({ ...INVITE, expiresAt: Date.now() + 60_000 })}>
        test-arrive
      </button>
      <button
        type="button"
        onClick={() =>
          social.setFriendInvite({ ...INVITE, inviteId: 'inv-2', fromUsername: 'bob', expiresAt: Date.now() + 60_000 })
        }
      >
        test-other-invite
      </button>
      {social.friendInvite ? (
        <IncomingFriendChallengeCard
          invite={social.friendInvite}
          joining={false}
          onAccept={() => void actions.acceptFriendInvite()}
          onDecline={actions.declineFriendInvite}
        />
      ) : null}
    </div>
  );
}

function mount(connected = true) {
  const env: Env = { connected, socketHandlers: new Map(), toasts: [], socketEmit: vi.fn(), applied: vi.fn(), ack: deferred() };
  render(<Harness env={env} />);
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'test-arrive' }));
  });
  return env;
}

const accept = () => screen.queryByRole('button', { name: /^Accept$/ }) as HTMLButtonElement | null;
const expiredToasts = (env: Env) => env.toasts.filter((m) => /expired/i.test(m));
async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  friendChallenge.clearInviteAcceptInFlight();
  vi.useRealTimers();
});

const EXPIRED_RE = /The challenge from @alice has expired\. Ask them to send a new one\./;
const dialog = () => screen.queryByRole('dialog', { name: /incoming challenge/i });

describe('failed accept with a terminal code closes the card', () => {
  it.each(['not_match_participant', 'guest_reconnect_denied', 'tournament_forfeit_pending', 'Room not found.'])(
    '%s: card is cleared, message is player-safe',
    async (error) => {
      const env = mount();
      expect(accept()).toBeEnabled();
      fireEvent.click(accept()!);
      await flush();
      env.ack.resolve({ ok: false, error });
      await flush();
      expect(accept()).toBeNull();
      expect(env.toasts.length).toBeGreaterThan(0);
      expect(env.toasts.join(' ')).not.toMatch(/not_match_participant|guest_reconnect|tournament_|Room not found\./);
    },
  );
});

describe('inbound expiry vs an Accept in flight', () => {
  it('the 60 s timer firing while the join is pending neither clears the card nor toasts "expired"', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(true);

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.getByRole('dialog', { name: /incoming challenge/i })).toBeInTheDocument();
    expect(expiredToasts(env)).toHaveLength(0);
    env.ack.resolve({ ok: true });
    await flush();
  });

  it('if the late accept succeeds, nothing ever says expired and the card is gone', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    env.ack.resolve({ ok: true, roomCode: 'ROOM1' });
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    expect(env.applied).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog', { name: /incoming challenge/i })).toBeNull();
    expect(expiredToasts(env)).toHaveLength(0);
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });

  it('a retryable ack failure AFTER the deadline closes the card and toasts expired exactly once (no mapped message)', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(dialog()).not.toBeNull(); // the timer deferred to the in-flight accept
    env.ack.resolve({ ok: false, error: 'Something odd happened upstream' });
    await flush();

    expect(dialog()).toBeNull();
    expect(env.toasts.filter((m) => EXPIRED_RE.test(m))).toHaveLength(1);
    expect(env.toasts).toHaveLength(1); // the mapped "could not join" copy is replaced, not added
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });

  it('a thrown transport error AFTER the deadline closes the card and toasts expired exactly once', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    env.ack.reject(new Error('Ack timed out'));
    await flush();

    expect(dialog()).toBeNull();
    expect(env.toasts.filter((m) => EXPIRED_RE.test(m))).toHaveLength(1);
    expect(env.toasts).toHaveLength(1);
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });

  it('a connect failure AFTER the deadline closes the card and toasts expired exactly once', async () => {
    const env = mount(false);
    fireEvent.click(accept()!);
    await flush();
    // Jump past the deadline without running timers (the 15 s connect timeout must not fire first).
    vi.setSystemTime(Date.now() + 61_000);
    act(() => env.socketHandlers.get('connect_error')?.());
    await flush();

    expect(dialog()).toBeNull();
    expect(env.toasts.filter((m) => EXPIRED_RE.test(m))).toHaveLength(1);
    expect(env.toasts.join(' ')).not.toMatch(/Could not connect/i);
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });

  it('a connect failure BEFORE the deadline keeps the card and says the connection failed', async () => {
    const env = mount(false);
    fireEvent.click(accept()!);
    await flush();
    act(() => env.socketHandlers.get('connect_error')?.());
    await flush();

    expect(dialog()).not.toBeNull();
    expect(env.toasts.join(' ')).toMatch(/could not connect/i);
    expect(env.toasts.filter((m) => /expired/i.test(m))).toHaveLength(0);
    expect(accept()).toBeEnabled();
  });

  it('a retryable failure BEFORE the deadline keeps the card, shows the mapped message, and Accept can be retried', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    env.ack.resolve({ ok: false, error: 'Something odd happened upstream' });
    await flush();

    expect(dialog()).not.toBeNull();
    expect(accept()).toBeEnabled();
    expect(env.toasts).toHaveLength(1);
    expect(env.toasts[0]).not.toMatch(/odd happened|expired/i);
    expect(env.toasts[0]).toMatch(/try again|ask the host/i);
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);

    // and Decline still works from this state
    env.socketEmit.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /^Decline$/ }));
    expect(env.socketEmit).toHaveBeenCalledWith('friend:invite:decline', expect.objectContaining({ inviteId: 'inv-1' }));
    expect(dialog()).toBeNull();
  });

  it('regression: with no Accept in flight the expiry still closes the card and announces it once', async () => {
    const env = mount();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(screen.queryByRole('dialog', { name: /incoming challenge/i })).toBeNull();
    expect(expiredToasts(env)).toHaveLength(1);
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });
});

describe('in-flight guard hardening', () => {
  it('overlapping accepts are counted: releasing one does not clear the flag while another is pending', () => {
    const releaseA = friendChallenge.beginInviteAcceptInFlight();
    const releaseB = friendChallenge.beginInviteAcceptInFlight();
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(true);
    releaseA();
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(true);
    releaseA(); // idempotent: a double release must not steal B's slot
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(true);
    releaseB();
    expect(friendChallenge.isInviteAcceptInFlight()).toBe(false);
  });

  it('an expiry that was deferred for an in-flight accept still closes the card once the accept has ended without clearing it', async () => {
    const env = mount();
    const release = friendChallenge.beginInviteAcceptInFlight();
    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });
    expect(dialog()).not.toBeNull();
    release(); // e.g. the accept was superseded and returned without touching the card
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(dialog()).toBeNull();
    expect(expiredToasts(env)).toHaveLength(1);
  });

  it('a terminal failure for invite A does not close a newer invite B that arrived while A was pending', async () => {
    const env = mount();
    fireEvent.click(accept()!);
    await flush();
    act(() => {
      fireEvent.click(screen.getByRole('button', { name: 'test-other-invite' }));
    });
    expect(screen.getByRole('dialog', { name: /incoming challenge/i })).toHaveTextContent(/bob/i);
    env.ack.resolve({ ok: false, error: 'room_full' });
    await flush();
    expect(screen.getByRole('dialog', { name: /incoming challenge/i })).toHaveTextContent(/bob/i);
  });
});
