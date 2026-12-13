// @vitest-environment jsdom
/**
 * Track C: challenge lifecycle recovery, with the REAL hooks wired together the way
 * the app wires them (useSocialInviteState owns the invite state, useFriendChallenge
 * drives the friends-list buttons) and only the socket event bus mocked at its boundary.
 *
 *  - an outbound challenge that times out tells the sender, with a next action
 *  - a declined challenge still toasts exactly as before (regression)
 *  - an incoming invite that expires disappears AND says so; it cannot be accepted after
 *  - the incoming card tells the player how long they have, and an expired card is inert
 */
import { act, render, renderHook, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FriendInvitePayload, OutboundChallenge } from './friendChallenge';

const handlers = vi.hoisted(() => new Map<string, Set<(payload: unknown) => void>>());

vi.mock('./socketEventBus', () => ({
  registerRawSocketEventHandler: vi.fn((name: string, fn: (payload: unknown) => void) => {
    let set = handlers.get(name);
    if (!set) handlers.set(name, (set = new Set()));
    set.add(fn);
    return () => set!.delete(fn);
  }),
  attachSocketEventBus: vi.fn(() => vi.fn()),
  dispatchSocketEvent: vi.fn(),
  registerNormalizedSocketRouter: vi.fn(() => vi.fn()),
}));

const { useSocialInviteState } = await import('./useSocialInviteState');
const { useFriendChallenge } = await import('./useFriendChallenge');
const { default: IncomingFriendChallengeCard } = await import('./IncomingFriendChallengeCard');

function emit(name: string, payload: unknown) {
  for (const fn of [...(handlers.get(name) ?? [])]) fn(payload);
}

const BOB = { userId: 'uid-bob', username: 'bob', presenceStatus: 'online' as const };

function useWired(
  showToast: (m: string, d?: number) => void,
  send: () => Promise<{ ok: true; inviteId: string; roomCode: string; expiresAt: number }>,
) {
  const social = useSocialInviteState({ playerCount: 1, showToast });
  const friend = useFriendChallenge({
    socket: { connected: true } as never,
    sendFriendChallenge: send as never,
    showToast,
    outboundChallenge: social.outboundChallenge,
    clearOutboundChallenge: social.clearOutboundChallenge,
    isSocketReachable: () => true,
    hasReachabilitySnapshot: true,
  });
  return { social, friend };
}

beforeEach(() => {
  vi.useFakeTimers();
  handlers.clear();
});
afterEach(() => {
  vi.useRealTimers();
});

async function sendChallenge(toast: ReturnType<typeof vi.fn>, ttlMs = 60_000) {
  const expiresAt = Date.now() + ttlMs;
  const send = vi.fn(async () => ({ ok: true as const, inviteId: 'inv-out', roomCode: 'R1', expiresAt }));
  const hook = renderHook(() => useWired(toast as never, send));
  const outbound: OutboundChallenge = {
    inviteId: 'inv-out',
    friendUserId: BOB.userId,
    friendUsername: BOB.username,
    roomCode: 'R1',
    matchSummary: '7-Tile · First to 60 · Untimed',
    expiresAt,
  };
  await act(async () => {
    await hook.result.current.friend.challengeFriend(BOB);
  });
  // The lobby's sendFriendChallenge records the outbound challenge on success.
  act(() => hook.result.current.social.setOutboundChallenge(outbound));
  return hook;
}

describe('outbound challenge', () => {
  it('timing out tells the sender the friend did not respond, with a next action, once', async () => {
    const toast = vi.fn();
    const hook = await sendChallenge(toast);
    toast.mockClear();

    await act(async () => {
      vi.advanceTimersByTime(61_000);
    });

    const msgs = toast.mock.calls.map((c) => String(c[0]));
    const expiryMsgs = msgs.filter((m) => /respond|answer|expired|no response|timed out/i.test(m));
    expect(expiryMsgs.length).toBe(1); // visible, and not duplicated by the two hooks racing
    expect(expiryMsgs[0]).toContain('bob');
    expect(expiryMsgs[0]).toMatch(/\b(again|try|send|invite|someone else)\b/i);
    expect(expiryMsgs[0]).not.toMatch(/declined/i);
    // the challenge is cleared and the friend can be challenged again
    expect(hook.result.current.social.outboundChallenge).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1_000);
    });
    expect(hook.result.current.friend.isChallengeDisabled(BOB.userId, 'online')).toBe(false);
  });

  it('is silent when the friend joins before the deadline', async () => {
    const toast = vi.fn();
    const hook = renderHook(
      ({ playerCount }) => {
        const social = useSocialInviteState({ playerCount, showToast: toast });
        return social;
      },
      { initialProps: { playerCount: 1 } },
    );
    act(() =>
      hook.result.current.setOutboundChallenge({
        inviteId: 'i', friendUserId: 'u', friendUsername: 'bob', roomCode: 'R',
        matchSummary: 's', expiresAt: Date.now() + 30_000,
      }),
    );
    hook.rerender({ playerCount: 2 });
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    expect(toast).not.toHaveBeenCalled();
  });

  it('regression: a decline still toasts "declined" and clears the challenge', async () => {
    const toast = vi.fn();
    const hook = await sendChallenge(toast);
    toast.mockClear();
    act(() => emit('friend:invite:declined', { inviteId: 'inv-out', fromUsername: 'bob' }));
    const msgs = toast.mock.calls.map((c) => String(c[0]));
    expect(msgs.some((m) => /bob declined the challenge/i.test(m))).toBe(true);
    expect(hook.result.current.social.outboundChallenge).toBeNull();
    // and nothing later claims they "didn't respond"
    await act(async () => {
      vi.advanceTimersByTime(120_000);
    });
    expect(toast.mock.calls.map((c) => String(c[0])).some((m) => /respond|expired|timed out/i.test(m))).toBe(false);
  });
});

