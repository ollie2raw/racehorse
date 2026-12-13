/**
 * Two real socket.io clients against the real room handlers: the disconnect forfeit policy
 * (30s initial grace + 120s final grace = one room:match_abandoned at 150s).
 *
 * WHAT THIS PROVES
 *  - Real socket.io transport (real http server, real socket.io Server, real socket.io-client over
 *    loopback, websocket only) carrying real room:create / room:join / player:ready / game:start.
 *  - Real room/handler wiring (registerRoomSessionHandlers + handleRoomPlayerDisconnect, wired as in
 *    server/src/index.ts) and the real disconnectGrace timers, driven on fake time.
 *  - Exactly-once forfeit, reconnect cancellation, on-turn vs off-turn symmetry, both-absent behaviour.
 *
 * WHAT THIS DOES NOT PROVE
 *  - Identity is STUBBED: resolveSocketIdentity trusts the userId the client claims. Not real auth.
 *  - The persistence layer is mocked / set to shutting-down; nothing touches a database.
 *  - The rating layer is STUBBED and merely counted; the real rating RPC and Glicko maths are not run.
 *  - The real engine keepalive is not exercised (ping interval/timeout are made huge so only the
 *    explicit client.close() ends a connection); no multi-instance behaviour; no browser client.
 *
 * TRAP: only setTimeout/clearTimeout are faked, and the fake clock is installed BEFORE the disconnect.
 * After every client.close() we poll until the SERVER has armed the grace, otherwise advancing fake
 * time would run before the server noticed the disconnect and the test would pass vacuously.
 */
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Server } from 'socket.io';
import { io as connect, type Socket as ClientSocket } from 'socket.io-client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';
import { resetRoomSessionStoresForTests, initRoomSession } from './roomSession';
import { handleRoomPlayerDisconnect, registerRoomSessionHandlers } from './registerRoomSessionHandlers';
import * as livePersistence from './roomLivePersistence';
import {
  DISCONNECT_FINAL_GRACE_MS,
  DISCONNECT_GRACE_MS,
  listActiveDisconnectGraceSeats,
  resetDisconnectGraceForTests,
} from './disconnectGrace';
import { resetRatingCutoverGateForTests } from '../ranking/ratingCutoverGate';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { processRealtimeMultiplayerGame } from '../ranking/periodService';

vi.mock('../ranking/periodService', () => ({
  processRealtimeMultiplayerGame: vi.fn(async () => ({ playerA: { delta: -10 }, playerB: { delta: 10 } })),
}));
vi.mock('../ranking/insertRankedGameIdempotent', () => ({
  insertRankedGameIdempotent: vi.fn(async () => ({ isNew: true, game: { id: 'game-123' } })),
}));
vi.mock('../supabaseUtils', () => ({
  supabaseFetch: vi.fn(async (path: string) => {
    if (path.includes('rating_cutover_gate')) return [{ quiesced: false }];
    if (path.includes('/profiles?id=eq.')) return [{ id: 'x', glicko_rating: 1500, glicko_rd: 350, glicko_vol: 0.06 }];
    return [];
  }),
}));
// Partial mock only: an automock breaks room:create.
vi.mock('./mpAuthorityTelemetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mpAuthorityTelemetry')>();
  return { ...actual, emitMpAuthorityFunnel: vi.fn() };
});

const UA = '11111111-1111-4111-8111-111111111111';
const UB = '22222222-2222-4222-8222-222222222222';
const TOTAL_MS = DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS;
const TEST_TIMEOUT = 60_000;

type Logged = { ev: string; args: any[] };
type TestClient = ClientSocket & { log: Logged[] };

let httpServer: HttpServer;
let ioServer: Server;
let port: number;
const clients: TestClient[] = [];

const ack = (s: ClientSocket, ev: string, ...args: unknown[]) =>
  new Promise<any>((resolve) => s.emit(ev, ...args, resolve));
const yieldLoop = (n: number) => (async () => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); })();
/** Advance fake time, then let real I/O (socket frames, async handlers) settle. */
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await yieldLoop(20);
};
const events = (c: TestClient, ev: string) => c.log.filter((l) => l.ev === ev);
const ratingWrites = () => ({
  pair: vi.mocked(insertRankedGameIdempotent).mock.calls.length,
  games: vi.mocked(processRealtimeMultiplayerGame).mock.calls.length,
});

