/**
 * The grace is armed when the hand is DEALT for any seat that has no live socket. A socket can drop after its seat is
 * taken but before the deal (a player who leaves the matchmaking screen right after the offer): the disconnect handler then
 * finds no game state and arms nothing, and the deal used to go ahead with an absent seat and no timer.
 * Real socket.io clients, fake timers (setTimeout/clearTimeout only), stubbed identity and persistence.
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
  isGraceExemptSeat,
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
async function waitFor(cond: () => boolean, label: string) {
  for (let i = 0; i < 3000 && !cond(); i++) await new Promise((r) => setImmediate(r));
  expect(cond(), label).toBe(true);
}

/**
 * A and B seated in a matchmaking-style room (ready-gated start); B's socket drops BEFORE the deal (the 24 ms drop); then A's
 * ready completes the gate and the room deals.
 */
async function seatedThenDropThenDeal(opts: { pregameDraw?: boolean } = {}) {
  const a = await mkClient();
  const b = await mkClient();
  const created = await ack(a, 'room:create', { username: 'A', userId: UA, skipPregameDraw: !opts.pregameDraw });
  const code = created.roomCode as string;
  const room = rooms.getRoom(code);
  room.matchmakingMatchId = 'mm-test'; // not a private room: `player:ready` starts the match when both seats are ready
  const joined = await ack(b, 'room:join', code, { username: 'B', userId: UB });
  room.matchStartReady.clear();
  await ack(b, 'player:ready', code);
  b.close();
  // The server has seen the drop (the seat is held for reconnect) but there is no game state yet, so nothing is armed.
  await new Promise((r) => setTimeout(r, 50));
  expect(listActiveDisconnectGraceSeats(code)).toHaveLength(0);
  expect(rooms.getRoom(code).state).toBeFalsy();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const readied = await ack(a, 'player:ready', code);
  expect(readied, JSON.stringify(readied)).toMatchObject({ ok: true });
  await waitFor(() => Boolean(rooms.getRoom(code).state), 'the room dealt');
  return { a, b, code, joined };
}

describe('grace at the deal', () => {
  it('arms the grace for a seat whose socket dropped before the deal, and tells the opponent', async () => {
    const { a, code, joined } = await seatedThenDropThenDeal();
    await waitFor(() => listActiveDisconnectGraceSeats(code).length === 1, 'grace armed at the deal');
    expect(listActiveDisconnectGraceSeats(code)).toEqual([joined.you]);
    await advance(10);
    const told = events(a, 'player:disconnected');
    expect(told).toHaveLength(1);
    expect(told[0].args[0]).toMatchObject({ playerId: joined.you, graceMs: DISCONNECT_GRACE_MS });
  }, 20_000);

  it('also arms it when the first state is the pre-game draw', async () => {
    const { a, code, joined } = await seatedThenDropThenDeal({ pregameDraw: true });
    await waitFor(() => listActiveDisconnectGraceSeats(code).length === 1, 'grace armed at the pre-game draw');
    expect(listActiveDisconnectGraceSeats(code)).toEqual([joined.you]);
    await advance(10);
    expect(events(a, 'player:disconnected')).toHaveLength(1);
  }, 20_000);

  it('then forfeits exactly once at 150s, nothing before', async () => {
    const { a, code } = await seatedThenDropThenDeal();
    await waitFor(() => listActiveDisconnectGraceSeats(code).length === 1, 'grace armed at the deal');
    await advance(TOTAL_MS - 1_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
    await advance(1_500);
    const abandoned = events(a, 'room:match_abandoned');
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0].args[0].abandonedForfeitReason).toBe('disconnect_timeout');
    expect(abandoned[0].args[0].winnerId).toBe(UA);
  }, 20_000);

  it('is cancelled when the dropped player re-attaches, and nothing is armed twice', async () => {
    const { a, code, joined } = await seatedThenDropThenDeal();
    await waitFor(() => listActiveDisconnectGraceSeats(code).length === 1, 'grace armed at the deal');
    await advance(20_000);
    const b2 = await mkClient();
    let done = false;
    const pending = ack(b2, 'room:join', code, { username: 'B', userId: UB }).then((v) => { done = true; return v; });
    for (let i = 0; i < 100 && !done; i += 1) await advance(200);
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.you).toBe(joined.you);
    expect(listActiveDisconnectGraceSeats(code)).toHaveLength(0);
    // Long past the whole grace window. Two connected players sitting idle are ended by the idle forfeit after 3:00 (see
    // idleForfeit.test.ts), so this test asserts what it is about: the disconnect grace never fires.
    await advance(400_000);
    const disconnectForfeits = events(a, 'room:match_abandoned').filter((e) => e.args[0].abandonedForfeitReason === 'disconnect_timeout');
    expect(disconnectForfeits).toHaveLength(0);
  }, 20_000);

  it('arms nothing when both players are connected at the deal', async () => {
    const a = await mkClient();
    const b = await mkClient();
    const created = await ack(a, 'room:create', { username: 'A', userId: UA, skipPregameDraw: true });
    await ack(b, 'room:join', created.roomCode, { username: 'B', userId: UB });
    await ack(b, 'player:ready', created.roomCode);
    const started = await ack(a, 'game:start', created.roomCode);
    expect(started.ok).toBe(true);
    await new Promise((r) => setTimeout(r, 50));
    expect(listActiveDisconnectGraceSeats(created.roomCode)).toHaveLength(0);
    expect(events(a, 'player:disconnected')).toHaveLength(0);
  }, 20_000);
});

describe('which seats are exempt from the grace at the deal', () => {
  it('bot, ghost and tournament seats are exempt; an ordinary seat is not', () => {
    expect(isGraceExemptSeat({ scheduledTournamentMatchId: null, matchmakingMatchId: null, config: {} } as never, 'bot:fritz:master')).toBe(true);
    expect(isGraceExemptSeat({ scheduledTournamentMatchId: null, matchmakingMatchId: null, config: {} } as never, 'ghost:abc')).toBe(true);
    expect(isGraceExemptSeat({ scheduledTournamentMatchId: 'tm1', matchmakingMatchId: null, config: {} } as never, '11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isGraceExemptSeat({ scheduledTournamentMatchId: null, matchmakingMatchId: 'm1', config: {} } as never, '11111111-1111-4111-8111-111111111111')).toBe(false);
    expect(isGraceExemptSeat({ scheduledTournamentMatchId: null, matchmakingMatchId: null, config: {} } as never, '11111111-1111-4111-8111-111111111111')).toBe(false);
  });
});
