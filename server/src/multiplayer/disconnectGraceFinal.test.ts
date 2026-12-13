import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import * as engine from '../game/engine';
import * as rooms from '../rooms';
import { createReservedRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import { createHydratedRoomDurabilityState, captureRoomDurabilityFence } from './roomDurability';
import * as livePersistence from './roomLivePersistence';
import { resetRoomSessionStoresForTests, setRoomRoster } from './roomSession';
import * as telemetry from './mpAuthorityTelemetry';
import { registerRoomJoinHandlers } from './registerRoomJoinHandlers';
import { issueGuestReconnectCapability } from './guestReconnectCapability';
import { withRoomGameplayLock } from './roomGameplayLock';
import {
  ATTACH_MARKER_TTL_MS,
  beginSeatAttachInFlight,
  clearDisconnectGraceForSeat,
  disconnectFinalErrorBackoffMs,
  DISCONNECT_DURABILITY_MAX_RETRIES,
  DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS,
  configureDisconnectGraceSeatResolver,
  DISCONNECT_FINAL_GRACE_MS,
  DISCONNECT_FINAL_RECHECK_MS,
  DISCONNECT_GRACE_MS,
  getDisconnectGracePhaseForSeat,
  hasActiveDisconnectGrace,
  listActiveDisconnectGraceSeats,
  onActivePlayerSocketDisconnect,
  onPlayerSocketRejoined,
  resetDisconnectGraceForTests,
} from './disconnectGrace';

const forfeitMock = vi.hoisted(() => vi.fn());
vi.mock('./roomForfeit', () => ({ applyActiveMatchForfeit: forfeitMock }));

const t = (low: number, high: number) => ({ low: Math.min(low, high), high: Math.max(low, high) });

function mkGameState(currentPlayerIndex: number): GameState {
  return {
    config: { maxPips: 6, tilesPerPlayer: 7, deadTileCount: 2, scoringMultiple: 5, blockedHandRule: 'lowestPips', endHandBonus: 'sumOpponentPenalties', winningScore: 60 },
    playerIds: ['seat-a', 'seat-b'],
    players: { 'seat-a': { id: 'seat-a', hand: [t(6, 5)], score: 0 }, 'seat-b': { id: 'seat-b', hand: [t(4, 4)], score: 0 } },
    board: { left: [t(6, 6)], right: [t(6, 3)] },
    boneyard: [t(1, 0)],
    deadTiles: [t(0, 0), t(1, 1)],
    currentPlayerIndex,
    handNumber: 1,
    handOpen: true,
    handOver: false,
    gameOver: false,
    winnerId: null,
    consecutivePasses: 0,
    sequence: 3,
  } as GameState;
}

function seedLiveRoom(roomCode: string, currentPlayerIndex: number, tournamentId?: string) {
  const room = createReservedRoom(roomCode);
  joinRoom(roomCode, 'seat-a');
  joinRoom(roomCode, 'seat-b');
  room.players = ['seat-a', 'seat-b'];
  room.state = mkGameState(currentPlayerIndex);
  room.disconnectExpiries = {};
  if (tournamentId) (room.config as any).tournamentId = tournamentId;
  room.durability = createHydratedRoomDurabilityState(room, captureRoomDurabilityFence(room));
  return room;
}

/** Seats in `live` have a connected socket; everyone else is absent. */
const live = new Set<string>();
function makeIo() {
  const roomEmit = vi.fn();
  const io = {
    sockets: { sockets: { get: (id: string) => (live.has(id.replace('sock-', '')) ? { id, connected: true } : undefined) } },
    to: vi.fn(() => ({ emit: roomEmit })),
  } as any;
  return { io, roomEmit };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('disconnectGrace: final phase', () => {
  let actSpy: ReturnType<typeof vi.spyOn>;
  let flushSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    vi.useFakeTimers();
    live.clear();
    forfeitMock.mockReset().mockResolvedValue({ winnerUserId: null });
    resetRoomRuntimeForTests();
    resetDisconnectGraceForTests();
    resetRoomSessionStoresForTests();
    rooms.resetLiveRoomPersistHookForTests();
    actSpy = vi.spyOn(rooms, 'act').mockImplementation(async (code) => {
      const room = rooms.getRoom(code);
      if (room.state) room.state = { ...room.state, sequence: room.state.sequence + 1 };
      return { room, forcedDrawAnimation: undefined } as any;
    });
    vi.spyOn(engine, 'getLegalMoves').mockReturnValue([{ type: 'pass' } as any]);
    vi.spyOn(engine, 'canDraw').mockReturnValue(false);
    flushSpy = vi.spyOn(livePersistence, 'flushScheduledLiveRoomPersistence').mockResolvedValue({ flushedRoomCodes: [] } as any);
    vi.spyOn(livePersistence, 'isLiveRoomDurablyRecoverable').mockReturnValue(true);
    configureDisconnectGraceSeatResolver((_code, seat) => `sock-${seat}`);
  });

  afterEach(() => {
    resetDisconnectGraceForTests();
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('initial expiry on turn: auto-pass, reconnect_timeout once, final armed', async () => {
    const room = seedLiveRoom('FIN1', 0);
    live.add('seat-b');
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN1', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    expect(roomEmit.mock.calls.filter((c) => c[0] === 'player:reconnect_timeout')).toHaveLength(1);
    expect(room.disconnectExpiries?.['seat-a']).toBe(1);
    expect(getDisconnectGracePhaseForSeat('FIN1', 'seat-a')).toBe('final');
  });

  it('initial expiry on turn auto-draws when pass is unavailable, then arms final', async () => {
    vi.spyOn(engine, 'getLegalMoves').mockReturnValue([]);
    vi.spyOn(engine, 'canDraw').mockReturnValue(true);
    seedLiveRoom('FIN2', 0);
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN2', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledWith('FIN2', 'seat-a', { type: 'DRAW' }, io, expect.any(Function));
    expect(getDisconnectGracePhaseForSeat('FIN2', 'seat-a')).toBe('final');
  });

  it('off-turn initial expiry does not act and still arms final (no strike, no event)', async () => {
    const room = seedLiveRoom('FIN3', 1);
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN3', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).not.toHaveBeenCalled();
    expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    expect(getDisconnectGracePhaseForSeat('FIN3', 'seat-a')).toBe('final');
  });

  it('no legal auto-action on turn still arms final', async () => {
    vi.spyOn(engine, 'getLegalMoves').mockReturnValue([]);
    vi.spyOn(engine, 'canDraw').mockReturnValue(false);
    seedLiveRoom('FIN4', 0);
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN4', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).not.toHaveBeenCalled();
    expect(getDisconnectGracePhaseForSeat('FIN4', 'seat-a')).toBe('final');
  });

  it('final expiry forfeits the absent seat exactly once with reason disconnect_timeout, and leaves no timers', async () => {
    seedLiveRoom('FIN5', 1);
    live.add('seat-b');
    const broadcast = vi.fn();
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN5', 'seat-a', io, broadcast);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(forfeitMock).toHaveBeenCalledWith(io, expect.anything(), 'FIN5', expect.objectContaining({ id: 'seat-a' }), 'disconnect_timeout', expect.any(Function));
    // nothing may follow room:match_abandoned from the grace handler
    expect(broadcast).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN5')).toBe(false);
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 3);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('final expiry forfeits even when the absent seat is on turn (no auto-act first)', async () => {
    seedLiveRoom('FIN6', 0);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN6', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('guest-vs-account room still reaches applyActiveMatchForfeit (rating is decided downstream)', async () => {
    seedLiveRoom('FIN7', 1);
    live.add('seat-b');
    const { io } = makeIo();
    const { initRoomSession, setRoomRoster } = await import('./roomSession');
    initRoomSession(io, { resolveSocketIdentity: async () => ({ username: 'x', userId: null }), normalizeUsername: (v: any) => String(v), normalizeUserId: (v: any) => (typeof v === 'string' ? v : null), tryHydrateMatchmakingRoomShell: async () => 'skipped' as const, waitUntilMatchmakingRoomSocketsReady: async () => undefined, onAfterMatchStarted: async () => undefined, notifyRoomPlayersInGame: () => undefined, persistRoomMatchLog: async () => undefined, onGameOver: () => null } as any);
    setRoomRoster('FIN7', [
      { id: 'seat-a', socketId: 'sock-seat-a', username: 'Guest', userId: null },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'Acct', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ]);
    configureDisconnectGraceSeatResolver((_code, seat) => `sock-${seat}`);
    onActivePlayerSocketDisconnect('FIN7', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(forfeitMock.mock.calls[0][3]).toEqual(expect.objectContaining({ id: 'seat-a', userId: null }));
    expect(forfeitMock.mock.calls[0][4]).toBe('disconnect_timeout');
  });

  it('reconnect during the initial phase cancels everything', async () => {
    seedLiveRoom('FIN8', 0);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN8', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS - 1000);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN8', io, 'seat-a', vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(actSpy).not.toHaveBeenCalled();
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN8')).toBe(false);
  });

  it('reconnect during the final phase cancels the forfeit', async () => {
    seedLiveRoom('FIN9', 1);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN9', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    expect(getDisconnectGracePhaseForSeat('FIN9', 'seat-a')).toBe('final');
    live.add('seat-a');
    onPlayerSocketRejoined('FIN9', io, 'seat-a', vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN9')).toBe(false);
  });

  it('reconnect while act is in flight: no strike, no reconnect_timeout, no final, no forfeit', async () => {
    const room = seedLiveRoom('FIN10', 0);
    live.add('seat-b');
    const gate = deferred();
    actSpy.mockImplementation(async (code: string) => {
      await gate.promise;
      return { room: rooms.getRoom(code) } as any;
    });
    const { io, roomEmit } = makeIo();
    const broadcast10 = vi.fn();
    onActivePlayerSocketDisconnect('FIN10', 'seat-a', io, broadcast10);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN10', io, 'seat-a', vi.fn());
    gate.resolve();
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 2);
    expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    // D2: the committed auto-act is still broadcast even though the seat came back mid-act
    expect(broadcast10).toHaveBeenCalledWith('FIN10');
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN10')).toBe(false);
  });

  it('reconnect while the durability flush is in flight: no strike, no event, no forfeit', async () => {
    const room = seedLiveRoom('FIN11', 0);
    live.add('seat-b');
    const gate = deferred();
    flushSpy.mockImplementation((async () => { await gate.promise; return { flushedRoomCodes: [] }; }) as any);
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN11', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN11', io, 'seat-a', vi.fn());
    gate.resolve();
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 2);
    expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN11')).toBe(false);
  });

  it('a stale handler (the seat was rescheduled mid-await) neither strikes, emits, nor arms final', async () => {
    const room = seedLiveRoom('FIN12', 0);
    live.add('seat-b');
    const gate = deferred();
    actSpy.mockImplementation(async (code: string) => {
      await gate.promise;
      return { room: rooms.getRoom(code) } as any;
    });
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN12', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    // New disconnect cycle bumps the token while the old handler is awaiting.
    onActivePlayerSocketDisconnect('FIN12', 'seat-a', io, vi.fn());
    gate.resolve();
    await vi.advanceTimersByTimeAsync(1);
    expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    expect(getDisconnectGracePhaseForSeat('FIN12', 'seat-a')).toBe('initial');
    expect(listActiveDisconnectGraceSeats('FIN12')).toEqual(['seat-a']);
  });

  it('a final timer that fires while the gameplay lock is held no-ops if the seat rejoins before it runs', async () => {
    seedLiveRoom('FIN13', 1);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN13', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    const gate = deferred();
    const held = withRoomGameplayLock('FIN13', () => gate.promise);
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN13', io, 'seat-a', vi.fn());
    gate.resolve();
    await held;
    await vi.advanceTimersByTimeAsync(10);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('reconnect after the first expiry emits player:reconnected and resets strikes; repeat call is idempotent', async () => {
    const room = seedLiveRoom('FIN14', 0);
    live.add('seat-b');
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN14', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    roomEmit.mockClear();
    live.add('seat-a');
    onPlayerSocketRejoined('FIN14', io, 'seat-a', vi.fn());
    onPlayerSocketRejoined('FIN14', io, 'seat-a', vi.fn());
    expect(roomEmit.mock.calls.filter((c) => c[0] === 'player:reconnected')).toHaveLength(1);
    expect(room.disconnectExpiries?.['seat-a']).toBe(0);
    expect(hasActiveDisconnectGrace('FIN14')).toBe(false);
  });

  it('repeated disconnect/reconnect cycles leave exactly one entry and never a stale forfeit', async () => {
    seedLiveRoom('FIN15', 1);
    live.add('seat-b');
    const { io } = makeIo();
    for (let i = 0; i < 3; i += 1) {
      live.delete('seat-a');
      onActivePlayerSocketDisconnect('FIN15', 'seat-a', io, vi.fn());
      onActivePlayerSocketDisconnect('FIN15', 'seat-a', io, vi.fn());
      expect(listActiveDisconnectGraceSeats('FIN15')).toEqual(['seat-a']);
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + 5000);
      live.add('seat-a');
      onPlayerSocketRejoined('FIN15', io, 'seat-a', vi.fn());
      expect(listActiveDisconnectGraceSeats('FIN15')).toEqual([]);
    }
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 2);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('both players absent: no forfeit at final expiry and no timers; a later attach arms the other seat', async () => {
    seedLiveRoom('FIN16', 1);
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN16', 'seat-a', io, vi.fn());
    onActivePlayerSocketDisconnect('FIN16', 'seat-b', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS + 1000);
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN16')).toBe(false);

    live.add('seat-a');
    onPlayerSocketRejoined('FIN16', io, 'seat-a', vi.fn());
    expect(getDisconnectGracePhaseForSeat('FIN16', 'seat-b')).toBe('initial');
    expect(listActiveDisconnectGraceSeats('FIN16')).toEqual(['seat-b']);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(forfeitMock.mock.calls[0][3]).toEqual(expect.objectContaining({ id: 'seat-b' }));
  });

  it('rejoin does not re-arm when the opponent is connected or already has an entry', () => {
    seedLiveRoom('FIN17', 0);
    live.add('seat-a');
    live.add('seat-b');
    const { io } = makeIo();
    onPlayerSocketRejoined('FIN17', io, 'seat-a', vi.fn());
    expect(hasActiveDisconnectGrace('FIN17')).toBe(false);
    live.delete('seat-b');
    onActivePlayerSocketDisconnect('FIN17', 'seat-b', io, vi.fn());
    const before = getDisconnectGracePhaseForSeat('FIN17', 'seat-b');
    onPlayerSocketRejoined('FIN17', io, 'seat-a', vi.fn());
    expect(listActiveDisconnectGraceSeats('FIN17')).toEqual(['seat-b']);
    expect(getDisconnectGracePhaseForSeat('FIN17', 'seat-b')).toBe(before);
  });

  it('legacy_league room keeps the initial grace + auto-act but is never armed for final nor forfeited', async () => {
    seedLiveRoom('FIN18', 0, 'league-1');
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN18', 'seat-a', io, vi.fn());
    expect(getDisconnectGracePhaseForSeat('FIN18', 'seat-a')).toBe('initial');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    expect(hasActiveDisconnectGrace('FIN18')).toBe(false);
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 2);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('scheduled_tournament room still gets no timer at all (turn_clock policy)', () => {
    const room = seedLiveRoom('FIN19', 0);
    (room as any).scheduledTournamentMatchId = 'match-1';
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN19', 'seat-a', io, vi.fn());
    expect(hasActiveDisconnectGrace('FIN19')).toBe(false);
    expect(roomEmit).toHaveBeenCalledWith('player:disconnected', { playerId: 'seat-a', graceMs: null, policy: 'turn_clock' });
  });

  it('clearDisconnectGraceForSeat (room:leave path) removes the seat entry and stops its forfeit', async () => {
    seedLiveRoom('FIN20', 1);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN20', 'seat-a', io, vi.fn());
    expect(clearDisconnectGraceForSeat('FIN20', 'seat-a')).toBe(true);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('a refused (null) forfeit while the match is over/abandoned stops: no retry, no re-arm', async () => {
    const room = seedLiveRoom('FIN21', 1);
    live.add('seat-b');
    forfeitMock.mockImplementation(async () => { room.state = { ...room.state!, gameOver: true } as GameState; return null; });
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN21', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(hasActiveDisconnectGrace('FIN21')).toBe(false);
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_RECHECK_MS * 10);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('a refused forfeit while gameOver is rolled back re-arms a short re-check and forfeits then', async () => {
    seedLiveRoom('FIN22', 1);
    live.add('seat-b');
    forfeitMock.mockResolvedValueOnce(null).mockResolvedValue({ winnerUserId: null });
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN22', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(getDisconnectGracePhaseForSeat('FIN22', 'seat-a')).toBe('final');
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_RECHECK_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(2);
    expect(hasActiveDisconnectGrace('FIN22')).toBe(false);
  });

  it('D2: a game-ending auto-act whose seat reconnected mid-act is still broadcast (so the game over can be finalized)', async () => {
    const room = seedLiveRoom('FIN30', 0);
    live.add('seat-b');
    const gate = deferred();
    actSpy.mockImplementation(async (code: string) => {
      await gate.promise;
      const r = rooms.getRoom(code);
      r.state = { ...r.state!, handOver: true, gameOver: true, sequence: r.state!.sequence + 1 } as GameState;
      return { room: r } as any;
    });
    const { io, roomEmit } = makeIo();
    const broadcast = vi.fn();
    onActivePlayerSocketDisconnect('FIN30', 'seat-a', io, broadcast);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN30', io, 'seat-a', vi.fn());
    gate.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(broadcast).toHaveBeenCalledWith('FIN30');
    expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
  });

  it('D1: the guard handed to the forfeit turns false if the seat reattaches during the forfeit await', async () => {
    const room = seedLiveRoom('FIN31', 1);
    live.add('seat-b');
    const gate = deferred();
    let guardResult: boolean | null = null;
    forfeitMock.mockImplementation(async (...args: any[]) => {
      expect(args[5]()).toBe(true);
      await gate.promise; // stands in for the rating-cutover fence await
      guardResult = args[5]();
      return guardResult ? { winnerUserId: null } : null;
    });
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN31', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    live.add('seat-a');
    onPlayerSocketRejoined('FIN31', io, 'seat-a', vi.fn());
    gate.resolve();
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(guardResult).toBe(false);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(room.abandonedAt).toBeUndefined();
    expect(roomEmit).not.toHaveBeenCalledWith('room:match_abandoned', expect.anything());
    expect(hasActiveDisconnectGrace('FIN31')).toBe(false);
  });

  it('D4: a throwing forfeit (e.g. quiesced) retries with escalating backoff up to the cap, then leaves no entry and re-arms on the opponent attach', async () => {
    const telemetrySpy = vi.spyOn(telemetry, 'emitMpAuthorityFunnel').mockImplementation((() => undefined) as any);
    seedLiveRoom('FIN32', 1);
    live.add('seat-b');
    forfeitMock.mockRejectedValue(new Error('rating_cutover_quiesced'));
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN32', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(disconnectFinalErrorBackoffMs(0) - 1);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(forfeitMock).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(disconnectFinalErrorBackoffMs(1));
    expect(forfeitMock).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    expect(forfeitMock).toHaveBeenCalledTimes(1 + DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS);
    expect(hasActiveDisconnectGrace('FIN32')).toBe(false);
    expect(telemetrySpy).toHaveBeenCalledWith(
      'private_disconnect_auto_act_paused',
      expect.objectContaining({ extra: expect.objectContaining({ phase: 'final_forfeit_gave_up' }) }),
    );
    // next attach by the opponent re-arms the absent seat
    onPlayerSocketRejoined('FIN32', io, 'seat-b', vi.fn());
    expect(getDisconnectGracePhaseForSeat('FIN32', 'seat-a')).toBe('initial');
  });

  it('D4: a transient failure that then succeeds forfeits once', async () => {
    seedLiveRoom('FIN33', 1);
    live.add('seat-b');
    forfeitMock.mockRejectedValueOnce(new Error('boom')).mockResolvedValue({ winnerUserId: null });
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN33', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS + disconnectFinalErrorBackoffMs(0));
    expect(forfeitMock).toHaveBeenCalledTimes(2);
    expect(hasActiveDisconnectGrace('FIN33')).toBe(false);
  });

  it('D5: a seat whose player is mid-attach (roster socket not yet migrated) is not forfeited', async () => {
    const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    seedLiveRoom('FIN34', 1);
    setRoomRoster('FIN34', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'A', userId: UA },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ]);
    live.add('seat-b');
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-a' ? 'old-sock-a' : `sock-${seat}`));
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN34', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    const attachMark = beginSeatAttachInFlight('FIN34', 'new-sock', { userId: UA });
    await vi.advanceTimersByTimeAsync(1000 + 100);
    expect(forfeitMock).not.toHaveBeenCalled();
    // attach completes: roster migrated, socket live, rejoin
    attachMark.end();
    live.add('seat-a');
    onPlayerSocketRejoined('FIN34', io, 'seat-a', vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('D5: an attach that fails (marker cleared, never rejoined) is forfeited once the recheck sees it gone', async () => {
    const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    seedLiveRoom('FIN35', 1);
    setRoomRoster('FIN35', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'A', userId: UA },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ]);
    live.add('seat-b');
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-a' ? 'old-sock-a' : `sock-${seat}`));
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN35', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    const attachMark = beginSeatAttachInFlight('FIN35', 'new-sock', { userId: UA });
    await vi.advanceTimersByTimeAsync(1000 + 100);
    expect(forfeitMock).not.toHaveBeenCalled();
    attachMark.end();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('D6: a pending final timer from match 1 firing after the matchId changed is a no-op', async () => {
    const room = seedLiveRoom('FIN36', 1);
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN36', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(getDisconnectGracePhaseForSeat('FIN36', 'seat-a')).toBe('final');
    room.matchId = 'rematch-2';
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS * 2);
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN36')).toBe(false);
  });

  it('D6: an initial timer from match 1 firing after the matchId changed does not act or arm final', async () => {
    const room = seedLiveRoom('FIN37', 0);
    live.add('seat-b');
    const { io, roomEmit } = makeIo();
    onActivePlayerSocketDisconnect('FIN37', 'seat-a', io, vi.fn());
    room.matchId = 'rematch-2';
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    expect(actSpy).not.toHaveBeenCalled();
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    expect(hasActiveDisconnectGrace('FIN37')).toBe(false);
  });

  it('D7: nothing is emitted or broadcast after abandonment while the initial handler is mid-act', async () => {
    const room = seedLiveRoom('FIN38', 0);
    live.add('seat-b');
    const gate = deferred();
    actSpy.mockImplementation(async (code: string) => {
      await gate.promise;
      return { room: rooms.getRoom(code) } as any;
    });
    const { io, roomEmit } = makeIo();
    const broadcast = vi.fn();
    onActivePlayerSocketDisconnect('FIN38', 'seat-a', io, broadcast);
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    room.abandonedAt = Date.now() as any;
    gate.resolve();
    await vi.advanceTimersByTimeAsync(10);
    expect(roomEmit).not.toHaveBeenCalledWith('player:reconnect_timeout', expect.anything());
    expect(roomEmit).not.toHaveBeenCalledWith('player:disconnect_stall', expect.anything());
    expect(broadcast).not.toHaveBeenCalled();
  });

  /** Seats FIN40.. : A (acct) absent, B live; the join handler for A's new socket is parked on identity resolution. */
  function joinHarness(code: string) {
    const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    seedLiveRoom(code, 1);
    setRoomRoster(code, [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'A', userId: UA },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ]);
    live.add('seat-b');
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-a' ? 'old-sock-a' : `sock-${seat}`));
    const handlers: Record<string, (...a: any[]) => Promise<void>> = {};
    const socket = { id: 'new-sock-a', on: (ev: string, fn: any) => { handlers[ev] = fn; } } as any;
    const identity = deferred();
    let identityFails = false;
    const attach = vi.fn(async () => ({ room: { code, state: null }, roster: [], joinedPlayerSeatId: 'seat-a', stateWithCounts: null }) as any);
    registerRoomJoinHandlers({} as any, socket, {
      handlerDeps: {
        resolveSocketIdentity: async () => {
          await identity.promise;
          if (identityFails) throw new Error('bad token');
          return { username: 'A', userId: UA };
        },
      } as any,
      attachSocketToTrackedRoom: attach as any,
    });
    return { UA, handlers, identity, attach, fail: () => { identityFails = true; } };
  }

  it('attach marker 1: final timer firing while room:join is still resolving identity does not forfeit; seat attached afterwards stays safe', async () => {
    const h = joinHarness('FIN40');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN40', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    const joining = h.handlers['room:join']('FIN40', { authToken: 'tok' }, vi.fn());
    await vi.advanceTimersByTimeAsync(2000); // final timer fires during identity resolution
    expect(forfeitMock).not.toHaveBeenCalled();
    h.identity.resolve();
    live.add('seat-a');
    await joining;
    onPlayerSocketRejoined('FIN40', io, 'seat-a', vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(forfeitMock).not.toHaveBeenCalled();
  });

  it('attach marker 1: if identity rejects, the marker is cleared and the absent seat is forfeited on the next re-check', async () => {
    const h = joinHarness('FIN41');
    h.fail();
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN41', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    const joining = h.handlers['room:join']('FIN41', { authToken: 'bad' }, vi.fn());
    await vi.advanceTimersByTimeAsync(2000);
    expect(forfeitMock).not.toHaveBeenCalled();
    h.identity.resolve();
    await joining;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('attach marker 1: a leaked marker expires after its TTL and cannot block a forfeit forever', async () => {
    seedLiveRoom('FIN42', 1);
    setRoomRoster('FIN42', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'A', userId: null },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: null },
    ]);
    live.add('seat-b');
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-a' ? 'old-sock-a' : `sock-${seat}`));
    beginSeatAttachInFlight('FIN42', 'leaked', {}); // never ended
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN42', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS + ATTACH_MARKER_TTL_MS + 40_000);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('attach marker 2: a guest attaching for seat B (token) does not protect absent guest seat A; seat A is still forfeited', async () => {
    seedLiveRoom('FIN43', 1);
    setRoomRoster('FIN43', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'GA', userId: 'guest-a' },
      { id: 'seat-b', socketId: 'old-sock-b', username: 'GB', userId: 'guest-b' },
    ]);
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-b' ? 'sock-seat-b' : 'old-sock-a'));
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN43', 'seat-a', io, vi.fn());
    // guest B is mid-attach with ITS token (but its roster socket still reads absent in this scenario: live set toggled off)
    const tokenB = issueGuestReconnectCapability('FIN43', 'seat-b', 'guest-b');
    const markB = beginSeatAttachInFlight('FIN43', 'sock-new-b', { userId: 'guest-b', guestReconnectToken: tokenB });
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS + 100);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
    expect(forfeitMock.mock.calls[0][3]).toEqual(expect.objectContaining({ id: 'seat-a' }));
    markB.end();
  });

  it('attach marker 2: a guest attaching for seat A with its token does protect seat A', async () => {
    seedLiveRoom('FIN44', 1);
    setRoomRoster('FIN44', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'GA', userId: 'guest-a' },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'GB', userId: 'guest-b' },
    ]);
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-b' ? 'sock-seat-b' : 'old-sock-a'));
    live.add('seat-b');
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN44', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    const markA = beginSeatAttachInFlight('FIN44', 'sock-new-a', {
      userId: 'guest-a',
      guestReconnectToken: issueGuestReconnectCapability('FIN44', 'seat-a', 'guest-a'),
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(forfeitMock).not.toHaveBeenCalled();
    markA.end();
  });

  it('attach marker 2: when the attach-pending re-checks exhaust while a marker is still held, it falls through to error backoff and still forfeits after the marker lapses', async () => {
    const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    seedLiveRoom('FIN45', 1);
    setRoomRoster('FIN45', [
      { id: 'seat-a', socketId: 'old-sock-a', username: 'A', userId: UA },
      { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb' },
    ]);
    live.add('seat-b');
    configureDisconnectGraceSeatResolver((_c, seat) => (seat === 'seat-a' ? 'old-sock-a' : `sock-${seat}`));
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN45', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS - 1000);
    // A marker that is refreshed (held) well past 6 x 5s of re-checks.
    beginSeatAttachInFlight('FIN45', 'held', { userId: UA });
    const hold = setInterval(() => beginSeatAttachInFlight('FIN45', 'held', { userId: UA }), 5_000);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(forfeitMock).not.toHaveBeenCalled();
    expect(hasActiveDisconnectGrace('FIN45')).toBe(true); // not dropped unforfeited
    clearInterval(hold);
    await vi.advanceTimersByTimeAsync(ATTACH_MARKER_TTL_MS + 70_000);
    expect(forfeitMock).toHaveBeenCalledTimes(1);
  });

  it('counters 3: refused re-checks do not consume the error-backoff budget', async () => {
    seedLiveRoom('FIN46', 1);
    live.add('seat-b');
    const refusals = DISCONNECT_DURABILITY_MAX_RETRIES; // uses every re-check
    for (let i = 0; i < refusals; i += 1) forfeitMock.mockResolvedValueOnce(null);
    forfeitMock.mockRejectedValue(new Error('rating_cutover_quiesced'));
    const { io } = makeIo();
    onActivePlayerSocketDisconnect('FIN46', 'seat-a', io, vi.fn());
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
    await vi.advanceTimersByTimeAsync(60 * 60_000);
    // 6 refusals (+ the first call is the first refusal) then the full error budget of attempts
    expect(forfeitMock.mock.calls.length).toBe(refusals + 1 + DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS);
    expect(hasActiveDisconnectGrace('FIN46')).toBe(false);
  });
});