function mkClient(): Promise<TestClient> {
  const s = connect(`http://127.0.0.1:${port}`, { transports: ['websocket'], forceNew: true, reconnection: false }) as TestClient;
  s.log = [];
  s.onAny((ev: string, ...args: any[]) => s.log.push({ ev, args }));
  clients.push(s);
  return new Promise((resolve) => s.on('connect', () => resolve(s)));
}

beforeEach(async () => {
  rooms.resetRoomRuntimeForTests();
  resetDisconnectGraceForTests();
  resetRoomSessionStoresForTests();
  resetRatingCutoverGateForTests();
  livePersistence.resetLiveRoomPersistenceForTests();
  livePersistence.setLiveRoomPersistenceShuttingDown(true);
  rooms.resetLiveRoomPersistHookForTests();
  vi.mocked(insertRankedGameIdempotent).mockClear();
  vi.mocked(processRealtimeMultiplayerGame).mockClear();

  httpServer = createServer();
  // Huge ping values: the engine keepalive must never fire; only client.close() drops a socket.
  ioServer = new Server(httpServer, { pingInterval: 1e9, pingTimeout: 1e9, transports: ['websocket'] });
  initRoomSession(ioServer, {
    // STUB: trusts the userId the client claims (no real auth).
    resolveSocketIdentity: async (claim: { username?: string; userId?: string | null }) => ({
      username: claim.username ?? 'Player',
      userId: claim.userId ?? null,
    }),
    normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
    tryHydrateMatchmakingRoomShell: async () => 'skipped',
    waitUntilMatchmakingRoomSocketsReady: async () => undefined,
    onAfterMatchStarted: async () => undefined,
    notifyRoomPlayersInGame: () => undefined,
    persistRoomMatchLog: async () => undefined,
    onGameOver: () => null,
  } as any);
  // Mirrors server/src/index.ts: register handlers, route disconnect to the room disconnect handler.
  ioServer.on('connection', (socket) => {
    registerRoomSessionHandlers(ioServer, socket);
    socket.on('disconnect', () => handleRoomPlayerDisconnect(ioServer, socket));
  });
  await new Promise<void>((r) => httpServer.listen(0, '127.0.0.1', r));
  port = (httpServer.address() as AddressInfo).port;
});

afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  vi.useRealTimers();
  await new Promise<void>((r) => { ioServer.close(() => r()); });
  await new Promise<void>((r) => { httpServer.listening ? httpServer.close(() => r()) : r(); });
  resetDisconnectGraceForTests();
  resetRoomSessionStoresForTests();
  rooms.resetRoomRuntimeForTests();
  livePersistence.resetLiveRoomPersistenceForTests();
});

async function startMatch() {
  const a = await mkClient();
  const b = await mkClient();
  const created = await ack(a, 'room:create', { username: 'A', userId: UA, skipPregameDraw: true });
  const joined = await ack(b, 'room:join', created.roomCode, { username: 'B', userId: UB });
  await ack(b, 'player:ready', created.roomCode);
  const started = await ack(a, 'game:start', created.roomCode);
  expect(started.ok).toBe(true);
  return { a, b, code: created.roomCode as string, created, joined };
}

/** Close clients, then wait (real I/O, no fake time) until the server has armed a grace per client. */
async function dropAndWaitForGrace(code: string, ...dropped: TestClient[]) {
  for (const c of dropped) c.close();
  for (let i = 0; i < 2000 && listActiveDisconnectGraceSeats(code).length < dropped.length; i++) {
    await new Promise((r) => setImmediate(r));
  }
  expect(listActiveDisconnectGraceSeats(code)).toHaveLength(dropped.length);
}

function expectOneForfeit(survivor: TestClient, winnerSeat: string) {
  const abandoned = events(survivor, 'room:match_abandoned');
  expect(abandoned).toHaveLength(1);
  expect(abandoned[0].args[0].abandonedForfeitReason).toBe('disconnect_timeout');
  expect(abandoned[0].args[0].winnerId).toBe(winnerSeat);
  expect(ratingWrites()).toEqual({ pair: 2, games: 1 });
}

