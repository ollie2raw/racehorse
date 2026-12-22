import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import * as rooms from '../rooms';
import { createReservedRoom, getRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import {
  hydrateGameActionReceiptsForRoom,
  resetGameActionIdempotencyForTests,
  snapshotGameActionReceiptsForRoom,
} from './gameActionIdempotency';
import {
  ensureSocketDataSeat,
  initRoomSession,
  resetRoomSessionStoresForTests,
  setRoomRoster,
} from './roomSession';
import * as roomSession from './roomSession';
import * as livePersistence from './roomLivePersistence';
import * as operationalTelemetry from '../operationalTelemetry';
import { registerGameplayActionHandlers } from './registerGameplayActionHandlers';
import { resetRoomGameplayLocksForTests } from './roomGameplayLock';

const flushMicrotasks = () => new Promise((resolve) => setTimeout(resolve, 0));

const t = (low: number, high: number) => ({ low: Math.min(low, high), high: Math.max(low, high) });

function mkStartedRoom(roomCode: string): GameState {
  return {
    config: {
      maxPips: 6,
      tilesPerPlayer: 7,
      deadTileCount: 2,
      scoringMultiple: 5,
      blockedHandRule: 'lowestPips',
      endHandBonus: 'sumOpponentPenalties',
      winningScore: 60,
    },
    playerIds: ['seat-1', 'seat-2'],
    players: {
      'seat-1': { id: 'seat-1', hand: [t(6, 5)], score: 0 },
      'seat-2': { id: 'seat-2', hand: [t(4, 4)], score: 0 },
    },
    board: null,
    boneyard: [t(1, 0)],
    deadTiles: [t(0, 0), t(1, 1)],
    currentPlayerIndex: 0,
    handNumber: 1,
    handOpen: true,
    handOver: false,
    gameOver: false,
    winnerId: null,
    consecutivePasses: 0,
    sequence: 5,
  };
}

function makeSocket(socketId: string, seatId: string) {
  const handlers = new Map<string, (...args: unknown[]) => void>();
  const socket = {
    id: socketId,
    data: { playerId: seatId } as Record<string, unknown>,
    rooms: new Set<string>([socketId]),
    on: (event: string, handler: (...args: unknown[]) => void) => {
      handlers.set(event, handler);
      return socket;
    },
    emit: vi.fn(),
  };
  return { socket: socket as any, handlers };
}

function makeIo() {
  return {
    sockets: { sockets: new Map(), adapter: { rooms: new Map() } },
    to: vi.fn(() => ({ emit: vi.fn(), except: vi.fn(() => ({ emit: vi.fn() })) })),
  } as any;
}


// Actions that reach a freshly restarted server before the room is back in memory and before the player's new socket has re-seated.
// Today the handler answers at once with "Room not found." / "Player seat not found for socket."; the player's tile snaps back with that text.
const deps = () => ({
  resolveSocketIdentity: async () => ({ username: 'P1', userId: 'u1' }),
  normalizeUsername: (v: unknown) => String(v ?? 'Guest'),
  normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
  tryHydrateMatchmakingRoomShell: async () => 'skipped' as const,
  waitUntilMatchmakingRoomSocketsReady: async () => undefined,
  onAfterMatchStarted: async () => undefined,
  notifyRoomPlayersInGame: () => undefined,
  persistRoomMatchLog: async () => undefined,
  maybeFinalizeTournamentMatch: vi.fn(),
});

/** What the server holds once the room is restored: a started two-seat room (the player's old seat is on the roster, bound to no live socket yet). */
function restoreRoom(roomCode: string) {
  createReservedRoom(roomCode);
  joinRoom(roomCode, 'seat-1');
  joinRoom(roomCode, 'seat-2');
  const room = getRoom(roomCode);
  room.players = ['seat-1', 'seat-2'];
  room.state = mkStartedRoom(roomCode);
  return room;
}

function stubAct(room: ReturnType<typeof restoreRoom>) {
  return vi.spyOn(rooms, 'act').mockImplementation(async () => {
    room.state!.sequence += 1;
    const version = { asyncStateVersion: room.asyncStateVersion, stateSequence: room.state!.sequence, eventSequence: room.eventSequence };
    const commitFence = { ...version, commitId: room.durability.targetFence.commitId };
    room.durability = {
      status: 'healthy', targetVersion: version, targetFence: commitFence, persistedVersion: version, persistedFence: commitFence,
      consecutiveFailures: 0, lastError: null, lastAttemptedAtMs: Date.now(), lastPersistedAtMs: Date.now(),
    };
    return { room, forcedDrawAnimation: undefined };
  });
}

describe('game:action right after a restart', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    resetRoomGameplayLocksForTests();
    resetGameActionIdempotencyForTests();
    initRoomSession(makeIo(), deps() as never);
    vi.spyOn(livePersistence, 'flushScheduledLiveRoomPersistence').mockResolvedValue({ flushedRoomCodes: [] });
    vi.spyOn(roomSession, 'broadcastStateUpdate').mockImplementation(() => {});
  });

  function mount(socketId: string) {
    const { socket, handlers } = makeSocket(socketId, '');
    delete socket.data.playerId; // a brand-new socket after the restart: no seat yet
    registerGameplayActionHandlers(makeIo(), socket, { handlerDeps: deps() as never });
    return { socket, handlers };
  }

  it('waits for the room to be restored and the seat to re-attach, then applies the action', async () => {
    const roomCode = 'RST1';
    const { handlers } = mount('sock-new');
    let room!: ReturnType<typeof restoreRoom>;
    vi.spyOn(livePersistence, 'ensureRoomHydrated').mockImplementation(async () => {
      await new Promise((r) => setTimeout(r, 40));
      room = restoreRoom(roomCode);
      stubAct(room);
      // the client's own room:join lands a little later and binds the new socket to its old seat
      setTimeout(() => setRoomRoster(roomCode, [{ id: 'seat-1', socketId: 'sock-new', username: 'P1', userId: 'u1' }]), 60);
      return { kind: 'hydrated', room, restoredRoster: [], durabilityRecoverable: true } as never;
    });
    const cb = vi.fn();
    await handlers.get('game:action')?.(roomCode, { type: 'PASS', requestId: 'rst-1' }, cb);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
  });

  it('a room that does not exist is still refused straight away with the old answer', async () => {
    const { handlers } = mount('sock-x');
    vi.spyOn(livePersistence, 'ensureRoomHydrated').mockResolvedValue({ kind: 'not_found' } as never);
    const cb = vi.fn();
    const t0 = Date.now();
    await handlers.get('game:action')?.('NOPE1', { type: 'PASS', requestId: 'rst-2' }, cb);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'Room not found.', code: 'not_active' }));
  });

  it('gives up after the bound with a clear, retryable answer when the seat never re-attaches', async () => {
    vi.stubEnv('GAME_ACTION_RESTORE_WAIT_MS', '300');
    const roomCode = 'RST3';
    const { handlers } = mount('sock-late');
    vi.spyOn(livePersistence, 'ensureRoomHydrated').mockImplementation(async () => {
      const room = restoreRoom(roomCode);
      return { kind: 'hydrated', room, restoredRoster: [], durabilityRecoverable: true } as never;
    });
    const cb = vi.fn();
    const t0 = Date.now();
    await handlers.get('game:action')?.(roomCode, { type: 'PASS', requestId: 'rst-3' }, cb);
    const waited = Date.now() - t0;
    expect(waited).toBeGreaterThanOrEqual(250);
    expect(waited).toBeLessThan(1500);
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: false, code: 'not_active', error: expect.stringMatching(/still restoring/i) }));
  });

  it('an unseated socket in a room created live (not restored) is refused at once: spectators and forged claims never wait', async () => {
    const roomCode = 'LIVE1';
    const room = restoreRoom(roomCode);
    stubAct(room);
    setRoomRoster(roomCode, [{ id: 'seat-1', socketId: 'sock-owner', username: 'P1', userId: 'u1' }]);
    const { handlers } = mount('sock-stranger');
    const hydrate = vi.spyOn(livePersistence, 'ensureRoomHydrated');
    const cb = vi.fn();
    const t0 = Date.now();
    await handlers.get('game:action')?.(roomCode, { type: 'PASS', requestId: 'live-1' }, cb);
    expect(Date.now() - t0).toBeLessThan(500);
    expect(hydrate).not.toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: false, code: 'unauthorized' }));
  });

  it('kill switch: GAME_ACTION_RESTORE_WAIT=false restores the old immediate answers and never touches the database', async () => {
    vi.stubEnv('GAME_ACTION_RESTORE_WAIT', 'false');
    const { handlers } = mount('sock-off');
    const hydrate = vi.spyOn(livePersistence, 'ensureRoomHydrated');
    const cb = vi.fn();
    await handlers.get('game:action')?.('RST4', { type: 'PASS', requestId: 'rst-4' }, cb);
    expect(hydrate).not.toHaveBeenCalled();
    expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: 'Room not found.' }));
  });

  it('one socket cannot start more than one wait at a time (no hydration amplification)', async () => {
    vi.stubEnv('GAME_ACTION_RESTORE_WAIT_MS', '300');
    const { handlers } = mount('sock-spam');
    const hydrate = vi.spyOn(livePersistence, 'ensureRoomHydrated').mockImplementation(() => new Promise(() => undefined));
    const acks = [vi.fn(), vi.fn(), vi.fn()];
    await Promise.all(acks.map((cb, i) => handlers.get('game:action')?.('RST5', { type: 'PASS', requestId: `rst-5-${i}` }, cb)));
    expect(hydrate).toHaveBeenCalledTimes(1);
    for (const cb of acks) expect(cb).toHaveBeenCalledWith(expect.objectContaining({ ok: false, error: expect.stringMatching(/still restoring/i) }));
  });
});
