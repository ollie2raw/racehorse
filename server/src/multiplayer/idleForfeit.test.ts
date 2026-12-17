/**
 * Idle forfeit for rated Quick Match. A player who is CONNECTED but makes no move on their own turn gets a warning at 2:00 and
 * forfeits at 3:00 (server clock, standard rated loss through the existing forfeit path). Any move or a reconnect restarts the
 * clock. Never armed for private, guest, bot, ghost or tournament rooms.
 * Real socket.io clients, fake timers (setTimeout/clearTimeout only), stubbed identity and persistence (same harness as
 * graceAtDeal.test.ts).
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
import { resetDisconnectGraceForTests } from './disconnectGrace';
import { closeProcessAdmission, resetProcessLifecycleForTests } from '../platform/processLifecycle';
import { syncIdleForfeitClock } from './idleForfeitClock';
import * as roomForfeit from './roomForfeit';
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
vi.mock('./mpAuthorityTelemetry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./mpAuthorityTelemetry')>();
  return { ...actual, emitMpAuthorityFunnel: vi.fn() };
});

const UA = '11111111-1111-4111-8111-111111111111';
const UB = '22222222-2222-4222-8222-222222222222';
const WARN_MS = 120_000;
const FORFEIT_MS = 180_000;
const TEST_TIMEOUT = 60_000;

type Logged = { ev: string; args: any[] };
type TestClient = ClientSocket & { log: Logged[] };

let httpServer: HttpServer;
let ioServer: Server;
let port: number;
const clients: TestClient[] = [];

const ack = (s: ClientSocket, ev: string, ...args: unknown[]) =>
  new Promise<any>((resolve) => s.emit(ev, ...args, resolve));
const yieldLoop = async (n: number) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const advance = async (ms: number) => {
  await vi.advanceTimersByTimeAsync(ms);
  await yieldLoop(20);
};
const events = (c: TestClient, ev: string) => c.log.filter((l) => l.ev === ev);
const ratingWrites = () => vi.mocked(insertRankedGameIdempotent).mock.calls.length;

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
  ioServer = new Server(httpServer, { pingInterval: 1e9, pingTimeout: 1e9, transports: ['websocket'] });
  initRoomSession(ioServer, {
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
  resetProcessLifecycleForTests();
  resetRoomSessionStoresForTests();
  rooms.resetRoomRuntimeForTests();
  livePersistence.resetLiveRoomPersistenceForTests();
});

async function waitFor(cond: () => boolean, label: string) {
  for (let i = 0; i < 3000 && !cond(); i++) await new Promise((r) => setImmediate(r));
  expect(cond(), label).toBe(true);
}

type Dealt = { a: TestClient; b: TestClient; code: string; seatA: string; seatB: string; idle: TestClient; idleSeat: string; other: TestClient; otherUser: string };

/** Two connected account players dealt into a room. `matchmaking` false is a private room; `guestB` makes B a guest. */
async function dealt(opts: { matchmaking?: boolean; guestB?: boolean } = {}): Promise<Dealt> {
  const matchmaking = opts.matchmaking ?? true;
  const a = await mkClient();
  const b = await mkClient();
  const created = await ack(a, 'room:create', { username: 'A', userId: UA, skipPregameDraw: true });
  const code = created.roomCode as string;
  const room = rooms.getRoom(code);
  if (matchmaking) room.matchmakingMatchId = 'mm-test';
  const joined = await ack(b, 'room:join', code, { username: 'B', userId: opts.guestB ? undefined : UB });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  if (matchmaking) {
    room.matchStartReady.clear();
    await ack(b, 'player:ready', code);
    const readied = await ack(a, 'player:ready', code);
    expect(readied, JSON.stringify(readied)).toMatchObject({ ok: true });
  } else {
    await ack(b, 'player:ready', code);
    const started = await ack(a, 'game:start', code);
    expect(started.ok, JSON.stringify(started)).toBe(true);
  }
  await waitFor(() => Boolean(rooms.getRoom(code).state), 'the room dealt');
  const state = rooms.getRoom(code).state!;
  const seatA = created.you as string;
  const seatB = joined.you as string;
  const idleSeat = state.playerIds[state.currentPlayerIndex]!;
  const idleIsA = idleSeat === seatA;
  return {
    a, b, code, seatA, seatB,
    idle: idleIsA ? a : b, idleSeat,
    other: idleIsA ? b : a, otherUser: idleIsA ? UB : UA,
  };
}

