import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';
const { blockStatusMock, friendIdsMock } = vi.hoisted(() => ({ blockStatusMock: vi.fn(), friendIdsMock: vi.fn() }));
vi.mock('../moderation/blockStore', () => ({ blockStatus: blockStatusMock }));
vi.mock('./socialAuth', () => ({ getFriendIds: friendIdsMock }));

import { createRoom, resetRoomRuntimeForTests } from '../rooms';
import { resetRoomSessionStoresForTests, setRoomRoster } from '../multiplayer/roomSession';
import { FRIEND_INVITE_MATCH_SUMMARY, registerFriendInviteHandlers, resetPendingFriendInvitesForTests } from './registerFriendInviteHandlers';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';

function makeSocket(userId: string | null, username = 'player') {
  const handlers = new Map<string, (...args: any[]) => void>();
  const socket = {
    id: `sock-${userId ?? 'anon'}`,
    data: {
      userId,
      username,
    } as Record<string, unknown>,
    on: (event: string, handler: (...args: any[]) => void) => {
      handlers.set(event, handler);
      return socket;
    },
    emit: vi.fn(),
  };
  return { socket: socket as any, handlers };
}

function makeIo() {
  const delivered = new Map<string, Array<{ event: string; payload: unknown }>>();
  const io = {
    to: vi.fn((socketId: string) => ({
      emit: (event: string, payload: unknown) => {
        const existing = delivered.get(socketId) ?? [];
        existing.push({ event, payload });
        delivered.set(socketId, existing);
      },
    })),
  };
  return { io: io as any, delivered };
}

const deps = {
  normalizeUserId: (value: unknown) => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  },
  normalizeUsername: (value: unknown) => {
    if (typeof value !== 'string') return 'player';
    const trimmed = value.trim();
    return trimmed || 'player';
  },
  isAuthenticatedUserId: (value: string | null | undefined) =>
    Boolean(value && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)),
};

describe('registerFriendInviteHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    blockStatusMock.mockResolvedValue('clear');
    friendIdsMock.mockResolvedValue([USER_A, USER_B, USER_C]);
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
  });

  it('rejects an unauthenticated inviter', async () => {
    const room = createRoom('seat-host');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: 'sock-host', username: 'Host', userId: USER_A }]);
    const { socket, handlers } = makeSocket(null);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.(
      {
        toUserId: USER_B,
        roomCode: room.code,
        inviteUrl: 'https://example.com',
      },
      ack,
    );

    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'not_authenticated' });
    expect(delivered.size).toBe(0);
  });

  it('rejects an authenticated non-room member', async () => {
    const room = createRoom('seat-host');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: 'sock-host', username: 'Host', userId: USER_A }]);
    const { socket, handlers } = makeSocket(USER_C, 'Mallory');
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.(
      {
        toUserId: USER_B,
        roomCode: room.code,
        inviteUrl: 'https://example.com',
      },
      ack,
    );

    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'not_room_member' });
    expect(delivered.size).toBe(0);
  });

  it('rejects nonexistent rooms', async () => {
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    const { io } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.(
      {
        toUserId: USER_B,
        roomCode: 'NOPE1',
        inviteUrl: 'https://example.com',
      },
      ack,
    );

    expect(socket.emit).toHaveBeenCalledWith('friend:invite:error', { ok: false, error: 'room_not_found' });
    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'room_not_found' });
  });

  it('ignores spoofed sender fields and free text, deriving identity from the room member and summary from the server', async () => {
    const room = createRoom('seat-host');
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.(
      {
        toUserId: USER_B,
        fromUserId: USER_C,
        fromUsername: 'Mallory',
        roomCode: room.code,
        inviteUrl: 'https://example.com/invite',
        inviteId: 'invite-1',
        matchSummary: 'Custom summary',
      },
      ack,
    );

    expect(ack).toHaveBeenCalledWith({ ok: true, delivered: true, inviteId: 'invite-1' });
    expect(delivered.get('sock-target')).toEqual([
      {
        event: 'friend:invited',
        payload: {
          inviteId: 'invite-1',
          fromUsername: 'Alice',
          fromUserId: USER_A,
          roomCode: room.code,
          inviteUrl: '',
          matchSummary: FRIEND_INVITE_MATCH_SUMMARY,
        },
      },
    ]);
  });

  it('keeps the fixed invite summary equal to the client constant', async () => {
    const clientSource = readFileSync(
      fileURLToPath(new URL('../../../client/src/multiplayer/friendChallenge.ts', import.meta.url)),
      'utf8',
    );
    expect(clientSource).toContain(`FRIEND_CHALLENGE_MATCH_SUMMARY = '${FRIEND_INVITE_MATCH_SUMMARY}'`);
  });

  it('answers a non-friend exactly like an offline player, so an invite cannot be used to probe who is online', async () => {
    const room = createRoom('seat-host');
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);
    friendIdsMock.mockResolvedValue([USER_C]);

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const online = vi.fn();
    await handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code, inviteId: 'i1' }, online);
    const offline = vi.fn();
    await handlers.get('friend:invite')?.({ toUserId: USER_C, roomCode: room.code, inviteId: 'i2' }, offline);

    expect(online).toHaveBeenCalledWith({ ok: false, error: 'recipient_unreachable' });
    expect(offline).toHaveBeenCalledWith({ ok: false, error: 'recipient_unreachable' });
    expect(delivered.size).toBe(0);
  });

  it('fails closed when the friend list cannot be read', async () => {
    const room = createRoom('seat-host');
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    registerFriendInviteHandlers(io, socket, new Map([[USER_B, new Set(['sock-target'])]]), deps);
    friendIdsMock.mockRejectedValue(new Error('db down'));
    const ack = vi.fn();
    await handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code, inviteId: 'i3' }, ack);
    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'invite_unavailable' });
    expect(delivered.size).toBe(0);
  });

  it('PRESENCE_ONLINE_FRIENDS_ONLY=false skips the friendship check (rollback)', async () => {
    vi.stubEnv('PRESENCE_ONLINE_FRIENDS_ONLY', 'false');
    try {
      const room = createRoom('seat-host');
      const { socket, handlers } = makeSocket(USER_A, 'Alice');
      setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
      const { io } = makeIo();
      friendIdsMock.mockResolvedValue([]);
      registerFriendInviteHandlers(io, socket, new Map([[USER_B, new Set(['sock-target'])]]), deps);
      const ack = vi.fn();
      await handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code, inviteId: 'i4' }, ack);
      expect(ack).toHaveBeenCalledWith(expect.objectContaining({ ok: true, delivered: true }));
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does not deliver an invite across a block, answering like an unreachable friend', async () => {
    const room = createRoom('seat-host');
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);
    blockStatusMock.mockResolvedValue('blocked');

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code, inviteId: 'invite-x' }, ack);

    expect(blockStatusMock).toHaveBeenCalledWith(USER_A, USER_B, 'friend:invite');
    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'recipient_unreachable' });
    expect(delivered.size).toBe(0);
  });

  it('fails closed: unreadable block state delivers nothing and answers with a generic retry code', async () => {
    const room = createRoom('seat-host');
    const { socket, handlers } = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_B, new Set(['sock-target'])]]);
    blockStatusMock.mockResolvedValue('unknown');

    registerFriendInviteHandlers(io, socket, socketsByUserId, deps);

    const ack = vi.fn();
    await handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code, inviteId: 'invite-y' }, ack);

    expect(ack).toHaveBeenCalledWith({ ok: false, error: 'invite_unavailable' });
    expect(delivered.size).toBe(0);
  });
});