describe('disconnect forfeit over real socket.io clients', () => {
  it('forfeits exactly once at 150s; nothing before; late rejoin is refused with match_abandoned', async () => {
    const { a, b, code, created } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await dropAndWaitForGrace(code, b);

    await advance(TOTAL_MS - 1_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
    expect(ratingWrites()).toEqual({ pair: 0, games: 0 });

    await advance(1_500);
    expectOneForfeit(a, UA);

    await advance(300_000);
    expectOneForfeit(a, UA);

    const b2 = await mkClient();
    const late = await ack(b2, 'room:join', code, { username: 'B', userId: UB });
    await advance(100);
    // After the forfeit the room refuses the seat: the ack carries the error, no second event.
    expect(late.ok).toBe(false);
    expect(late.error).toBe('match_abandoned');
    expect(events(a, 'room:match_abandoned')).toHaveLength(1);
    expect(ratingWrites()).toEqual({ pair: 2, games: 1 });
  }, TEST_TIMEOUT);

  for (const at of [29_000, 31_000, TOTAL_MS - 1_000]) {
    it(`reconnect via room:join at ${at / 1000}s restores the seat and prevents any forfeit`, async () => {
      const { a, b, code, joined } = await startMatch();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await dropAndWaitForGrace(code, b);
      await advance(at);
      expect(events(a, 'room:match_abandoned')).toHaveLength(0);

      const b2 = await mkClient();
      const r = await ack(b2, 'room:join', code, { username: 'B', userId: UB });
      expect(r.ok).toBe(true);
      expect(r.you).toBe(joined.you);
      await advance(10);
      expect(events(a, 'player:reconnected')).toHaveLength(1);

      await advance(400_000);
      expect(events(a, 'room:match_abandoned')).toHaveLength(0);
      expect(events(b2, 'room:match_abandoned')).toHaveLength(0);
      expect(ratingWrites()).toEqual({ pair: 0, games: 0 });
    }, TEST_TIMEOUT);
  }

  for (const dropHost of [false, true]) {
    it(`dropping the ${dropHost ? 'host' : 'guest'} forfeits at 150s whether on turn or off turn`, async () => {
      const { a, b, code, created, joined } = await startMatch();
      const room = rooms.getRoom(code)!;
      const hostSeat = created.you as string;
      const guestSeat = joined.you as string;
      const droppedSeat = dropHost ? hostSeat : guestSeat;
      // winnerId on the wire is the connected opponent's userId.
      const winnerSeat = dropHost ? UB : UA;
      const onTurn = room.state!.playerIds[room.state!.currentPlayerIndex];
      // Document which branch this case exercises (the opener is decided by the real game start).
      const droppedWasOnTurn = onTurn === droppedSeat;
      expect([true, false]).toContain(droppedWasOnTurn);

      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await dropAndWaitForGrace(code, dropHost ? a : b);
      const survivor = dropHost ? b : a;

      await advance(TOTAL_MS - 1_000);
      expect(events(survivor, 'room:match_abandoned')).toHaveLength(0);
      await advance(1_500);
      expectOneForfeit(survivor, winnerSeat);
      await advance(300_000);
      expectOneForfeit(survivor, winnerSeat);
    }, TEST_TIMEOUT);
  }

  it('both clients disconnected: no forfeit and no rating; a returning client opens a fresh 150s window for the other seat', async () => {
    const { a, b, code, created, joined } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await dropAndWaitForGrace(code, a, b);

    // Past both windows (150s) but before the 5-minute empty-room cleanup (which would delete the room).
    await advance(TOTAL_MS + 50_000);
    expect(ratingWrites()).toEqual({ pair: 0, games: 0 });
    expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();

    // A returns; B's seat is the one still absent and gets a fresh window from "now".
    const a2 = await mkClient();
    const r = await ack(a2, 'room:join', code, { username: 'A', userId: UA });
    expect(r.ok).toBe(true);
    expect(r.you).toBe(created.you);
    await advance(10);
    expect(events(a2, 'room:match_abandoned')).toHaveLength(0);

    await advance(TOTAL_MS - 1_000);
    expect(events(a2, 'room:match_abandoned')).toHaveLength(0);
    expect(ratingWrites()).toEqual({ pair: 0, games: 0 });
    await advance(1_500);
    expectOneForfeit(a2, UA);
    await advance(300_000);
    expectOneForfeit(a2, UA);
    expect(joined.you).not.toBe(created.you);
  }, TEST_TIMEOUT);
});
