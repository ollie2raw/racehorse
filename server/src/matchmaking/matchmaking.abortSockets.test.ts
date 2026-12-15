/**
 * Real socket.io server + real socket.io-client sockets: the matchmaking abort must find EVERY live seated socket of each
 * pair member (a player who reconnected on a new socket and took the seat through a real `room:join` never re-sent
 * queue:join, so the ticket still names the dead socket). Only Supabase, persistence, ratings and blocks are stubbed.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';
import * as livePersistence from '../multiplayer/roomLivePersistence';
import * as matchTerminalJoin from '../multiplayer/matchTerminalJoin';
import { initRoomSession, resetRoomSessionStoresForTests } from '../multiplayer/roomSession';
import { registerRoomSessionHandlers } from '../multiplayer/registerRoomSessionHandlers';

const supabaseFetch = vi.fn(async (path: string, _opts?: unknown): Promise<unknown> =>
  path.startsWith('/rest/v1/profiles') ? [{ glicko_rating: 1500 }] : undefined);
vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: (path: string, opts?: unknown) => supabaseFetch(path, opts) };
});
vi.mock('../moderation/blockStore', async () => {
  const actual = await vi.importActual<typeof import('../moderation/blockStore')>('../moderation/blockStore');
  return { ...actual, listBlockCounterpartiesOrNull: vi.fn(async () => new Set<string>()) };
});
vi.mock('./persistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persistence')>();
  return { ...actual, recordMatchStart: vi.fn(async ({ roomCode }: { roomCode: string }) => ({ id: `mm-${roomCode}`, roomCode })) };
});

const mm = await import('./index');
const { getTicketBook } = await import('./ticketBook');

const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

type TestClient = ClientSocket & { log: Array<{ ev: string; args: any[] }> };
let httpServer: HttpServer;
let ioServer: Server;
let port: number;
const clients: TestClient[] = [];

async function waitFor(cond: () => boolean, what: string, ms = 4000): Promise<void> {
  const t0 = performance.now();
  while (!cond()) {
    if (performance.now() - t0 > ms) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 5));
  }
}
const settle = () => new Promise((r) => setTimeout(r, 120));

async function client(userId: string): Promise<TestClient> {
  const c = connect(`http://127.0.0.1:${port}`, {
    transports: ['websocket'], forceNew: true, reconnection: false, auth: { userId },
  }) as TestClient;
  c.log = [];
  c.onAny((ev, ...args) => c.log.push({ ev, args }));
  clients.push(c);
  await new Promise<void>((res, rej) => { c.once('connect', () => res()); c.once('connect_error', rej); });
  return c;
}
const ack = (s: ClientSocket, ev: string, payload: unknown = {}) => new Promise<any>((resolve) => s.emit(ev, payload, resolve));
const got = (c: TestClient, ev: string) => c.log.filter((l) => l.ev === ev).map((l) => l.args[0]);
const serverSocket = (c: ClientSocket) => ioServer.sockets.sockets.get(c.id as string);
const joinRoom = (c: TestClient, roomCode: string, userId: string) =>
  ack(c, 'room:join', { roomCode, userId, username: `u-${userId.slice(0, 4)}` });

const NEVER_DEALT = {
  abandonedUserId: null, winnerId: null, neverDealt: true, message: mm.NEVER_DEALT_MESSAGE, isTournament: false,
};

/** A and B queue and are offered. Returns their (first) clients and the room code. */
async function offered() {
  const a1 = await client(UA);
  const b = await client(UB);
  await ack(a1, 'queue:join');
  await ack(b, 'queue:join');
  await waitFor(() => got(a1, 'queue:matched').length === 1 && got(b, 'queue:matched').length === 1, 'offers');
  return { a1, b, code: got(a1, 'queue:matched')[0].roomCode as string };
}
/** A drops; A returns on a NEW socket and takes the seat through a real room:join (no queue:join). */
async function aReconnectsSeated(a1: TestClient, code: string) {
  a1.close();
  await waitFor(() => getTicketBook().get(UA)?.socketGone === true, 'server noticing the drop');
  const a2 = await client(UA);
  const r = await joinRoom(a2, code, UA);
  expect(r.ok, JSON.stringify(r)).toBe(true);
  expect(serverSocket(a2)!.data.roomId).toBe(code);
  expect(serverSocket(a2)!.rooms.has(code)).toBe(true);
  // The ticket still points at the dead socket: that is the whole defect.
  expect(getTicketBook().get(UA)!.socketId).not.toBe(a2.id);
  return a2;
}
function expectToldAbandoned(c: TestClient, code: string, reason: string) {
  expect(got(c, 'room:match_abandoned')).toEqual([{ roomCode: code, ...NEVER_DEALT }]);
  expect(got(c, 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason, requeued: false }]);
  const s = serverSocket(c)!;
  expect(s.rooms.has(code)).toBe(false);
  expect(s.data.roomId).toBeUndefined();
  expect(s.data.playerId).toBeUndefined();
}
function expectRoomGone(code: string, ...users: string[]) {
  expect(rooms.peekRoom(code)).toBeUndefined();
  for (const u of users) expect(getTicketBook().get(u)).toBeUndefined();
  const queued = mm.getMatchmakingQueueServiceForTests()!.list().map((p) => p.userId);
  for (const u of users) expect(queued).not.toContain(u);
}
/** The book reads the real clock through a captured Date.now, so "31 s later" is each offer's deadline moved 31 s back. */
async function pastDeadlineSweep() {
  for (const t of getTicketBook().list()) if (t.deadlineMs !== undefined) t.deadlineMs -= 31_000;
  await mm.sweepTickets(ioServer);
  await settle();
}