describe('incoming invite expiry', () => {
  function arrive(toast: ReturnType<typeof vi.fn>) {
    const hook = renderHook(() => useSocialInviteState({ playerCount: 0, showToast: toast as never }));
    act(() =>
      emit('friend:invited', {
        inviteId: 'in-1', fromUsername: 'alice', fromUserId: 'uid-alice',
        roomCode: 'ROOM1', inviteUrl: 'https://x/?room=ROOM1',
      }),
    );
    return hook;
  }

  it('is still offered just before the deadline, then removed and announced after it', async () => {
    const toast = vi.fn();
    const hook = arrive(toast);
    expect(hook.result.current.friendInvite?.roomCode).toBe('ROOM1');
    await act(async () => {
      vi.advanceTimersByTime(59_000);
    });
    expect(hook.result.current.friendInvite).not.toBeNull();
    expect(toast).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(2_000);
    });
    expect(hook.result.current.friendInvite).toBeNull();
    const msgs = toast.mock.calls.map((c) => String(c[0]));
    expect(msgs.length).toBe(1);
    expect(msgs[0]).toContain('The challenge from @alice has expired');
    expect(msgs[0]).toMatch(/expired|no longer|ran out/i);
    expect(msgs[0]).toMatch(/\b(ask|send|again)\b/i);
  });

  it('a newer invite replaces an older one without the old timer closing it early', async () => {
    const toast = vi.fn();
    const hook = arrive(toast);
    await act(async () => {
      vi.advanceTimersByTime(40_000);
    });
    act(() =>
      emit('friend:invited', {
        inviteId: 'in-2', fromUsername: 'carol', fromUserId: 'uid-carol',
        roomCode: 'ROOM2', inviteUrl: 'https://x/?room=ROOM2',
      }),
    );
    await act(async () => {
      vi.advanceTimersByTime(30_000); // 70s since the first, 30s since the second
    });
    expect(hook.result.current.friendInvite?.roomCode).toBe('ROOM2');
  });
});

describe('incoming card', () => {
  const invite = (over: Partial<FriendInvitePayload> = {}): FriendInvitePayload => ({
    inviteId: 'in-1', fromUsername: 'alice', fromUserId: 'uid-alice', roomCode: 'ROOM1',
    inviteUrl: 'u', matchSummary: '7-Tile · First to 60 · Untimed', ...over,
  });

  it('tells the player how long the challenge stays open', () => {
    render(
      <IncomingFriendChallengeCard
        invite={invite({ expiresAt: Date.now() + 45_000 })}
        joining={false}
        onAccept={vi.fn()}
        onDecline={vi.fn()}
      />,
    );
    const text = document.body.textContent ?? '';
    expect(text).toMatch(/(expires|open for|left|remaining|\d+\s*s\b|\d+\s*sec)/i);
    // the cue is accurate to the deadline, not a hardcoded number
    expect(text).toMatch(/4[0-5]/);
  });

  it('an already-expired card cannot be accepted', () => {
    const onAccept = vi.fn();
    render(
      <IncomingFriendChallengeCard
        invite={invite({ expiresAt: Date.now() - 1_000 })}
        joining={false}
        onAccept={onAccept}
        onDecline={vi.fn()}
      />,
    );
    const accept = screen.queryByRole('button', { name: /accept/i });
    if (accept) {
      expect(accept).toBeDisabled();
      accept.click();
    }
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('flips to an expired state when the deadline passes while it is on screen', () => {
    const onAccept = vi.fn();
    render(
      <IncomingFriendChallengeCard
        invite={invite({ expiresAt: Date.now() + 5_000 })}
        joining={false}
        onAccept={onAccept}
        onDecline={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: /accept/i })).toBeEnabled();
    act(() => {
      vi.advanceTimersByTime(6_000);
    });
    const accept = screen.queryByRole('button', { name: /accept/i });
    expect(accept === null || (accept as HTMLButtonElement).disabled).toBe(true);
  });
});
