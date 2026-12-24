import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Server, Socket } from 'socket.io';
import { supabaseFetch } from '../supabaseUtils';
import {
  addSocket,
  isOnline,
  resetPresenceRegistry,
  socketsByUserId as registrySockets,
} from './presenceRegistry';
import {
  createRemoveSocketPresence,
  emitPresenceUpdateToFriends,
  registerPresenceHandlers,
  resetPresenceOnlineLimiterForTests,
} from './registerPresenceHandlers';

vi.mock('../supabaseUtils', () => ({
  supabaseFetch: vi.fn(),
}));

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const USER_C = '33333333-3333-4333-8333-333333333333';

const isUuidLike = (value: string | null | undefined): boolean =>
  Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
  );

const normalizeUserId = (value: unknown) =>
  typeof value === 'string' && value.trim() ? value.trim() : null;

type HandlerMap = Record<string, (...args: unknown[]) => unknown>;

function createSocketStub(overrides: { id?: string; data?: Record<string, unknown> } = {}): Socket {
  return {
    id: overrides.id ?? 'sock-1',
    data: overrides.data ?? {},
    on: vi.fn(),
  } as unknown as Socket;
}

function captureHandlers(socket: Socket): HandlerMap {
  const handlers: HandlerMap = {};
  vi.mocked(socket.on).mockImplementation((event: string, handler: (...args: unknown[]) => unknown) => {
    handlers[event] = handler;
    return socket;
  });
  return handlers;
}

/** Collects every presence:update emitted, with the socket it went to. */
function createIo() {
  const emitted: Array<{ socketId: string; event: string; payload: unknown }> = [];
  const io = {
    to: vi.fn((socketId: string) => ({
      emit: (event: string, payload: unknown) => { emitted.push({ socketId, event, payload }); },
    })),
  } as unknown as Server;
  return { io, emitted };
}

const ME = '99999999-9999-4999-8999-999999999999';

/** An identified socket for ME whose accepted friends are exactly `friendIds`. */
function identifiedWithFriends(friendIds: string[], id = 'sock-me') {
  const socket = createSocketStub({ id, data: { userId: ME } });
  const handlers = captureHandlers(socket);
  const { io } = createIo();
  vi.mocked(supabaseFetch).mockResolvedValue(friendIds.map((f, i) => ({ id: `row-${i}`, user_id: ME, friend_user_id: f })));
  registerPresenceHandlers(socket, { io, socketsByUserId: registrySockets, resolveSocketIdentity: vi.fn(), normalizeUserId, isUuidLike });
  const ask = async (payload: unknown) => {
    const cb = vi.fn();
    await handlers['presence:online'](payload, cb);
    return cb.mock.calls[0]?.[0] as { ok: boolean; onlineUserIds?: string[]; error?: string };
  };
  return { socket, handlers, ask };
}

beforeEach(() => {
  resetPresenceRegistry();
  resetPresenceOnlineLimiterForTests();
  vi.mocked(supabaseFetch).mockReset();
  vi.mocked(supabaseFetch).mockResolvedValue([]);
});

afterEach(() => {
  vi.restoreAllMocks();
  resetPresenceRegistry();
});

describe('createRemoveSocketPresence', () => {
  it('reports the last socket leaving, not every socket leaving', () => {
    addSocket(USER_A, 'sock-1');
    addSocket(USER_A, 'sock-2');

    const first = createRemoveSocketPresence(
      createSocketStub({ id: 'sock-1', data: { userId: USER_A } }),
      registrySockets,
      normalizeUserId,
    );
    expect(first()).toBe(false);
    expect(isOnline(USER_A)).toBe(true);

    const second = createRemoveSocketPresence(
      createSocketStub({ id: 'sock-2', data: { userId: USER_A } }),
      registrySockets,
      normalizeUserId,
    );
    expect(second()).toBe(true);
    expect(isOnline(USER_A)).toBe(false);
  });
});