beforeEach(async () => {
  supabaseFetch.mockClear();
  rooms.resetRoomRuntimeForTests();
  resetRoomSessionStoresForTests();
  mm.resetMatchmakingRuntimeForTests();
  vi.spyOn(livePersistence, 'ensureRoomHydrated').mockResolvedValue({ kind: 'already_in_memory' } as any);
  vi.spyOn(matchTerminalJoin, 'resolveArchivedTerminalJoin').mockResolvedValue(null);
  httpServer = createServer();
  ioServer = new Server(httpServer, { transports: ['websocket'], pingInterval: 60_000, pingTimeout: 60_000 });
  initRoomSession(ioServer, {
    resolveSocketIdentity: async (claim: { username?: string; userId?: string | null }) => ({
      username: claim.username ?? 'Player', userId: claim.userId ?? null,
    }),
    normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
    tryHydrateMatchmakingRoomShell: async () => 'skipped',
    waitUntilMatchmakingRoomSocketsReady: async () => 'ready',
    onAfterMatchStarted: async () => undefined,
    notifyRoomPlayersInGame: () => undefined,
    persistRoomMatchLog: async () => undefined,
    onGameOver: () => null,
    abortMatchmakingMatchOnStartFailure: (roomCode: string, reason: string) => mm.abortMatchmakingMatchAndRequeue(roomCode, reason),
  } as any);
  ioServer.use((socket, next) => {
    const userId = socket.handshake.auth?.userId;
    if (typeof userId === 'string') { socket.data.userId = userId; socket.data.username = `u-${userId.slice(0, 4)}`; }
    next();
  });
  ioServer.on('connection', (socket) => {
    mm.registerMatchmakingHandlers(ioServer, socket, vi.fn());
    registerRoomSessionHandlers(ioServer, socket);
  });
  await new Promise<void>((res) => httpServer.listen(0, '127.0.0.1', res));
  port = (httpServer.address() as AddressInfo).port;
});

afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const c of clients.splice(0)) c.close();
  mm.resetMatchmakingRuntimeForTests();
  await new Promise<void>((res) => { ioServer.close(() => res()); });
  rooms.resetRoomRuntimeForTests();
  resetRoomSessionStoresForTests();
});

