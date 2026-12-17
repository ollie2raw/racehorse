/**
 * Whole-chain proof of the disconnect forfeit: disconnect -> 30s initial expiry -> (auto-act if on turn)
 * -> 120s final expiry -> the REAL applyActiveMatchForfeit -> real room:match_abandoned + rating sinks.
 *
 * Neither ./disconnectGrace nor ./roomForfeit is mocked. Only the outside world is: the rating/ranked
 * writers and Supabase are counting fakes (same module mocks as roomForfeit.test.ts), the socket layer is a
 * fake io whose connected set the test controls, and act()/flush stand in for the (separately tested)
 * game engine and persistence.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import * as engine from '../game/engine';
import * as rooms from '../rooms';
import { createPreGameDrawShellMatch, createReservedRoom, getRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import { initMultiplayerPregameDraw } from './preGameDraw';
import { createHydratedRoomDurabilityState, captureRoomDurabilityFence } from './roomDurability';
import * as livePersistence from './roomLivePersistence';
import { initRoomSession, resetRoomSessionStoresForTests, setRoomRoster } from './roomSession';
import { withRoomGameplayLock } from './roomGameplayLock';
import { applyActiveMatchForfeit } from './roomForfeit';
import { claimTerminalOutcome, getTerminalOutcomeClaim } from './terminalOutcomeClaim';
import {
  armGraceForAbsentSeats,
  configureDisconnectGraceSeatResolver,
  DISCONNECT_FINAL_GRACE_MS,
  DISCONNECT_GRACE_MS,
  DISCONNECT_PRESENCE_MAX_CHECKS,
  DISCONNECT_PRESENCE_RECHECK_MS,
  hasActiveDisconnectGrace,
  onActivePlayerSocketDisconnect,
  onPlayerSocketRejoined,
  resetDisconnectGraceForTests,
} from './disconnectGrace';
import { addSocket, resetPresenceRegistry } from '../social/presenceRegistry';
import { processRealtimeMultiplayerGame } from '../ranking/periodService';
import { buildRankedGameInsertPayload } from '../ranking/rankedGamePayload';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { supabaseFetch } from '../supabaseUtils';
import { resetRatingCutoverGateForTests, setLegacyRatingWritersEnforcedForTests } from '../ranking/ratingCutoverGate';

vi.mock('../ranking/periodService', () => ({
  processRealtimeMultiplayerGame: vi.fn(async () => ({
    playerA: { delta: -10 },
    playerB: { delta: 10 },
  })),
}));

vi.mock('../ranking/insertRankedGameIdempotent', () => ({
  insertRankedGameIdempotent: vi.fn(async (input) => ({
    isNew: true,
    game: { id: 'game-123', ...buildRankedGameInsertPayload({ ...input, playerState: { rating: input.ratingBefore, rd: input.rdBefore, vol: 0.06, gamesPlayed: 30, peakRating: 1600 } }) },
  })),
}));

vi.mock('../supabaseUtils', () => ({
  supabaseFetch: vi.fn(async (path: string) => {
    if (path.includes('rating_cutover_gate')) return [{ quiesced: false }];
    if (path.includes('/profiles?id=eq.')) {
      const match = path.match(/eq\.([^&]+)/);
      const userId = match ? match[1] : 'unknown';
      return [{ id: userId, glicko_rating: 1500, glicko_rd: 350, glicko_vol: 0.06 }];
    }
    return [];
  }),
}));

vi.mock('./mpAuthorityTelemetry', () => ({
  emitMpAuthorityFunnel: vi.fn(),
}));

const UA = '11111111-1111-4111-8111-111111111111'; // seat-a
const UB = '22222222-2222-4222-8222-222222222222'; // seat-b
const TOTAL_MS = DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS;
const TEN_MIN = 10 * 60_000;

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

type SeedOpts = {
  userIds?: [string | null, string | null];
  tournamentId?: string;
  scheduledMatchId?: string;
};

function seed(roomCode: string, currentPlayerIndex: number, opts: SeedOpts = {}) {
  const [ua, ub] = opts.userIds ?? [UA, UB];
  const room = createReservedRoom(roomCode);
  joinRoom(roomCode, 'seat-a');
  joinRoom(roomCode, 'seat-b');
  room.players = ['seat-a', 'seat-b'];
  room.state = mkGameState(currentPlayerIndex);
  room.disconnectExpiries = {};
  if (opts.tournamentId) (room.config as any).tournamentId = opts.tournamentId;
  if (opts.scheduledMatchId) room.scheduledTournamentMatchId = opts.scheduledMatchId;
  room.durability = createHydratedRoomDurabilityState(room, captureRoomDurabilityFence(room));
  setRoomRoster(roomCode, [
    { id: 'seat-a', socketId: 'sock-seat-a', username: 'A', userId: ua },
    { id: 'seat-b', socketId: 'sock-seat-b', username: 'B', userId: ub },
  ]);
  return room;
}

/** Seats in `live` have a connected socket; everyone else is absent. */
const live = new Set<string>();
const roomEmit = vi.fn();
const persistRoomMatchLogMock = vi.fn(async () => undefined);
const broadcast = vi.fn();