describe('registerPresenceHandlers', () => {
  it('presence:identify registers the socket and announces the user online', async () => {
    const socket = createSocketStub({ id: 'sock-a' });
    const handlers = captureHandlers(socket);
    const cb = vi.fn();
    const { io } = createIo();

    registerPresenceHandlers(socket, {
      io,
      socketsByUserId: registrySockets,
      resolveSocketIdentity: vi.fn().mockResolvedValue({ username: 'Alice', userId: USER_A }),
      normalizeUserId,
      isUuidLike,
    });

    await handlers['presence:identify']({ username: 'Alice' }, cb);

    expect(cb).toHaveBeenCalledWith({ ok: true });
    expect(socket.data.userId).toBe(USER_A);
    expect(isOnline(USER_A)).toBe(true);
  });

  it('re-identifying an already-online user does not re-announce them', async () => {
    const { io } = createIo();
    const identify = async (socketId: string) => {
      const socket = createSocketStub({ id: socketId });
      const handlers = captureHandlers(socket);
      registerPresenceHandlers(socket, {
        io,
        socketsByUserId: registrySockets,
        resolveSocketIdentity: vi.fn().mockResolvedValue({ username: 'Alice', userId: USER_A }),
        normalizeUserId,
        isUuidLike,
      });
      await handlers['presence:identify']({}, vi.fn());
    };

    await identify('sock-a');
    const afterFirst = vi.mocked(supabaseFetch).mock.calls.length;

    // Reconnect / token rotation: same user, second socket.
    await identify('sock-b');

    // The friends lookup that backs the broadcast did not run again.
    expect(vi.mocked(supabaseFetch).mock.calls.length).toBe(afterFirst);
  });

  it('presence:identify returns ok:false when identity has no userId', async () => {
    const socket = createSocketStub();
    const handlers = captureHandlers(socket);
    const cb = vi.fn();
    const { io } = createIo();

    registerPresenceHandlers(socket, {
      io,
      socketsByUserId: registrySockets,
      resolveSocketIdentity: vi.fn().mockResolvedValue({ username: 'Guest', userId: null }),
      normalizeUserId,
      isUuidLike,
    });

    await handlers['presence:identify']({}, cb);

    expect(cb).toHaveBeenCalledWith({ ok: false });
    expect(registrySockets.size).toBe(0);
  });

  it('a failed/downgraded identify strips the previous account identity from the socket (logout, revoked token)', async () => {
    const socket = createSocketStub({ id: 'sock-a' });
    const handlers = captureHandlers(socket);
    const { io } = createIo();
    const resolve = vi
      .fn()
      .mockResolvedValueOnce({ username: 'Alice', userId: USER_A })
      .mockResolvedValueOnce({ username: 'Guest', userId: null });
    registerPresenceHandlers(socket, { io, socketsByUserId: registrySockets, resolveSocketIdentity: resolve, normalizeUserId, isUuidLike });

    await handlers['presence:identify']({ authToken: 'a' }, vi.fn());
    expect(socket.data.userId).toBe(USER_A);
    expect(registrySockets.get(USER_A)?.has('sock-a')).toBe(true);

    const cb = vi.fn();
    await handlers['presence:identify']({ userId: null, authToken: null }, cb);
    expect(cb).toHaveBeenCalledWith({ ok: false });
    expect(socket.data.userId).toBeUndefined();
    expect(socket.data.username).toBeUndefined();
    expect(registrySockets.get(USER_A)?.has('sock-a') ?? false).toBe(false);
  });

  it('presence:identify returns ok:false when resolveSocketIdentity throws', async () => {
    const socket = createSocketStub();
    const handlers = captureHandlers(socket);
    const cb = vi.fn();
    const { io } = createIo();

    registerPresenceHandlers(socket, {
      io,
      socketsByUserId: registrySockets,
      resolveSocketIdentity: vi.fn().mockRejectedValue(new Error('auth_failed')),
      normalizeUserId,
      isUuidLike,
    });

    await handlers['presence:identify']({}, cb);

    expect(cb).toHaveBeenCalledWith({ ok: false });
  });

  it('presence:online returns only friends who have connected sockets', async () => {
    addSocket(USER_A, 'sock-a');
    addSocket(USER_B, 'sock-b');
    const { ask } = identifiedWithFriends([USER_A, USER_C]);
    expect(await ask([USER_A, USER_C, 'bad id!'])).toEqual({ ok: true, onlineUserIds: [USER_A] });
  });

  it('presence:online does not reveal whether a non-friend is online', async () => {
    addSocket(USER_B, 'sock-b');
    const { ask } = identifiedWithFriends([USER_A]);
    expect(await ask([USER_B])).toEqual({ ok: true, onlineUserIds: [] });
  });

  it('presence:online answers an unidentified socket with nothing and never reads the registry', async () => {
    addSocket(USER_A, 'sock-a');
    const socket = createSocketStub();
    const handlers = captureHandlers(socket);
    const { io } = createIo();
    registerPresenceHandlers(socket, { io, socketsByUserId: registrySockets, resolveSocketIdentity: vi.fn(), normalizeUserId, isUuidLike });
    const cb = vi.fn();
    await handlers['presence:online']([USER_A], cb);
    expect(cb).toHaveBeenCalledWith({ ok: false, error: 'auth_required' });
    expect(supabaseFetch).not.toHaveBeenCalled();
  });

  it('presence:online fails closed when the friend list cannot be read', async () => {
    addSocket(USER_A, 'sock-a');
    const { ask } = identifiedWithFriends([USER_A]);
    vi.mocked(supabaseFetch).mockRejectedValue(new Error('db down'));
    expect(await ask([USER_A])).toEqual({ ok: false, error: 'presence_unavailable' });
  });

  it('presence:online is rate limited per account, across that account\'s sockets', async () => {
    addSocket(USER_A, 'sock-a');
    const one = identifiedWithFriends([USER_A], 'sock-1');
    let limited = 0;
    for (let i = 0; i < 80; i += 1) {
      const answer = await one.ask([USER_A]);
      if (!answer.ok) { expect(answer.error).toBe('rate_limited'); limited += 1; }
    }
    expect(limited).toBeGreaterThan(0);
    const two = identifiedWithFriends([USER_A], 'sock-2');
    expect((await two.ask([USER_A])).error).toBe('rate_limited');
  });

  it('PRESENCE_ONLINE_FRIENDS_ONLY=false restores the old unscoped answer (rollback)', async () => {
    vi.stubEnv('PRESENCE_ONLINE_FRIENDS_ONLY', 'false');
    try {
      addSocket(USER_B, 'sock-b');
      const socket = createSocketStub();
      const handlers = captureHandlers(socket);
      const { io } = createIo();
      registerPresenceHandlers(socket, { io, socketsByUserId: registrySockets, resolveSocketIdentity: vi.fn(), normalizeUserId, isUuidLike });
      const cb = vi.fn();
      await handlers['presence:online']([USER_B], cb);
      expect(cb).toHaveBeenCalledWith({ ok: true, onlineUserIds: [USER_B] });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('does NOT mark a user offline while another of their tabs is still connected', async () => {
    // Two tabs for the same user.
    addSocket(USER_A, 'sock-a');
    addSocket(USER_A, 'sock-b');
    // USER_B is a friend with a live socket, so any broadcast would reach them.
    addSocket(USER_B, 'sock-friend');
    vi.mocked(supabaseFetch).mockResolvedValue([{ user_id: USER_A, friend_user_id: USER_B }]);

    const { io, emitted } = createIo();
    const { handlePresenceDisconnect } = registerPresenceHandlers(
      createSocketStub({ id: 'sock-a', data: { userId: USER_A } }),
      {
        io,
        socketsByUserId: registrySockets,
        resolveSocketIdentity: vi.fn(),
        normalizeUserId,
        isUuidLike,
      },
    );

    handlePresenceDisconnect();
    await Promise.resolve();
    await Promise.resolve();

    expect(isOnline(USER_A)).toBe(true);
    expect(emitted.filter((e) => e.event === 'presence:update')).toHaveLength(0);
  });

  it('marks a user offline once their last socket disconnects', async () => {
    addSocket(USER_A, 'sock-a');
    addSocket(USER_B, 'sock-friend');
    vi.mocked(supabaseFetch).mockResolvedValue([{ user_id: USER_A, friend_user_id: USER_B }]);

    const { io, emitted } = createIo();
    const { handlePresenceDisconnect } = registerPresenceHandlers(
      createSocketStub({ id: 'sock-a', data: { userId: USER_A } }),
      {
        io,
        socketsByUserId: registrySockets,
        resolveSocketIdentity: vi.fn(),
        normalizeUserId,
        isUuidLike,
      },
    );

    handlePresenceDisconnect();
    await Promise.resolve();
    await Promise.resolve();

    expect(isOnline(USER_A)).toBe(false);
    expect(emitted).toContainEqual({
      socketId: 'sock-friend',
      event: 'presence:update',
      payload: { userId: USER_A, status: 'offline' },
    });
  });
});

describe('emitPresenceUpdateToFriends', () => {
  it('emits presence:update only to connected friend sockets', async () => {
    addSocket(USER_B, 'sock-friend');
    const { io, emitted } = createIo();

    vi.mocked(supabaseFetch).mockResolvedValue([
      { user_id: USER_A, friend_user_id: USER_B },
      { user_id: USER_A, friend_user_id: USER_C },
    ]);

    emitPresenceUpdateToFriends({ io, socketsByUserId: registrySockets }, USER_A, 'online');
    await Promise.resolve();
    await Promise.resolve();

    expect(emitted).toEqual([
      { socketId: 'sock-friend', event: 'presence:update', payload: { userId: USER_A, status: 'online' } },
    ]);
    expect(supabaseFetch).toHaveBeenCalledWith(
      `/rest/v1/friends?or=(user_id.eq.${encodeURIComponent(USER_A)},friend_user_id.eq.${encodeURIComponent(USER_A)})&status=eq.accepted&select=user_id,friend_user_id`,
    );
  });
});

describe('presence:identify in flight (Phase 4A)', () => {
  it('leaves a pending identify on the socket that settles once the user is set, or on failure', async () => {
    for (const outcome of ['ok', 'throws'] as const) {
      const socket = createSocketStub({ id: `sock-${outcome}` });
      const handlers = captureHandlers(socket);
      let finishResolve!: () => void;
      const resolveSocketIdentity = vi.fn(() => new Promise<{ username: string; userId: string | null }>((resolve, reject) => {
        finishResolve = () => (outcome === 'ok' ? resolve({ username: 'Alice', userId: USER_A }) : reject(new Error('auth down')));
      }));
      const { io } = createIo();
      registerPresenceHandlers(socket, { io, socketsByUserId: registrySockets, resolveSocketIdentity, normalizeUserId, isUuidLike });

      const done = handlers['presence:identify']({}, vi.fn());
      const pending = socket.data.identifyPending as Promise<void>;
      expect(pending).toBeInstanceOf(Promise);
      let settled = false;
      void pending.then(() => { settled = true; });
      await Promise.resolve();
      expect(settled).toBe(false);

      finishResolve();
      await done;
      await pending;
      expect(settled).toBe(true);
      expect(socket.data.userId).toBe(outcome === 'ok' ? USER_A : undefined);
    }
  });
});

describe('presence:identify display name', () => {
  async function identify(socket: Socket, resolved: { username: string; userId: string | null }) {
    const handlers = captureHandlers(socket);
    const { io } = createIo();
    registerPresenceHandlers(socket, {
      io,
      socketsByUserId: registrySockets,
      resolveSocketIdentity: async () => resolved,
      normalizeUserId,
      isUuidLike,
    });
    const cb = vi.fn();
    await handlers['presence:identify']({ userId: resolved.userId }, cb);
    return cb;
  }

  it('keeps an earlier real name when a later identify only got the neutral label', async () => {
    const socket = createSocketStub({ data: { userId: USER_A, username: 'RealName' } });
    await identify(socket, { username: 'Unknown player', userId: USER_A });
    expect(socket.data.username).toBe('RealName');
  });
});

describe('presence:online bounds', () => {
  it('looks at no more than a bounded number of ids per request, and only well-formed ones', async () => {
    const many = Array.from({ length: 5_000 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
    const lastId = many[many.length - 1]!;
    addSocket(many[0]!, 'sock-first');
    addSocket(lastId, 'sock-last');
    const { ask } = identifiedWithFriends(many);
    const answer = await ask([...many, 'bad id!', { id: 1 }]);
    expect(answer.ok).toBe(true);
    expect(answer.onlineUserIds).toEqual([many[0]]);
  });

  it('filters first (well-formed, unique) and then cuts at the bound', async () => {
    const valid = Array.from({ length: 150 }, (_, i) => `00000000-0000-4000-8000-${String(i + 1000).padStart(12, '0')}`);
    for (const id of valid) addSocket(id, `sock-${id}`);
    const { ask } = identifiedWithFriends(valid);
    // 250 entries: the first 100 are junk or repeats of the first valid id, then 150 distinct valid ids.
    const junkHead = Array.from({ length: 100 }, (_, i) => (i % 2 === 0 ? 'bad id!' : valid[0]!));
    const answer = await ask([...junkHead, ...valid]);
    expect(answer.onlineUserIds).toHaveLength(150);
    expect(new Set(answer.onlineUserIds)).toEqual(new Set(valid));
  });

  it('answers an empty list for a payload that is not an array', async () => {
    const { ask } = identifiedWithFriends([]);
    expect(await ask('x'.repeat(100_000))).toEqual({ ok: true, onlineUserIds: [] });
  });
});

describe('presence:online id forms', () => {
  it('answers for the id forms the client sends: account uuids and legacy or local non-uuid ids (when they are friends)', async () => {
    const legacy = ['guest_ab12cd', 'dev-user-1', 'alice'];
    addSocket(USER_A, 'sock-a');
    for (const id of legacy) addSocket(id, `sock-${id}`);
    const { ask } = identifiedWithFriends([USER_A, ...legacy]);
    expect(await ask([USER_A, ...legacy, 'x'.repeat(65), 'has space', 'semi;colon', ''])).toEqual({ ok: true, onlineUserIds: [USER_A, ...legacy] });
  });
});