describe('abort reaches every seated socket of a participant', () => {
  it('seat_timeout: A reconnected on a new socket via room:join, B never seats: A is told and cleaned', async () => {
    const { a1, b, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    await pastDeadlineSweep();
    expectToldAbandoned(a2, code, 'seat_timeout');
    expectRoomGone(code, UA);
    // B never seated: told it was cancelled (the existing seat_timeout rule: not requeued).
    expect(got(b, 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'seat_timeout', requeued: false }]);
    expect(supabaseFetch.mock.calls.some(([p]) => String(p).includes('matchmaking_matches') && String(p).includes(`mm-${code}`))).toBe(true);
  });

  it('opponent_declined: B declines while A is seated on a reconnected socket', async () => {
    const { a1, b, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    expect(await ack(b, 'queue:decline', { roomCode: code })).toMatchObject({ ok: true });
    await settle();
    expectToldAbandoned(a2, code, 'opponent_declined');
    expectRoomGone(code, UA, UB);
  });

  it('opponent_declined: the DECLINER\'s other seated socket (second tab) is cleaned and told', async () => {
    const { b, code } = await offered();
    const b2 = await client(UB);
    expect((await joinRoom(b2, code, UB)).ok).toBe(true);
    expect(await ack(b, 'queue:decline', { roomCode: code })).toMatchObject({ ok: true });
    await settle();
    expectToldAbandoned(b2, code, 'opponent_declined');
    expect(got(b, 'room:match_abandoned')).toEqual([]); // the declining socket asked for this
    expectRoomGone(code, UB);
    // A never seated and still has a live search socket: requeued as before.
    expect(getTicketBook().get(UA)).toMatchObject({ state: 'queued' });
    expect(mm.getMatchmakingQueueServiceForTests()!.list().map((p) => p.userId)).toEqual([UA]);
  });

  it('sync_failed (M6): a seated reconnected socket is told and cleaned', async () => {
    const { a1, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    expect(await mm.abortMatchmakingMatchAndRequeue(code, 'match_sync_failed')).not.toBe('already_started');
    await settle();
    expectToldAbandoned(a2, code, 'sync_failed');
    expectRoomGone(code, UA);
  });

  it('server_error: a seated reconnected socket is told and cleaned', async () => {
    const { a1, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    await mm.abortMatchmakingMatchAndRequeue(code, 'something_else');
    await settle();
    expectToldAbandoned(a2, code, 'server_error');
    expectRoomGone(code, UA);
  });

  it('a participant with TWO live seated sockets (two tabs) is told on both, exactly once', async () => {
    const { a1, b, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    // A real second room:join would migrate the seat and evict a2, so the second tab is a live socket of the same account that
    // sits in the room channel (what a reconnect race leaves behind) without owning the seat.
    const a3 = await client(UA);
    serverSocket(a3)!.join(code);
    serverSocket(a3)!.data.roomId = code;
    await pastDeadlineSweep();
    // Both tabs are in the channel with A's identity (the second room:join migrated the seat but did not evict the first).
    for (const c of [a2, a3]) expectToldAbandoned(c, code, 'seat_timeout');
    expect(got(b, 'room:match_abandoned')).toEqual([]);
  });

  it('a non-participant in the room channel, or a socket with another userId, is never touched', async () => {
    const { a1, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    const c = await client(UC);
    serverSocket(c)!.join(code); // in the channel, not a participant
    const spectatorOfSameUser = await client(UB); // B's second socket, NOT in the channel
    await pastDeadlineSweep();
    expect(got(a2, 'room:match_abandoned')).toHaveLength(1);
    expect(got(c, 'room:match_abandoned')).toEqual([]);
    expect(got(c, 'queue:offer_cancelled')).toEqual([]);
    expect(serverSocket(c)!.rooms.has(code)).toBe(true);
    expect(got(spectatorOfSameUser, 'room:match_abandoned')).toEqual([]);
    expect(got(spectatorOfSameUser, 'queue:offer_cancelled')).toEqual([]);
  });

  it('both players seat after A reconnected: the match STARTS, tickets end started, no abort events', async () => {
    const { a1, b, code } = await offered();
    const a2 = await aReconnectsSeated(a1, code);
    expect((await joinRoom(b, code, UB)).ok).toBe(true);
    await waitFor(() => Boolean(rooms.peekRoom(code)?.state), 'the deal');
    await waitFor(() => getTicketBook().size() === 0, 'tickets ended');
    await pastDeadlineSweep();
    expect(rooms.peekRoom(code)?.state).toBeTruthy();
    for (const c of [a2, b]) {
      expect(got(c, 'room:match_abandoned')).toEqual([]);
      expect(got(c, 'queue:offer_cancelled')).toEqual([]);
    }
  });
});
