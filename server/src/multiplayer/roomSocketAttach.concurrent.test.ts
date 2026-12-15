/**
 * Concurrent attaches to one room must not lose each other's seat updates.
 *
 * The roster's socketId is the seat authority (resolveActorSeatId). The attach
 * path awaits (block lookup, 150 ms supersede sleep) between reading and
 * writing the roster; a write of a stale snapshot used to drop another
 * attach's seat or point a seat back at a dead socket. Interleavings are
 * controlled with deferred block-store promises and fake timers.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { blockStatusMock } = vi.hoisted(() => ({ blockStatusMock: vi.fn() }));
vi.mock('../moderation/blockStore', () => ({ blockStatus: blockStatusMock }));
vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: vi.fn(async () => []) };
});

import { createRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import {
  getRoomRoster,
  initRoomSession,
  resetRoomSessionStoresForTests,
  resolveActorSeatId,
  setRoomRoster,
} from './roomSession';
import { createRoomSocketAttach } from './roomSocketAttach';
import * as matchTerminalJoin from './matchTerminalJoin';
import * as roomEvents from '../roomEvents';

const HOST = '11111111-1111-4111-8111-111111111111';
const U_B = '22222222-2222-4222-8222-222222222222';
const U_C = '33333333-3333-4333-8333-333333333333';
const U_D = '44444444-4444-4444-8444-444444444444';

const handlerDeps = {
  resolveSocketIdentity: async () => ({ username: 'Guest', userId: null }),
  normalizeUsername: (v: unknown) => String(v ?? 'Guest'),
  normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
  tryHydrateMatchmakingRoomShell: async () => 'skipped' as const,
  waitUntilMatchmakingRoomSocketsReady: async () => undefined,
  onAfterMatchStarted: async () => undefined,
  notifyRoomPlayersInGame: () => undefined,
  persistRoomMatchLog: async () => undefined,
};

type Deferred = { promise: Promise<string>; resolve: (v: string) => void };
function deferred(): Deferred {
  let resolve!: (v: string) => void;
  const promise = new Promise<string>((r) => { resolve = r; });
  return { promise, resolve };
}

function makeIo() {
  return { sockets: { sockets: new Map<string, any>() }, to: vi.fn(() => ({ emit: vi.fn() })) } as any;
}

function makeSocket(socketId: string) {
  return {
    id: socketId,
    data: {} as Record<string, unknown>,
    rooms: new Set<string>([socketId]),
    leave: vi.fn(),
    join: vi.fn(),
    emit: vi.fn(),
    disconnect: vi.fn(),
    connected: true,
  } as any;
}

async function settle() {
  for (let i = 0; i < 10; i += 1) await vi.advanceTimersByTimeAsync(0);
}

describe('concurrent room attaches keep every seat', () => {
  let io: ReturnType<typeof makeIo>;

  function attach(socket: any, roomCode: string, userId: string, username = 'player') {
    io.sockets.sockets.set(socket.id, socket);
    const { attachSocketToTrackedRoom } = createRoomSocketAttach({ io, socket, handlerDeps });
    return attachSocketToTrackedRoom({ roomCode, username, userId, via: 'room:join', hydrateMatchmakingRoom: true });
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.restoreAllMocks();
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    io = makeIo();
    initRoomSession(io, { ...handlerDeps, onGameOver: () => null });
    vi.spyOn(matchTerminalJoin, 'resolveArchivedTerminalJoin').mockResolvedValue(null);
    blockStatusMock.mockReset();
    blockStatusMock.mockResolvedValue('clear');
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function hostRoom(): string {
    const room = createRoom('seat-host');
    setRoomRoster(room.code, [{ id: 'seat-host', socketId: 'sock-host', username: 'host', userId: HOST }]);
    return room.code;
  }

  function twoSeatRoom(): string {
    const room = createRoom('seat-a');
    joinRoom(room.code, 'seat-b');
    setRoomRoster(room.code, [
      { id: 'seat-a', socketId: 'sock-a-old', username: 'a', userId: HOST },
      { id: 'seat-b', socketId: 'sock-b-old', username: 'b', userId: U_B },
    ]);
    return room.code;
  }

  it('(1) two players taking new seats concurrently both keep their seat', async () => {
    // A 3-seat-looking race is impossible (2 seats), so: host seat + one joiner is the
    // only legal pair; use an empty-host room so BOTH seats are new.
    const room = createRoom('seat-host');
    const code = room.code;
    room.players.length = 0;
    setRoomRoster(code, []);
    const gateB = deferred();
    const gateC = deferred();
    // each attach consults blockStatus only if there are seated players; force a
    // consult by seating nobody and instead gating on the (empty) check via mock below
    blockStatusMock.mockImplementation(async (a: string) => (a === U_B ? gateB.promise : gateC.promise).then(() => 'clear'));
    // seed a ghost seat so shouldRefuseNewPrivateSeat actually awaits blockStatus
    room.players.push('seat-ghost');
    setRoomRoster(code, [{ id: 'seat-ghost', socketId: 'sock-ghost', username: 'g', userId: HOST }]);
    room.players.length = 0; // ghost no longer occupies an engine seat; roster still lists it

    const sB = makeSocket('sock-b');
    const sC = makeSocket('sock-c');
    const pB = attach(sB, code, U_B);
    const pC = attach(sC, code, U_C);
    await settle();
    gateB.resolve('x');
    gateC.resolve('x');
    await settle();
    await Promise.all([pB, pC]);

    const roster = getRoomRoster(code);
    const b = roster.find((p) => p.userId === U_B);
    const c = roster.find((p) => p.userId === U_C);
    expect(b?.socketId).toBe('sock-b');
    expect(c?.socketId).toBe('sock-c');
    expect(resolveActorSeatId(code, sB)).toBe(b?.id);
    expect(resolveActorSeatId(code, sC)).toBe(c?.id);
  });

  it('(2) both players reconnecting inside the supersede window map to their NEW sockets', async () => {
    const code = twoSeatRoom();
    const oldA = makeSocket('sock-a-old');
    const oldB = makeSocket('sock-b-old');
    io.sockets.sockets.set(oldA.id, oldA);
    io.sockets.sockets.set(oldB.id, oldB);
    const newA = makeSocket('sock-a-new');
    const newB = makeSocket('sock-b-new');

    const pA = attach(newA, code, HOST, 'a');
    await vi.advanceTimersByTimeAsync(100);
    const pB = attach(newB, code, U_B, 'b'); // migrates B while A is still asleep
    await settle();
    await vi.advanceTimersByTimeAsync(60); // A wakes (t=150) and writes; B still asleep
    await pA;
    // B's seat must already point at B's new socket: A may not clobber it.
    expect(getRoomRoster(code).find((p) => p.id === 'seat-b')?.socketId).toBe('sock-b-new');
    expect(resolveActorSeatId(code, newB)).toBe('seat-b');
    await vi.advanceTimersByTimeAsync(200);
    await pB;

    const roster = getRoomRoster(code);
    expect(roster.find((p) => p.id === 'seat-a')?.socketId).toBe('sock-a-new');
    expect(roster.find((p) => p.id === 'seat-b')?.socketId).toBe('sock-b-new');
    expect(resolveActorSeatId(code, newA)).toBe('seat-a');
    expect(resolveActorSeatId(code, newB)).toBe('seat-b');
    expect(() => resolveActorSeatId(code, oldA)).toThrow();
  });

  it('(3) a reconnect racing a brand-new join keeps both', async () => {
    const code = hostRoom();
    const gate = deferred();
    blockStatusMock.mockImplementation(() => gate.promise.then(() => 'clear'));
    const oldHost = makeSocket('sock-host');
    io.sockets.sockets.set(oldHost.id, oldHost);
    const newHost = makeSocket('sock-host-new');
    const joiner = makeSocket('sock-joiner');

    const pJoin = attach(joiner, code, U_B, 'b'); // parks in block lookup (snapshot [host])
    await settle();
    const pHost = attach(newHost, code, HOST, 'host'); // migrates, sleeps 150ms
    await settle();
    gate.resolve('x'); // joiner writes [host(old sock), joiner] from its stale snapshot
    await settle();
    await vi.advanceTimersByTimeAsync(200);
    await Promise.all([pJoin, pHost]);

    const roster = getRoomRoster(code);
    expect(roster.find((p) => p.userId === HOST)?.socketId).toBe('sock-host-new');
    expect(roster.find((p) => p.userId === U_B)?.socketId).toBe('sock-joiner');
    expect(resolveActorSeatId(code, newHost)).toBeTruthy();
    expect(resolveActorSeatId(code, joiner)).toBeTruthy();
  });

  it('(4) three racing joiners for a 2-seat room: exactly two seated, third refused', async () => {
    const code = hostRoom();
    const gate = deferred();
    blockStatusMock.mockImplementation(() => gate.promise.then(() => 'clear'));
    const sockets = [makeSocket('sock-b'), makeSocket('sock-c'), makeSocket('sock-d')];
    const users = [U_B, U_C, U_D];
    const results = sockets.map((s, i) =>
      attach(s, code, users[i]).then(() => 'ok', (e: Error) => e.message),
    );
    await settle();
    gate.resolve('x');
    await settle();
    const outcomes = await Promise.all(results);

    expect(outcomes.filter((o) => o === 'ok')).toHaveLength(1); // host holds the other seat
    expect(outcomes.filter((o) => /full/i.test(String(o)))).toHaveLength(2);
    const roster = getRoomRoster(code);
    expect(roster).toHaveLength(2);
    const winnerIdx = outcomes.indexOf('ok');
    expect(roster.find((p) => p.userId === users[winnerIdx])?.socketId).toBe(sockets[winnerIdx].id);
    expect(roster.some((p) => p.userId === HOST)).toBe(true);
  });

  it('(5) reconnect whose seat is removed during the supersede sleep appends no player_joined', async () => {
    // Pre-existing behaviour: the reconnect re-adds (resurrects) its own seat; this
    // test pins that it does so silently and leaves a consistent roster.
    const code = twoSeatRoom();
    const oldA = makeSocket('sock-a-old');
    io.sockets.sockets.set(oldA.id, oldA);
    const newA = makeSocket('sock-a-new');
    const eventSpy = vi.spyOn(roomEvents, 'appendRoomEvent');

    const pA = attach(newA, code, HOST, 'a');
    await settle();
    setRoomRoster(code, getRoomRoster(code).filter((p) => p.id !== 'seat-a'));
    await vi.advanceTimersByTimeAsync(200);
    await pA;

    expect(eventSpy.mock.calls.map((c) => (c[1] as { type: string }).type)).not.toContain('player_joined');
    const roster = getRoomRoster(code);
    expect(roster.filter((p) => p.id === 'seat-a')).toHaveLength(1);
    expect(roster.find((p) => p.id === 'seat-a')?.socketId).toBe('sock-a-new');
    expect(resolveActorSeatId(code, newA)).toBe('seat-a');
  });
});