const extraSockets = new Map<string, { id: string; connected: boolean; data: Record<string, unknown> }>();
function makeIo() {
  return {
    sockets: { sockets: { get: (id: string) => extraSockets.get(id) ?? (live.has(id.replace('sock-', '')) ? { id, connected: true } : undefined) } },
    to: vi.fn(() => ({ emit: roomEmit })),
  } as any;
}

const eventsOf = (name: string) => roomEmit.mock.calls.filter((c) => c[0] === name);
const abandons = () => eventsOf('room:match_abandoned');
const liveSessionCalls = () =>
  vi.mocked(supabaseFetch).mock.calls.filter(([p, init]) =>
    (String(p).includes('room_live_session') || String(p).includes('persist_room_live_session')) && ((init as RequestInit | undefined)?.method ?? 'GET') !== 'GET');

function expectNoRating() {
  expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
  expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
}

function expectOneRatedDisconnectForfeit(code: string) {
  expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
  for (const call of vi.mocked(insertRankedGameIdempotent).mock.calls) {
    expect(call[0]).toMatchObject({
      ratingTreatment: 'disconnect_forfeit',
      completionCause: 'disconnect_timeout',
      source: { sourceType: 'live_room', sourceMatchId: getRoom(code).matchId },
    });
  }
  expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => { resolve = r; });
  return { promise, resolve };
}