describe('friend:invite:decline', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    blockStatusMock.mockResolvedValue('clear');
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    resetPendingFriendInvitesForTests();
  });

  /** USER_A (in a room) invites USER_B; returns the two sockets and a delivery log. */
  async function invited() {
    const room = createRoom('seat-host');
    const inviter = makeSocket(USER_A, 'Alice');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: inviter.socket.id, username: 'Alice', userId: USER_A }]);
    const { io, delivered } = makeIo();
    const socketsByUserId = new Map([[USER_A, new Set(['sock-inviter'])], [USER_B, new Set(['sock-invitee'])]]);
    registerFriendInviteHandlers(io, inviter.socket, socketsByUserId, deps);
    await inviter.handlers.get('friend:invite')?.({ toUserId: USER_B, roomCode: room.code }, vi.fn());
    const register = (userId: string | null) => {
      const s = makeSocket(userId, 'Bob');
      registerFriendInviteHandlers(io, s.socket, socketsByUserId, deps);
      return s;
    };
    const declinedFor = () => (delivered.get('sock-inviter') ?? []).filter((d) => d.event === 'friend:invite:declined');
    return { room, register, declinedFor };
  }

  it('tells the inviter when the invited player declines, once', async () => {
    const { room, register, declinedFor } = await invited();
    const invitee = register(USER_B);
    invitee.handlers.get('friend:invite:decline')?.({ toUserId: USER_A, roomCode: room.code });
    invitee.handlers.get('friend:invite:decline')?.({ toUserId: USER_A, roomCode: room.code });
    expect(declinedFor()).toHaveLength(1);
  });

  it('ignores a decline from a socket with no verified sign-in', async () => {
    const { room, register, declinedFor } = await invited();
    register(null).handlers.get('friend:invite:decline')?.({ toUserId: USER_A, roomCode: room.code });
    expect(declinedFor()).toHaveLength(0);
  });

  it('ignores a decline from a signed-in player who was not sent that invite', async () => {
    const { room, register, declinedFor } = await invited();
    register(USER_C).handlers.get('friend:invite:decline')?.({ toUserId: USER_A, roomCode: room.code });
    expect(declinedFor()).toHaveLength(0);
  });
});
