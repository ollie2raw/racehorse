/**
 * Guest sessions are unranked everywhere. Seat side: the real room handlers, game-over persistence and forfeit run; token
 * verification and the database are faked.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const U = '11111111-1111-4111-8111-111111111111';
const V = '22222222-2222-4222-8222-222222222222';

vi.mock('../platform/auth/authResolution', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../platform/auth/authResolution')>()),
  resolveAccessToken: async (token: string) => {
    const userId = token === 'stranger' ? '33333333-3333-4333-8333-333333333333' : token.startsWith('other') ? '22222222-2222-4222-8222-222222222222' : '11111111-1111-4111-8111-111111111111';
    return { kind: 'authenticated', userId, isAnonymous: token === 'guest' };
  },
}));
vi.mock('../supabaseUtils', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../supabaseUtils')>()),
  supabaseFetch: vi.fn(async (path: string) => {
    const id = /profiles\?id=eq\.([0-9a-f-]+)/.exec(path)?.[1];
    return id ? [{ id, username: 'p', glicko_rating: 1500, glicko_rd: 100, glicko_vol: 0.06 }] : [];
  }),
}));
// The legacy match log is a tracked file; keep the test from writing to it.
vi.mock('../stats/matchLog', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../stats/matchLog')>()),
  appendMatch: vi.fn().mockResolvedValue(undefined),
}));
const blocked = vi.hoisted(() => vi.fn());
vi.mock('../moderation/privateRoomSeatBlocks', () => ({ shouldRefuseNewPrivateSeat: blocked }));
const insertRanked = vi.hoisted(() => vi.fn());
vi.mock('../ranking/insertRankedGameIdempotent', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ranking/insertRankedGameIdempotent')>()),
  insertRankedGameIdempotent: insertRanked,
}));
vi.mock('../ranking/periodService', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../ranking/periodService')>()),
  processRealtimeMultiplayerGame: vi.fn().mockResolvedValue({ playerA: { delta: 0 }, playerB: { delta: 0 } }),
  processRealtimeSinglePlayerGame: vi.fn().mockResolvedValue(null),
}));

import { getRoom, resetRoomRuntimeForTests, startGame } from '../rooms';
import { createGameOverPersistScheduler } from '../realtime/gameOverPersistence';
import { registerPresenceHandlers } from '../social/registerPresenceHandlers';
import { resetPresenceRegistry, socketsByUserId } from '../social/presenceRegistry';
import { handleRoomPlayerDisconnect } from './registerRoomSessionHandlers';
import { registerRematchPregameHandlers } from './registerRematchPregameHandlers';
import { registerRoomJoinHandlers } from './registerRoomJoinHandlers';
import { registerRoomLifecycleHandlers } from './registerRoomLifecycleHandlers';
import { applyActiveMatchForfeit } from './roomForfeit';
import {
  broadcastStateUpdate,
  clearReconnectSeatsForRoom,
  getRoomRoster,
  initRoomSession,
  resetRoomSessionStoresForTests,
  waitForActiveGameOverPersist,
  type RoomSessionHandlerDeps,
} from './roomSession';
import { createRoomSocketAttach } from './roomSocketAttach';
import { resolveSocketIdentityFromConfig } from './socketIdentity';

const isUuidLike = (v: string | null | undefined) =>
  Boolean(v && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(v));
const text = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const normalizeUsername = (v: unknown) => text(v) ?? 'Guest';
const resolveSocketIdentity: RoomSessionHandlerDeps['resolveSocketIdentity'] = (config) =>
  resolveSocketIdentityFromConfig(config, {
    normalizeUsername,
    normalizeUserId: text,
    normalizeAuthToken: text,
    isUuidLike,
  });
const handlerDeps: RoomSessionHandlerDeps = {
  resolveSocketIdentity,
  normalizeUsername,
  normalizeUserId: text,
  tryHydrateMatchmakingRoomShell: async () => 'skipped',
  waitUntilMatchmakingRoomSocketsReady: async () => undefined,
  onAfterMatchStarted: async () => undefined,
  notifyRoomPlayersInGame: () => undefined,
  persistRoomMatchLog: async () => undefined,
};

let io: any;

function makeSocket(id: string) {
  const handlers = new Map<string, (...args: any[]) => unknown>();
  const socket: any = {
    id,
    data: {} as Record<string, unknown>,
    rooms: new Set<string>([id]),
    handlers,
    connected: true,
    join: (c: string) => { socket.rooms.add(c); },
    leave: (c: string) => { socket.rooms.delete(c); },
    emit: () => undefined,
    disconnect: () => undefined,
  };
  socket.on = (e: string, h: (...a: any[]) => unknown) => { handlers.set(e, h); return socket; };
  const attach = createRoomSocketAttach({ io, socket, handlerDeps });
  registerRoomJoinHandlers(io, socket, { handlerDeps, attachSocketToTrackedRoom: attach.attachSocketToTrackedRoom });
  registerRoomLifecycleHandlers(socket, {
    handlerDeps,
    leaveExistingSocketRooms: attach.leaveExistingSocketRooms,
    leaveTrackedRoom: attach.leaveTrackedRoom,
  });
  registerRematchPregameHandlers(io, socket, { handlerDeps });
  registerPresenceHandlers(socket, { io, socketsByUserId, resolveSocketIdentity, normalizeUserId: text, isUuidLike });
  io.sockets.sockets.set(id, socket);
  return socket;
}

const call = (s: any, event: string, ...args: unknown[]) =>
  new Promise<any>((resolve) => { void s.handlers.get(event)(...args, resolve); });
const cfg = (authToken: string, extra: Record<string, unknown> = {}) => ({
  username: authToken.startsWith('other') ? 'Bo' : 'Ann',
  userId: authToken.startsWith('other') ? V : U,
  authToken,
  ...extra,
});
const signedOut = { username: 'Ann', userId: 'guest_local_1' };

/** A private room with a running game: Ann (token `first`) against Bo, an account. */
async function startMatch(first: 'guest' | 'account') {
  const ann = makeSocket('ann-1');
  const bo = makeSocket('bo-1');
  const created = await call(ann, 'room:create', cfg(first, { skipPregameDraw: true }));
  const code = created.roomCode as string;
  expect((await call(bo, 'room:join', code, cfg('other'))).ok).toBe(true);
  await startGame(code, io);
  return { ann, bo, code, annSeat: created.you as string };
}