/** The idle player's real move: the first legal play, else a draw. */
async function moveFor(client: TestClient, code: string, seat: string) {
  const play = rooms.getRoomLegalMoves(code, seat).find((m: any) => m.type === 'play') as any;
  const action = play ? { type: 'MOVE', move: { tile: play.tile, position: play.position }, requestId: `r-${Math.random()}` }
    : { type: 'DRAW', requestId: `r-${Math.random()}` };
  return ack(client, 'game:action', code, action);
}

describe('idle forfeit, rated Quick Match', () => {
  it('warns the room at 2:00 and not before', async () => {
    const { a, b, code, idleSeat } = await dealt();
    await advance(WARN_MS - 2_000);
    expect(events(a, 'idle:warning')).toHaveLength(0);
    expect(events(b, 'idle:warning')).toHaveLength(0);
    await advance(3_000);
    for (const c of [a, b]) {
      const warned = events(c, 'idle:warning');
      expect(warned).toHaveLength(1);
      expect(warned[0].args[0]).toMatchObject({ roomCode: code, playerId: idleSeat });
      expect(warned[0].args[0].forfeitInMs).toBeLessThanOrEqual(FORFEIT_MS - WARN_MS);
    }
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
  }, TEST_TIMEOUT);

  it('forfeits exactly once at 3:00 as a standard rated loss, and nothing before', async () => {
    const { a, b, code, idleSeat, otherUser } = await dealt();
    await advance(FORFEIT_MS - 2_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
    expect(ratingWrites()).toBe(0);
    await advance(3_000);
    for (const c of [a, b]) {
      const abandoned = events(c, 'room:match_abandoned');
      expect(abandoned).toHaveLength(1);
      expect(abandoned[0].args[0].abandonedForfeitReason).toBe('missed_turns');
      expect(abandoned[0].args[0].winnerId).toBe(otherUser);
    }
    expect(rooms.getRoom(code).abandonedAt).toBeTruthy();
    expect(rooms.getRoom(code).players).toContain(idleSeat);
    await advance(600_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(1);
    expect(ratingWrites()).toBe(2); // the pair of rows, written once
  }, TEST_TIMEOUT);

  it('a move after the warning restarts the clock: no forfeit at the old deadline', async () => {
    const { idle, code, idleSeat, a } = await dealt();
    await advance(WARN_MS + 10_000);
    expect(events(a, 'idle:warning')).toHaveLength(1);
    const moved = await moveFor(idle, code, idleSeat);
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    await advance(FORFEIT_MS - WARN_MS);
    expect(events(a, 'room:match_abandoned')).toHaveLength(0);
    expect(rooms.getRoom(code).abandonedAt).toBeFalsy();
  }, TEST_TIMEOUT);

  it('a reconnect restarts the clock from the reconnect, not from the original turn', async () => {
    const { idle, a, b, code, seatA, seatB, idleSeat } = await dealt();
    await advance(60_000);
    idle.close();
    await advance(20_000);
    const back = await mkClient();
    let done = false;
    const pending = ack(back, 'room:join', code, { username: idle === a ? 'A' : 'B', userId: idle === a ? UA : UB }).then((v) => { done = true; return v; });
    for (let i = 0; i < 100 && !done; i += 1) await advance(200);
    const r = await pending;
    expect(r.ok).toBe(true);
    expect(r.you).toBe(idleSeat);
    expect([seatA, seatB]).toContain(r.you);
    const other = idle === a ? b : a;
    await advance(FORFEIT_MS - 5_000);
    expect(events(other, 'room:match_abandoned')).toHaveLength(0);
    await advance(10_000);
    expect(events(other, 'room:match_abandoned')).toHaveLength(1);
  }, TEST_TIMEOUT);

  it('does not run while the player is disconnected: the disconnect grace owns that', async () => {
    const { idle, other } = await dealt();
    await advance(10_000);
    idle.close();
    await advance(100_000);
    expect(events(other, 'idle:warning')).toHaveLength(0);
  }, TEST_TIMEOUT);
});

describe('idle forfeit: who can restart whose clock, and what follows a move', () => {
  it('the OPPONENT reconnecting does not restart the idle player\'s clock', async () => {
    const { idle, other, a, b, code, otherUser } = await dealt();
    const otherName = other === a ? 'A' : 'B';
    await advance(100_000);
    other.close();
    await advance(5_000);
    const back = await mkClient();
    let done = false;
    const pending = ack(back, 'room:join', code, { username: otherName, userId: otherUser }).then((v) => { done = true; return v; });
    for (let i = 0; i < 100 && !done; i += 1) await advance(200);
    expect((await pending).ok).toBe(true);
    // 100s + 5s + the join loop is about 106s in; the original 3:00 is still about 74s away. A restart would put it at about 180s.
    await advance(FORFEIT_MS - 106_000 + 5_000);
    expect(events(idle, 'room:match_abandoned')).toHaveLength(1);
    expect(events(idle, 'room:match_abandoned')[0]!.args[0].abandonedForfeitReason).toBe('missed_turns');
    expect(events(idle, 'room:match_abandoned')[0]!.args[0].winnerId).toBe(otherUser);
    void b;
  }, TEST_TIMEOUT);

  it('after the idle player moves, the clock runs for whoever is to move next and forfeits THEM', async () => {
    const { idle, a, b, code, idleSeat, seatA } = await dealt();
    const moved = await moveFor(idle, code, idleSeat);
    expect(moved.ok, JSON.stringify(moved)).toBe(true);
    const st = rooms.getRoom(code).state!;
    const toMove = st.playerIds[st.currentPlayerIndex]!; // the same seat again after a scoring play or double, else the opponent
    const winnerUser = toMove === seatA ? UB : UA;
    await advance(FORFEIT_MS + 2_000);
    const abandoned = events(a, 'room:match_abandoned');
    expect(abandoned).toHaveLength(1);
    expect(abandoned[0]!.args[0].winnerId).toBe(winnerUser);
    expect(events(b, 'room:match_abandoned')).toHaveLength(1);
  }, TEST_TIMEOUT);

  it('a server that is closing forfeits nobody: the timers are process timers and stop with admission', async () => {
    const { a, b, code } = await dealt();
    await advance(60_000);
    closeProcessAdmission();
    await advance(FORFEIT_MS + 60_000);
    for (const c of [a, b]) {
      expect(events(c, 'idle:warning')).toHaveLength(0);
      expect(events(c, 'room:match_abandoned')).toHaveLength(0);
    }
    expect(rooms.getRoom(code).abandonedAt).toBeFalsy();
  }, TEST_TIMEOUT);
});

describe('idle forfeit is idempotent and survives a failed apply', () => {
  it('repeated state broadcasts and syncs never duplicate the warning or the forfeit', async () => {
    const { a, b, code } = await dealt();
    for (let i = 0; i < 25; i += 1) syncIdleForfeitClock(code);
    await advance(WARN_MS + 1_000);
    for (let i = 0; i < 25; i += 1) syncIdleForfeitClock(code);
    await advance(FORFEIT_MS - WARN_MS);
    expect(events(a, 'idle:warning')).toHaveLength(1);
    expect(events(b, 'idle:warning')).toHaveLength(1);
    expect(events(a, 'room:match_abandoned')).toHaveLength(1);
    expect(ratingWrites()).toBe(2);
  }, TEST_TIMEOUT);

  it('a forfeit that could not be applied is retried, then applied exactly once', async () => {
    const real = roomForfeit.applyActiveMatchForfeit;
    const spy = vi.spyOn(roomForfeit, 'applyActiveMatchForfeit')
      .mockRejectedValueOnce(new Error('forfeit_ownership_unproven: store down'))
      .mockImplementation(real);
    try {
      const { a, code } = await dealt();
      await advance(FORFEIT_MS + 1_000);
      expect(spy).toHaveBeenCalledTimes(1);
      expect(events(a, 'room:match_abandoned')).toHaveLength(0);
      expect(rooms.getRoom(code).abandonedAt).toBeFalsy();
      await advance(31_000);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(events(a, 'room:match_abandoned')).toHaveLength(1);
      await advance(600_000);
      expect(spy).toHaveBeenCalledTimes(2);
      expect(ratingWrites()).toBe(2);
    } finally {
      spy.mockRestore();
    }
  }, TEST_TIMEOUT);

  it('gives up after a bounded number of retries instead of looping forever', async () => {
    const spy = vi.spyOn(roomForfeit, 'applyActiveMatchForfeit').mockRejectedValue(new Error('store down'));
    try {
      await dealt();
      await advance(FORFEIT_MS + 1_000);
      await advance(10 * 60_000);
      expect(spy.mock.calls.length).toBeLessThanOrEqual(4);
      expect(spy.mock.calls.length).toBeGreaterThanOrEqual(2);
    } finally {
      spy.mockRestore();
    }
  }, TEST_TIMEOUT);
});

describe('IDLE_FORFEIT_ENABLED kill switch', () => {
  afterEach(() => { delete process.env.IDLE_FORFEIT_ENABLED; });

  it('exactly "false" turns it off: no warning, no forfeit, the match stays open', async () => {
    process.env.IDLE_FORFEIT_ENABLED = 'false';
    const { a, b, code } = await dealt();
    await advance(FORFEIT_MS + 120_000);
    for (const c of [a, b]) {
      expect(events(c, 'idle:warning')).toHaveLength(0);
      expect(events(c, 'room:match_abandoned')).toHaveLength(0);
    }
    expect(rooms.getRoom(code).abandonedAt).toBeFalsy();
  }, TEST_TIMEOUT);

  it.each(['true', '1', '0', 'off', 'no', 'FALSE', ' false', ''])('%j leaves it ON (only exactly "false" disables)', async (value) => {
    process.env.IDLE_FORFEIT_ENABLED = value;
    const { a } = await dealt();
    await advance(FORFEIT_MS + 1_000);
    expect(events(a, 'room:match_abandoned')).toHaveLength(1);
  }, TEST_TIMEOUT);

  it('flipping it off while a turn is already being timed stops that turn too (no restart needed)', async () => {
    const { a, b, code } = await dealt();
    await advance(WARN_MS - 10_000);
    process.env.IDLE_FORFEIT_ENABLED = 'false';
    await advance(FORFEIT_MS);
    for (const c of [a, b]) {
      expect(events(c, 'idle:warning')).toHaveLength(0);
      expect(events(c, 'room:match_abandoned')).toHaveLength(0);
    }
    expect(rooms.getRoom(code).abandonedAt).toBeFalsy();
  }, TEST_TIMEOUT);
});

describe('idle forfeit never applies outside rated Quick Match', () => {
  it('private rooms: no warning, no forfeit', async () => {
    const { a, b } = await dealt({ matchmaking: false });
    await advance(FORFEIT_MS + 60_000);
    for (const c of [a, b]) {
      expect(events(c, 'idle:warning')).toHaveLength(0);
      expect(events(c, 'room:match_abandoned')).toHaveLength(0);
    }
  }, TEST_TIMEOUT);

  it('a guest seat makes it unrated: no warning, no forfeit', async () => {
    const { a, b } = await dealt({ guestB: true });
    await advance(FORFEIT_MS + 60_000);
    for (const c of [a, b]) {
      expect(events(c, 'idle:warning')).toHaveLength(0);
      expect(events(c, 'room:match_abandoned')).toHaveLength(0);
    }
  }, TEST_TIMEOUT);
});