describe('disconnect forfeit, end to end (real disconnectGrace + real roomForfeit)', () => {
  let actSpy: ReturnType<typeof vi.spyOn>;
  let flushSpy: ReturnType<typeof vi.spyOn>;
  let io: any;
  let baselineSupabaseFetch: ReturnType<typeof vi.mocked<typeof supabaseFetch>>['getMockImplementation'] extends () => infer R ? R : never;

  const disconnect = (code: string, seat: string) => {
    live.delete(seat);
    onActivePlayerSocketDisconnect(code, seat, io, broadcast);
  };
  const reconnect = (code: string, seat: string) => {
    live.add(seat);
    onPlayerSocketRejoined(code, io, seat, broadcast);
  };
  const waitForAbandon = () => vi.waitFor(() => expect(abandons()).toHaveLength(1), { timeout: 2000, interval: 20 });

  beforeEach(() => {
    baselineSupabaseFetch ??= vi.mocked(supabaseFetch).getMockImplementation();
    vi.useFakeTimers();
    live.clear();
    extraSockets.clear();
    resetPresenceRegistry();
    roomEmit.mockClear();
    broadcast.mockClear();
    persistRoomMatchLogMock.mockClear();
    vi.mocked(processRealtimeMultiplayerGame).mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();
    vi.mocked(supabaseFetch).mockClear();
    resetRoomRuntimeForTests();
    resetDisconnectGraceForTests();
    resetRoomSessionStoresForTests();
    resetRatingCutoverGateForTests();
    livePersistence.resetLiveRoomPersistenceForTests();
    livePersistence.setLiveRoomPersistenceShuttingDown(true);
    rooms.resetLiveRoomPersistHookForTests();
    io = makeIo();
    initRoomSession(io, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: UA }),
      normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
      normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    } as any);
    // initRoomSession installs a roster-based resolver; this harness maps seat -> sock-<seat> itself.
    configureDisconnectGraceSeatResolver((_code, seat) => `sock-${seat}`);
    actSpy = vi.spyOn(rooms, 'act').mockImplementation(async (code) => {
      const room = rooms.getRoom(code);
      if (room.state) room.state = { ...room.state, sequence: room.state.sequence + 1 };
      return { room, forcedDrawAnimation: undefined } as any;
    });
    vi.spyOn(engine, 'getLegalMoves').mockReturnValue([{ type: 'pass' } as any]);
    vi.spyOn(engine, 'canDraw').mockReturnValue(false);
    flushSpy = vi.spyOn(livePersistence, 'flushScheduledLiveRoomPersistence').mockResolvedValue({ flushedRoomCodes: [] } as any);
    vi.spyOn(livePersistence, 'isLiveRoomDurablyRecoverable').mockReturnValue(true);
  });

  afterEach(() => {
    resetDisconnectGraceForTests();
    resetRatingCutoverGateForTests();
    livePersistence.resetLiveRoomPersistenceForTests();
    vi.restoreAllMocks();
    // restoreAllMocks does not reset vi.fn() implementations: tests (9)/(10) override supabaseFetch, so put the baseline back.
    if (baselineSupabaseFetch) vi.mocked(supabaseFetch).mockImplementation(baselineSupabaseFetch);
    vi.useRealTimers();
  });

  it('(1) on-turn absent seat: auto-act at 30s, then one rated forfeit at 150s, nothing after', async () => {
    const room = seed('E2E1', 0);
    live.add('seat-b');
    disconnect('E2E1', 'seat-a');
    expect(eventsOf('player:disconnected')).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).toHaveBeenCalledTimes(1);
    expect(abandons()).toHaveLength(0);
    expect(room.abandonedAt).toBeUndefined();

    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    await waitForAbandon();

    expect(abandons()[0][1]).toMatchObject({
      roomCode: 'E2E1',
      winnerId: UB,
      abandonedUserId: UA,
      abandonedForfeitReason: 'disconnect_timeout',
    });
    expectOneRatedDisconnectForfeit('E2E1');
    expect(room.abandonedAt).toBeTruthy();
    expect(room.abandonedWinnerUserId).toBe(UB);
    expect(getTerminalOutcomeClaim(room)).toMatchObject({ kind: 'forfeit', reason: 'disconnect_timeout' });
    expect(persistRoomMatchLogMock).toHaveBeenCalledTimes(1);
    expect(hasActiveDisconnectGrace('E2E1')).toBe(false);

    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    expect(actSpy).toHaveBeenCalledTimes(1);
  });

  it('(2) off-turn absent seat: no auto-act at 30s, one forfeit at 150s total', async () => {
    const room = seed('E2E2', 1);
    live.add('seat-b');
    disconnect('E2E2', 'seat-a');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    expect(actSpy).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS - 1_000);
    expect(abandons()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await waitForAbandon();
    expect(abandons()[0][1]).toMatchObject({ winnerId: UB, abandonedForfeitReason: 'disconnect_timeout' });
    expectOneRatedDisconnectForfeit('E2E2');
    expect(room.abandonedAt).toBeTruthy();
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
  });

  describe('(3) reconnects', () => {
    async function expectNothingEver(code: string) {
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(hasActiveDisconnectGrace(code)).toBe(false);
      expect(getRoom(code).abandonedAt).toBeUndefined();
    }

    it('at 29s (initial window)', async () => {
      const room = seed('E2E3A', 0);
      live.add('seat-b');
      disconnect('E2E3A', 'seat-a');
      await vi.advanceTimersByTimeAsync(29_000);
      reconnect('E2E3A', 'seat-a');
      expect(eventsOf('player:reconnected')).toHaveLength(1);
      expect(actSpy).not.toHaveBeenCalled();
      expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
      await expectNothingEver('E2E3A');
    });

    it('at 31s (after initial expiry, on-turn so a strike was taken): strikes reset', async () => {
      const room = seed('E2E3B', 0);
      live.add('seat-b');
      disconnect('E2E3B', 'seat-a');
      await vi.advanceTimersByTimeAsync(31_000);
      expect(actSpy).toHaveBeenCalledTimes(1);
      expect(room.disconnectExpiries?.['seat-a']).toBe(1);
      reconnect('E2E3B', 'seat-a');
      expect(eventsOf('player:reconnected')).toHaveLength(1);
      expect(room.disconnectExpiries?.['seat-a']).toBe(0);
      await expectNothingEver('E2E3B');
    });

    it('at 149s (inside the final window)', async () => {
      const room = seed('E2E3C', 1);
      live.add('seat-b');
      disconnect('E2E3C', 'seat-a');
      await vi.advanceTimersByTimeAsync(149_000);
      reconnect('E2E3C', 'seat-a');
      expect(eventsOf('player:reconnected')).toHaveLength(1);
      expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
      await expectNothingEver('E2E3C');
    });

    it('while the initial handler is mid-await (act flush in flight): no strike, no timeout event, no forfeit', async () => {
      const room = seed('E2E3D', 0);
      live.add('seat-b');
      const gate = deferred();
      flushSpy.mockImplementation(() => gate.promise.then(() => ({ flushedRoomCodes: [] }) as any));
      disconnect('E2E3D', 'seat-a');
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
      expect(actSpy).toHaveBeenCalledTimes(1);
      reconnect('E2E3D', 'seat-a');
      gate.resolve();
      await vi.advanceTimersByTimeAsync(0);
      expect(eventsOf('player:reconnect_timeout')).toHaveLength(0);
      expect(eventsOf('player:reconnected')).toHaveLength(1);
      expect(room.disconnectExpiries?.['seat-a'] ?? 0).toBe(0);
      await expectNothingEver('E2E3D');
    });

    it('while the final handler is queued behind the gameplay lock: no forfeit', async () => {
      seed('E2E3E', 1);
      live.add('seat-b');
      const gate = deferred();
      const holder = withRoomGameplayLock('E2E3E', () => gate.promise);
      disconnect('E2E3E', 'seat-a');
      await vi.advanceTimersByTimeAsync(TOTAL_MS);
      // final timer has fired and is waiting for the lock
      reconnect('E2E3E', 'seat-a');
      gate.resolve();
      await holder;
      await vi.advanceTimersByTimeAsync(0);
      expect(eventsOf('player:reconnected')).toHaveLength(1);
      await expectNothingEver('E2E3E');
    });

    it('a LATER fresh disconnect starts a brand-new full window', async () => {
      seed('E2E3F', 1);
      live.add('seat-b');
      disconnect('E2E3F', 'seat-a');
      await vi.advanceTimersByTimeAsync(100_000);
      reconnect('E2E3F', 'seat-a');
      await vi.advanceTimersByTimeAsync(60_000); // well past the original 150s mark
      expect(abandons()).toHaveLength(0);

      disconnect('E2E3F', 'seat-a');
      await vi.advanceTimersByTimeAsync(TOTAL_MS - 1_000);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      await vi.advanceTimersByTimeAsync(1_000);
      await waitForAbandon();
      expectOneRatedDisconnectForfeit('E2E3F');
    });
  });

  it('(4) both absent: nothing at 150s and no timers; the first attach re-arms the other seat, which forfeits once at +150s', async () => {
    const room = seed('E2E4', 0);
    disconnect('E2E4', 'seat-a');
    disconnect('E2E4', 'seat-b');
    await vi.advanceTimersByTimeAsync(TOTAL_MS + 5_000);
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    expect(room.abandonedAt).toBeUndefined();
    expect(hasActiveDisconnectGrace('E2E4')).toBe(false);
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(0);

    reconnect('E2E4', 'seat-a'); // seat-a attaches; seat-b never came back
    expect(hasActiveDisconnectGrace('E2E4')).toBe(true);
    await vi.advanceTimersByTimeAsync(TOTAL_MS - 1_000);
    expect(abandons()).toHaveLength(0);
    await vi.advanceTimersByTimeAsync(1_000);
    await waitForAbandon();
    expect(abandons()[0][1]).toMatchObject({ winnerId: UA, abandonedUserId: UB, abandonedForfeitReason: 'disconnect_timeout' });
    expectOneRatedDisconnectForfeit('E2E4');
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['guest absent seat', [null, UB] as [string | null, string | null], 'seat-a', UB],
    ['non-UUID absent seat', ['guest:abc', UB] as [string | null, string | null], 'seat-a', UB],
    ['guest opponent', [UA, null] as [string | null, string | null], 'seat-a', null],
  ])('(5) guest-vs-account (%s): terminates once, zero rating/ranked calls', async (_label, userIds, absent, winner) => {
    const room = seed('E2E5', 1, { userIds });
    live.add('seat-b');
    disconnect('E2E5', absent);
    await vi.advanceTimersByTimeAsync(TOTAL_MS);
    await waitForAbandon();
    expect(abandons()[0][1]).toMatchObject({ winnerId: winner, abandonedForfeitReason: 'disconnect_timeout' });
    expect(room.abandonedAt).toBeTruthy();
    expectNoRating();
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expectNoRating();
  });

  describe('(6) racing the normal game over', () => {
    it('state.gameOver flipped before the final expiry: forfeit does nothing', async () => {
      const room = seed('E2E6A', 1);
      live.add('seat-b');
      disconnect('E2E6A', 'seat-a');
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
      room.state!.gameOver = true;
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(room.abandonedAt).toBeUndefined();
      expect(getTerminalOutcomeClaim(room)).toBeNull();
    });

    it('game_over claim held before the final expiry: forfeit refused, bounded re-checks only', async () => {
      const room = seed('E2E6B', 1);
      live.add('seat-b');
      disconnect('E2E6B', 'seat-a');
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
      expect(claimTerminalOutcome(room, 'game_over', 'normal').claimed).toBe(true);
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(room.abandonedAt).toBeUndefined();
      expect(getTerminalOutcomeClaim(room)).toMatchObject({ kind: 'game_over' });
      expect(hasActiveDisconnectGrace('E2E6B')).toBe(false);
    });

    it('reverse: forfeit owns the match, then the game-over claim is refused', async () => {
      const room = seed('E2E6C', 1);
      live.add('seat-b');
      disconnect('E2E6C', 'seat-a');
      await vi.advanceTimersByTimeAsync(TOTAL_MS);
      await waitForAbandon();
      const res = claimTerminalOutcome(room, 'game_over', 'normal');
      expect(res.claimed).toBe(false);
      if (!res.claimed) expect(res.held).toMatchObject({ kind: 'forfeit', reason: 'disconnect_timeout' });
      expect(getTerminalOutcomeClaim(room)).toMatchObject({ kind: 'forfeit' });
      expectOneRatedDisconnectForfeit('E2E6C');
    });
  });

  describe('(7) duplicate expiry', () => {
    it('a second disconnect event for the same seat replaces, not duplicates, the window', async () => {
      seed('E2E7A', 1);
      live.add('seat-b');
      disconnect('E2E7A', 'seat-a');
      await vi.advanceTimersByTimeAsync(10_000);
      onActivePlayerSocketDisconnect('E2E7A', 'seat-a', io, broadcast);
      await vi.advanceTimersByTimeAsync(TOTAL_MS);
      await waitForAbandon();
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(1);
      expectOneRatedDisconnectForfeit('E2E7A');
    });

    it('a re-armed window and a direct second forfeit after abandonedAt change nothing', async () => {
      const room = seed('E2E7B', 1);
      live.add('seat-b');
      disconnect('E2E7B', 'seat-a');
      await vi.advanceTimersByTimeAsync(TOTAL_MS);
      await waitForAbandon();
      const leaver = { id: 'seat-a', username: 'A', userId: UA };
      const again = await applyActiveMatchForfeit(io, { id: 'sock-seat-a', data: { userId: UA } } as any, 'E2E7B', leaver, 'disconnect_timeout');
      expect(again).toBeNull();
      // a late disconnect event after the abandon arms a window that must no-op
      onActivePlayerSocketDisconnect('E2E7B', 'seat-a', io, broadcast);
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(room.abandonedAt).toBeTruthy();
      expect(abandons()).toHaveLength(1);
      expectOneRatedDisconnectForfeit('E2E7B');
      expect(hasActiveDisconnectGrace('E2E7B')).toBe(false);
    });

    it('a manual forfeit lands just before the final timer fires: the timer is a no-op', async () => {
      seed('E2E7C', 1);
      live.add('seat-b');
      disconnect('E2E7C', 'seat-a');
      await vi.advanceTimersByTimeAsync(TOTAL_MS - 1);
      const done = await applyActiveMatchForfeit(io, { id: 'sock-seat-a', data: { userId: UA } } as any, 'E2E7C', { id: 'seat-a', username: 'A', userId: UA }, 'manual');
      expect(done).toEqual({ winnerUserId: UB });
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(1);
      expect(abandons()[0][1]).toMatchObject({ abandonedForfeitReason: 'manual' });
      expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
      expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    });
  });

  describe('(8) tournament rooms never forfeit through the disconnect path', () => {
    it('legacy_league (config.tournamentId)', async () => {
      const room = seed('E2E8A', 1, { tournamentId: 'league-1' });
      live.add('seat-b');
      disconnect('E2E8A', 'seat-a');
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(room.abandonedAt).toBeUndefined();
      expect(hasActiveDisconnectGrace('E2E8A')).toBe(false);
    });

    it('legacy_league on turn (auto-act allowed, still no forfeit)', async () => {
      const room = seed('E2E8B', 0, { tournamentId: 'league-1' });
      live.add('seat-b');
      disconnect('E2E8B', 'seat-a');
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(room.abandonedAt).toBeUndefined();
      expect(hasActiveDisconnectGrace('E2E8B')).toBe(false);
    });

    it('scheduled_tournament (scheduledTournamentMatchId): turn clock only, no timer at all', async () => {
      const room = seed('E2E8C', 0, { scheduledMatchId: 'match-1' });
      live.add('seat-b');
      disconnect('E2E8C', 'seat-a');
      expect(eventsOf('player:disconnected')[0][1]).toMatchObject({ graceMs: null, policy: 'turn_clock' });
      expect(hasActiveDisconnectGrace('E2E8C')).toBe(false);
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(actSpy).not.toHaveBeenCalled();
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(room.abandonedAt).toBeUndefined();
    });
  });

  it('(9) fenced intent write at the final expiry: no rating, no abandon emit, claim released, bounded retries', async () => {
    const room = seed('E2E9', 1);
    live.add('seat-b');
    const original = vi.mocked(supabaseFetch).getMockImplementation()!;
    vi.mocked(supabaseFetch).mockImplementation(async (path: string, init?: any) => {
      if ((String(path).includes('room_live_session') || String(path).includes('persist_room_live_session')) && (init?.method ?? 'GET') !== 'GET') {
        throw new Error('room_live_session_stale_writer');
      }
      return original(path, init);
    });
    disconnect('E2E9', 'seat-a');
    await vi.advanceTimersByTimeAsync(TOTAL_MS);
    await vi.waitFor(() => expect(liveSessionCalls().length).toBeGreaterThan(0), { timeout: 2000, interval: 20 });
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    expect(room.terminalOutcomeClaim).toBeUndefined();
    expect(room.abandonedAt).toBeUndefined();

    await vi.advanceTimersByTimeAsync(TEN_MIN);
    const settled = liveSessionCalls().length;
    // first attempt plus at most DISCONNECT_DURABILITY_MAX_RETRIES (6) bounded re-checks
    expect(settled).toBeLessThanOrEqual(7);
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    expect(room.terminalOutcomeClaim).toBeUndefined();
    expect(room.abandonedAt).toBeUndefined();
    expect(hasActiveDisconnectGrace('E2E9')).toBe(false);
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(liveSessionCalls().length).toBe(settled);
  });

  it('(10) the seat reattaches during the rating-cutover fence await: no forfeit, no rating, no event, no claim', async () => {
    setLegacyRatingWritersEnforcedForTests(true); // makes the completion unit read the durable fence (an await) before the forfeit proceeds
    const room = seed('E2E10', 1);
    live.add('seat-b');
    const gate = deferred();
    const original = vi.mocked(supabaseFetch).getMockImplementation()!;
    let fenceHit = false;
    vi.mocked(supabaseFetch).mockImplementation(async (path: string, init?: any) => {
      if (String(path).includes('rating_cutover_gate')) {
        fenceHit = true;
        await gate.promise;
      }
      return original(path, init);
    });
    disconnect('E2E10', 'seat-a');
    await vi.advanceTimersByTimeAsync(TOTAL_MS);
    await vi.waitFor(() => expect(fenceHit).toBe(true), { timeout: 2000, interval: 20 });
    // The final handler's own liveness check already passed; the seat reattaches now.
    reconnect('E2E10', 'seat-a');
    gate.resolve();
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    expect(room.abandonedAt).toBeUndefined();
    expect(room.terminalOutcomeClaim).toBeUndefined();
    expect(hasActiveDisconnectGrace('E2E10')).toBe(false);
  });

  it('(11) authenticated presence without a seat attach: forfeit deferred through the extension, then ONE rated forfeit at 270s', async () => {
    const room = seed('E2E11', 1);
    live.add('seat-b');
    extraSockets.set('lobby-sock', { id: 'lobby-sock', connected: true, data: { userId: UA } });
    addSocket(UA, 'lobby-sock');
    disconnect('E2E11', 'seat-a');
    const capAt = TOTAL_MS + DISCONNECT_PRESENCE_RECHECK_MS * DISCONNECT_PRESENCE_MAX_CHECKS;
    await vi.advanceTimersByTimeAsync(capAt - 1_000);
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    expect(room.abandonedAt).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1_000);
    await waitForAbandon();
    expectOneRatedDisconnectForfeit('E2E11');
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
  });

  it('(12) lost forfeit: gameOver set in memory (no claim) at 150s, flush fails and rolls back: one rated forfeit via the 5s re-check', async () => {
    const room = seed('E2E12', 1);
    live.add('seat-b');
    disconnect('E2E12', 'seat-a');
    await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
    room.state = { ...room.state!, gameOver: true } as GameState;
    await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
    expect(abandons()).toHaveLength(0);
    expectNoRating();
    room.state = { ...room.state!, gameOver: false } as GameState; // rollbackRoomGameplayCommit
    await vi.advanceTimersByTimeAsync(5_000);
    await waitForAbandon();
    expectOneRatedDisconnectForfeit('E2E12');
    await vi.advanceTimersByTimeAsync(TEN_MIN);
    expect(abandons()).toHaveLength(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
  });

  describe('(13) disconnect during the pre-game draw, no hand played', () => {
    /** A room in the pre-game draw: the placeholder state (handOver) plus the draw, nobody has seen a hand. */
    function seedPregameDraw(code: string) {
      const room = seed(code, 0);
      room.state = createPreGameDrawShellMatch(room.players, room.config);
      room.preGameDraw = initMultiplayerPregameDraw(room.players);
      return room;
    }

    it('rated: armed at creation for the absent seat, no auto-act, one rated forfeit at 150s with 0-0 scores, archive written once', async () => {
      const room = seedPregameDraw('E2E13');
      live.add('seat-b'); // seat-a never connected before the draw opened
      armGraceForAbsentSeats('E2E13', io, broadcast);
      expect(eventsOf('player:disconnected')).toHaveLength(1);

      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS);
      expect(actSpy).not.toHaveBeenCalled(); // nobody is on turn in the draw: nothing is played for the absent seat
      expect(abandons()).toHaveLength(0);

      await vi.advanceTimersByTimeAsync(DISCONNECT_FINAL_GRACE_MS);
      await waitForAbandon();
      expect(abandons()[0][1]).toMatchObject({ roomCode: 'E2E13', winnerId: UB, abandonedUserId: UA, abandonedForfeitReason: 'disconnect_timeout' });
      expectOneRatedDisconnectForfeit('E2E13');
      // What the rating rows record: no hand was played, so both scores are zero and the cause is the disconnect.
      const rows = vi.mocked(insertRankedGameIdempotent).mock.calls.map((c) => c[0] as Record<string, any>);
      const byPlayer = new Map(rows.map((r) => [r.playerId, r]));
      expect([...byPlayer.keys()].sort()).toEqual([UA, UB].sort());
      expect(byPlayer.get(UA)).toMatchObject({ outcome: 'loss', opponentId: UB, playerScore: 0, opponentScore: 0, ratingTreatment: 'disconnect_forfeit', completionCause: 'disconnect_timeout' });
      expect(byPlayer.get(UB)).toMatchObject({ outcome: 'win', opponentId: UA, playerScore: 0, opponentScore: 0, ratingTreatment: 'disconnect_forfeit', completionCause: 'disconnect_timeout' });
      expect(new Set(rows.map((r) => r.source.sourceMatchId)).size).toBe(1); // both rows belong to the one match
      expect(room.abandonedAt).toBeTruthy();
      expect(room.abandonedWinnerUserId).toBe(UB);
      expect(getTerminalOutcomeClaim(room)).toMatchObject({ kind: 'forfeit', reason: 'disconnect_timeout' });
      expect(persistRoomMatchLogMock).toHaveBeenCalledTimes(1); // the archive row
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(1);
      expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
      expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    });

    it('the absent player re-attaches during the draw: nothing is forfeited or rated', async () => {
      seedPregameDraw('E2E13B');
      live.add('seat-b');
      armGraceForAbsentSeats('E2E13B', io, broadcast);
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + 20_000);
      reconnect('E2E13B', 'seat-a');
      await vi.advanceTimersByTimeAsync(TEN_MIN);
      expect(abandons()).toHaveLength(0);
      expectNoRating();
      expect(hasActiveDisconnectGrace('E2E13B')).toBe(false);
    });

    it('unrated (a guest seat): the same forfeit ends the match with no rating rows', async () => {
      const room = seed('E2E13C', 0, { userIds: [null, UB] });
      room.state = createPreGameDrawShellMatch(room.players, room.config);
      room.preGameDraw = initMultiplayerPregameDraw(room.players);
      live.add('seat-b');
      armGraceForAbsentSeats('E2E13C', io, broadcast);
      await vi.advanceTimersByTimeAsync(DISCONNECT_GRACE_MS + DISCONNECT_FINAL_GRACE_MS);
      await waitForAbandon();
      expect(abandons()[0][1]).toMatchObject({ roomCode: 'E2E13C', abandonedForfeitReason: 'disconnect_timeout' });
      expectNoRating();
      expect(room.abandonedAt).toBeTruthy();
    });
  });
});