/** The account appears on the same socket (token change), then the transport drops and the same device rejoins. */
async function upgradeAndRejoin(ann: any, code: string) {
  expect((await call(ann, 'presence:identify', cfg('upgraded'))).ok).toBe(true);
  handleRoomPlayerDisconnect(io, ann);
  ann.connected = false;
  io.sockets.sockets.delete(ann.id);
  const again = makeSocket('ann-2');
  expect((await call(again, 'room:join', code, cfg('upgraded'))).ok).toBe(true);
  return again;
}

async function finishGame(code: string, winnerSeat: string) {
  const room = getRoom(code);
  room.state!.gameOver = true;
  room.state!.handOver = true;
  room.state!.winnerId = winnerSeat;
  broadcastStateUpdate(code);
  await waitForActiveGameOverPersist(code);
  await vi.waitFor(() => expect(getRoom(code).matchLogged).toBe(true));
}

const ratedPlayers = () => insertRanked.mock.calls.map(([row]) => row.playerId).sort();

describe('guest sessions are unranked everywhere (seats)', () => {
  beforeEach(() => {
    blocked.mockReset().mockResolvedValue(false);
    insertRanked.mockReset().mockResolvedValue({ isNew: true, game: { id: 'g' } });
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    resetPresenceRegistry();
    const sockets = new Map<string, unknown>();
    io = { sockets: { sockets, adapter: { rooms: new Map() } }, to: () => ({ emit: () => undefined }), emit: () => undefined };
    initRoomSession(io, { ...handlerDeps, onGameOver: createGameOverPersistScheduler(io) });
  });
  afterEach(() => { resetRoomSessionStoresForTests(); });

  it('two accounts are rated (control)', async () => {
    const { code, annSeat } = await startMatch('account');
    await finishGame(code, annSeat);
    expect(ratedPlayers()).toEqual([U, V]);
  });

  it('holds through an upgrade and rejoin: game over', async () => {
    const { ann, code, annSeat } = await startMatch('guest');
    await upgradeAndRejoin(ann, code);
    await finishGame(code, annSeat);
    expect(insertRanked).not.toHaveBeenCalled();
  });

  it('holds through an upgrade and rejoin: forfeit', async () => {
    const { ann, code, annSeat } = await startMatch('guest');
    const again = await upgradeAndRejoin(ann, code);
    const seat = getRoomRoster(code).find((p) => p.id === annSeat)!;
    await applyActiveMatchForfeit(io, again, code, seat);
    expect(getRoom(code).abandonedAt).toBeTruthy();
    expect(insertRanked).not.toHaveBeenCalled();
  });

  it('holds through a second drop after the upgrade', async () => {
    const { ann, code, annSeat } = await startMatch('guest');
    const again = await upgradeAndRejoin(ann, code);
    handleRoomPlayerDisconnect(io, again);
    io.sockets.sockets.delete(again.id);
    const third = makeSocket('ann-3');
    expect((await call(third, 'room:join', code, cfg('upgraded'))).you).toBe(annSeat);
    await finishGame(code, annSeat);
    expect(insertRanked).not.toHaveBeenCalled();
  });

  it.each([
    { name: 'guest session', config: cfg('guest') },
    { name: 'signed-out player', config: signedOut },
  ])('$name signing in before the game starts counts as an account game', async ({ config }) => {
    const ann = makeSocket('ann-1');
    const bo = makeSocket('bo-1');
    const created = await call(ann, 'room:create', { ...config, skipPregameDraw: true });
    const code = created.roomCode as string;
    await upgradeAndRejoin(ann, code);
    expect((await call(bo, 'room:join', code, cfg('other'))).ok).toBe(true);
    await startGame(code, io);
    await finishGame(code, created.you);
    expect(ratedPlayers()).toEqual([U, V]);
  });

  it.each([
    ['without upgrading', null],
    ['after upgrading and rejoining', 'rejoin'],
    ['after upgrading on the same connection', 'same'],
  ])('a seat a guest took stays unrated through a rematch %s', async (_label, upgrade) => {
    const { ann, bo, code, annSeat } = await startMatch('guest');
    let current = ann;
    if (upgrade === 'rejoin') current = await upgradeAndRejoin(ann, code);
    if (upgrade === 'same') await call(ann, 'presence:identify', cfg('upgraded'));
    await finishGame(code, annSeat);
    await call(current, 'game:rematch', code);
    expect(await call(bo, 'game:rematch', code)).toMatchObject({ ok: true, started: true });
    await finishGame(code, annSeat);
    expect(insertRanked).not.toHaveBeenCalled();
  });

  it('a rematch never seats one account twice', async () => {
    const { ann, bo, code, annSeat } = await startMatch('guest');
    expect((await call(ann, 'presence:identify', cfg('other'))).ok).toBe(true);
    await finishGame(code, annSeat);
    await call(ann, 'game:rematch', code);
    expect(await call(bo, 'game:rematch', code)).toMatchObject({ ok: true, started: true });
    await finishGame(code, annSeat);
    expect(insertRanked).not.toHaveBeenCalled();
    const ids = getRoomRoster(code).map((p) => p.userId).filter(Boolean);
    expect(ids).toEqual([V]);
  });

  it('an upgraded guest counts as an account in a new room (control)', async () => {
    const first = await startMatch('guest');
    await finishGame(first.code, first.annSeat);
    const ann = makeSocket('ann-new');
    const bo = makeSocket('bo-new');
    const created = await call(ann, 'room:create', cfg('upgraded', { skipPregameDraw: true }));
    expect((await call(bo, 'room:join', created.roomCode, cfg('other'))).ok).toBe(true);
    await startGame(created.roomCode, io);
    await finishGame(created.roomCode, created.you);
    expect(ratedPlayers()).toEqual([U, V]);
  });

  it('a seat that starts a game signed out stays unrated', async () => {
    const ann = makeSocket('ann-1');
    const bo = makeSocket('bo-1');
    const created = await call(ann, 'room:create', { ...signedOut, skipPregameDraw: true });
    const code = created.roomCode as string;
    expect((await call(bo, 'room:join', code, cfg('other'))).ok).toBe(true);
    await startGame(code, io);
    await upgradeAndRejoin(ann, code);
    await finishGame(code, created.you);
    expect(insertRanked).not.toHaveBeenCalled();
  });

  /** Bo's lobby with a second player in it who has not started a game. */
  async function lobby() {
    const bo = makeSocket('bo-1');
    const created = await call(bo, 'room:create', cfg('other', { skipPregameDraw: true }));
    const code = created.roomCode as string;
    const ann = makeSocket('ann-1');
    const joined = await call(ann, 'room:join', code, cfg('guest'));
    return { ann, code, annSeat: joined.you as string };
  }

  it.each([
    ['rejoins', true],
    ['leaves and comes back', false],
  ])('an upgraded guest who %s before the first game gets the block check', async (_label, dropOnly) => {
    const { ann, code } = await lobby();
    // The client identifies again when its token changes, before the connection drops.
    if (dropOnly) {
      await call(ann, 'presence:identify', cfg('upgraded'));
      handleRoomPlayerDisconnect(io, ann);
    } else await call(ann, 'room:create', cfg('guest'));
    io.sockets.sockets.delete(ann.id);
    blocked.mockResolvedValue(true);
    expect((await call(makeSocket('ann-2'), 'room:join', code, cfg('upgraded'))).ok).toBe(false);
    expect(getRoomRoster(code).map((p) => p.userId)).not.toContain(U);
  });

  it('an upgrade and rejoin in the lobby with the opponent\'s account does not seat it twice', async () => {
    const { ann, code } = await lobby();
    await call(ann, 'presence:identify', cfg('other'));
    handleRoomPlayerDisconnect(io, ann);
    io.sockets.sockets.delete(ann.id);
    await call(makeSocket('ann-2'), 'room:join', code, cfg('other'));
    expect(getRoomRoster(code).map((p) => p.userId).filter((id) => id === V)).toHaveLength(1);
  });

  it('a guest who leaves and comes back upgraded gets a new seat, as an account', async () => {
    const { ann, code, annSeat } = await lobby();
    await call(ann, 'room:create', cfg('guest'));
    const back = await call(makeSocket('ann-2'), 'room:join', code, cfg('upgraded'));
    expect(back.ok).toBe(true);
    expect(back.you).not.toBe(annSeat);
    await startGame(code, io);
    await finishGame(code, back.you);
    expect(ratedPlayers()).toEqual([U, V]);
  });

  it('with no reconnect hold left (as after a restart) the upgraded account cannot take the seat', async () => {
    const { ann, code, annSeat } = await startMatch('guest');
    handleRoomPlayerDisconnect(io, ann);
    io.sockets.sockets.delete(ann.id);
    clearReconnectSeatsForRoom(code);
    expect((await call(makeSocket('ann-2'), 'room:join', code, cfg('upgraded'))).ok).toBe(false);
    expect(getRoomRoster(code).find((p) => p.id === annSeat)?.userId).toBeNull();
  });

  describe('a player who signs in during a private game can always get back to their seat', () => {
    async function signedInPartway(first: Record<string, unknown>) {
      const ann = makeSocket('ann-1');
      const bo = makeSocket('bo-1');
      const created = await call(ann, 'room:create', { ...first, skipPregameDraw: true });
      const code = created.roomCode as string;
      expect((await call(bo, 'room:join', code, cfg('other'))).ok).toBe(true);
      await startGame(code, io);
      return { again: await upgradeAndRejoin(ann, code), code, seat: created.you as string };
    }

    it.each([
      { name: 'signed out', first: signedOut },
      { name: 'as a guest', first: cfg('guest') },
    ])('started $name: a new connection takes over before the old one is seen to drop', async ({ first }) => {
      const { code, seat } = await signedInPartway(first);
      const third = makeSocket('ann-3');
      expect(await call(third, 'room:join', code, cfg('upgraded'))).toMatchObject({ ok: true, you: seat });
      expect(getRoomRoster(code).find((p) => p.id === seat)).toMatchObject({ socketId: 'ann-3', userId: null });
      expect(getRoom(code).players).toHaveLength(2);
      await finishGame(code, seat);
      expect(insertRanked).not.toHaveBeenCalled();
    });

    it('a seen drop, then another drop, still finds the seat', async () => {
      const { again, code, seat } = await signedInPartway(signedOut);
      handleRoomPlayerDisconnect(io, again);
      io.sockets.sockets.delete(again.id);
      clearReconnectSeatsForRoom(code);
      expect((await call(makeSocket('ann-3'), 'room:join', code, cfg('upgraded'))).you).toBe(seat);
    });

    it('no other account can take it', async () => {
      const { code, seat } = await signedInPartway(signedOut);
      const stranger = { username: 'Ann', userId: '33333333-3333-4333-8333-333333333333', authToken: 'stranger' };
      expect((await call(makeSocket('cy-1'), 'room:join', code, stranger)).ok).toBe(false);
      expect((await call(makeSocket('bo-2'), 'room:join', code, cfg('other'))).you).not.toBe(seat);
      expect(getRoomRoster(code).find((p) => p.id === seat)?.socketId).toBe('ann-2');
    });
  });
});
