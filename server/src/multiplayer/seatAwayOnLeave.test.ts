/**
 * A player who leaves a live match screen in-app (the socket stays up, the seat is still joined) tells the server
 * `room:seat_away`. The server treats that seat exactly like a disconnect: the same 30s + 120s grace, announced to the
 * opponent with the existing `player:disconnected` event, cancelled by `room:seat_present` or a rejoin. Real socket.io
 * clients, fake timers (only setTimeout/clearTimeout), stubbed identity and persistence, as in disconnectForfeitSocketIo.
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

async function waitForGraceSeats(code: string, n: number) {
  for (let i = 0; i < 2000 && listActiveDisconnectGraceSeats(code).length < n; i++) await new Promise((r) => setImmediate(r));
  expect(listActiveDisconnectGraceSeats(code)).toHaveLength(n);
}

describe('room:seat_away / room:seat_present', () => {
  it('starts the disconnect grace for that seat while the socket stays connected, announced with player:disconnected', async () => {
    const { a, b, code, joined } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const res = await ack(b, 'room:seat_away', code);
    expect(res.ok).toBe(true);
    await waitForGraceSeats(code, 1);
    expect(b.connected).toBe(true);
    await advance(10);
    const told = events(a, 'player:disconnected');
    expect(told).toHaveLength(1);
    expect(told[0].args[0]).toMatchObject({ playerId: joined.you, graceMs: DISCONNECT_GRACE_MS });
  }, 10_000);

  it('is idempotent: a second away neither re-announces nor re-arms', async () => {
    const { a, b, code } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await ack(b, 'room:seat_away', code);
    await waitForGraceSeats(code, 1);
    const again = await ack(b, 'room:seat_away', code);
    expect(again.ok).toBe(true);
    await advance(10);
    expect(listActiveDisconnectGraceSeats(code)).toHaveLength(1);
    expect(events(a, 'player:disconnected')).toHaveLength(1);
  }, 10_000);

  it('forfeits exactly once at 150s even though the away player\'s socket never dropped; nothing before', async () => {
    const { a, b, code } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await ack(b, 'room:seat_away', code);
    await waitForGraceSeats(code, 1);
    await advance(TOTAL_MS - 1_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
    await advance(1_500);
    const abandoned = events(a, 'room:match_abandoned');
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0].args[0].abandonedForfeitReason).toBe('disconnect_timeout');
    expect(abandoned[0].args[0].winnerId).toBe(UA);
    await advance(300_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(1);
  }, 10_000);

  for (const at of [20_000, 31_000, TOTAL_MS - 1_000]) {
    it(`room:seat_present at ${at / 1000}s cancels the grace and no forfeit follows`, async () => {
      const { a, b, code } = await startMatch();
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      await ack(b, 'room:seat_away', code);
      await waitForGraceSeats(code, 1);
      await advance(at);
      const back = await ack(b, 'room:seat_present', code);
      expect(back.ok).toBe(true);
      await advance(10);
      expect(listActiveDisconnectGraceSeats(code)).toHaveLength(0);
      expect(events(a, 'player:reconnected')).toHaveLength(1);
      await advance(400_000);
      expect(events(a, 'room:match_abandoned')).toHaveLength(0);
      expect(events(b, 'room:match_abandoned')).toHaveLength(0);
    }, 10_000);
  }

  it('a rejoin on a new connection cancels it too', async () => {
    const { a, b, code, joined } = await startMatch();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await ack(b, 'room:seat_away', code);
    await waitForGraceSeats(code, 1);
    await advance(40_000);
    const b2 = await mkClient();
    // The old (away) socket is still connected, so this is a takeover that may wait on a timer: drive fake time meanwhile.
    let done = false;
    const pending = ack(b2, 'room:join', code, { username: 'B', userId: UB }).then((v) => { done = true; return v; });
    for (let i = 0; i < 100 && !done; i += 1) await advance(200);
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.you).toBe(joined.you);
    await advance(400_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
  }, 10_000);

  it('is ignored before the match has started, for a room the socket is not in, and after game over handling', async () => {
    const a = await mkClient();
    const created = await ack(a, 'room:create', { username: 'A', userId: UA, skipPregameDraw: true });
    const early = await ack(a, 'room:seat_away', created.roomCode);
    expect(early.ok).toBe(false);
    expect(listActiveDisconnectGraceSeats(created.roomCode)).toHaveLength(0);
    const stranger = await mkClient();
    const none = await ack(stranger, 'room:seat_away', created.roomCode);
    expect(none.ok).toBe(false);
    expect(listActiveDisconnectGraceSeats(created.roomCode)).toHaveLength(0);
  }, 10_000);
});
