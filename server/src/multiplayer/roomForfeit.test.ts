import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReservedRoom, getRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import { initRoomSession, setRoomRoster } from './roomSession';
import { applyActiveMatchForfeit } from './roomForfeit';
import {
  resetLiveRoomPersistenceForTests,
  setLiveRoomPersistenceShuttingDown,
} from './roomLivePersistence';
import { processRealtimeMultiplayerGame } from '../ranking/periodService';
import { buildRankedGameInsertPayload } from '../ranking/rankedGamePayload';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { supabaseFetch } from '../supabaseUtils';
import { resetRatingCutoverGateForTests, setLegacyRatingWritersEnforcedForTests } from '../ranking/ratingCutoverGate';

const applyMatchResultMock = vi.fn();
const fetchMatchByIdMock = vi.fn();
const emitMpAuthorityFunnelMock = vi.fn();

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
  supabaseFetch: vi.fn(async (path) => {
    if (path.includes('rating_cutover_gate')) return [{ quiesced: false }];
    if (path.includes('/profiles?id=eq.')) {
      const match = path.match(/eq\.([^&]+)/);
      const userId = match ? match[1] : 'unknown';
      return [{ id: userId, glicko_rating: 1500, glicko_rd: 350, glicko_vol: 0.06 }];
    }
    return [];
  }),
}));

vi.mock('../scheduledTournament/persistence', () => ({
  fetchMatchById: (...args: unknown[]) => fetchMatchByIdMock(...args),
}));

vi.mock('../scheduledTournament/engine', () => ({
  applyMatchResult: (...args: unknown[]) => applyMatchResultMock(...args),
}));

vi.mock('./mpAuthorityTelemetry', () => ({
  emitMpAuthorityFunnel: (...args: unknown[]) => emitMpAuthorityFunnelMock(...args),
}));

const persistRoomMatchLogMock = vi.fn(async () => undefined);

function makeIo() {
  const emit = vi.fn();
  return {
    to: vi.fn(() => ({ emit })),
    __emit: emit,
  } as any;
}

describe('applyActiveMatchForfeit', () => {
  beforeEach(() => {
    resetLiveRoomPersistenceForTests();
    setLiveRoomPersistenceShuttingDown(true);
    resetRoomRuntimeForTests();
    resetRatingCutoverGateForTests();
    persistRoomMatchLogMock.mockClear();
    vi.mocked(processRealtimeMultiplayerGame).mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();
    vi.mocked(supabaseFetch).mockClear();

    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: '11111111-1111-4111-8111-111111111111' }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => (typeof value === 'string' && value.trim() ? value.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
  });

  afterEach(() => {
    resetRatingCutoverGateForTests();
    resetLiveRoomPersistenceForTests();
  });

  it('rejects a new rated forfeit before abandon or durable writes while quiesced', async () => {
    setLegacyRatingWritersEnforcedForTests(true);
    const roomCode = 'DRAIN1';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1'); joinRoom(roomCode, 'p2');
    const a = { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' };
    setRoomRoster(roomCode, [a, { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' }]);
    vi.mocked(supabaseFetch).mockResolvedValueOnce([{ quiesced: true }] as never);
    await expect(applyActiveMatchForfeit(makeIo(), { data: { userId: a.userId } } as any, roomCode, a))
      .rejects.toMatchObject({ code: 'rating_cutover_quiesced', retryable: true });
    expect(getRoom(roomCode).abandonedAt).toBeFalsy();
    expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
    expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
    expect(persistRoomMatchLogMock).not.toHaveBeenCalled();
  });

  it('returns null without mutating when the room is already abandoned', async () => {
    const roomCode = 'FORF1';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);
    const room = getRoom(roomCode);
    room.abandonedAt = new Date().toISOString();

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    const result = await applyActiveMatchForfeit(io, socket, roomCode, {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });

    expect(result).toBeNull();
    expect(persistRoomMatchLogMock).not.toHaveBeenCalled();
    expect(io.to).not.toHaveBeenCalled();
  });

  it('rates a forfeit below 10 points — there is no early-abandonment escape hatch', async () => {
    const roomCode = 'FORF2';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);

    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 5 },
        p2: { id: 'p2', hand: [], score: 0 },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    await applyActiveMatchForfeit(io, socket, roomCode, {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });

    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    // p1 quit while ahead 5-0 and still takes the loss.
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '11111111-1111-4111-8111-111111111111', outcome: 'loss' }),
    );
  });

  it('triggers Glicko updates with scale 1.0 on manual forfeit when max score is >= 10', async () => {
    const roomCode = 'FORF3';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);

    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 15 },
        p2: { id: 'p2', hand: [], score: 20 },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    await applyActiveMatchForfeit(io, socket, roomCode, {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    }, 'manual');

    expect(processRealtimeMultiplayerGame).toHaveBeenCalledWith(
      expect.objectContaining({
        playerAGame: expect.objectContaining({ rating_context: expect.objectContaining({ treatment: 'standard' }) }),
      })
    );
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);

    // No score synthesis: loser p1's actual room.state score (15) and
    // winner p2's actual room.state score (20) are used as-is.
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        playerId: '11111111-1111-4111-8111-111111111111',
        opponentId: '22222222-2222-4222-8222-222222222222',
        playerScore: 15,
        opponentScore: 20,
      })
    );
  });

  it('triggers Glicko updates with scale 0.5 on disconnect timeout forfeit when max score is >= 10', async () => {
    const roomCode = 'FORF4';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);

    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 8 },
        p2: { id: 'p2', hand: [], score: 12 },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    await applyActiveMatchForfeit(io, socket, roomCode, {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    }, 'disconnect_timeout');

    expect(processRealtimeMultiplayerGame).toHaveBeenCalledWith(
      expect.objectContaining({
        playerAGame: expect.objectContaining({ rating_context: expect.objectContaining({ treatment: 'disconnect_forfeit', outcome: 'loss' }) }),
      })
    );
  });

  it('never inflates a low winner score or clamps the loser score — writes room.state as-is even below the old 60-floor', async () => {
    const roomCode = 'FORF5';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);

    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 3 },
        p2: { id: 'p2', hand: [], score: 10 },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    await applyActiveMatchForfeit(io, socket, roomCode, {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    }, 'manual');

    // Old behavior would have written opponentScore: 60 (Math.max(60, 10))
    // and playerScore: min(3, 55) = 3. The winner's real score (10) is far
    // below the old synthesized floor of 60 — it must be written honestly.
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        playerId: '11111111-1111-4111-8111-111111111111',
        opponentId: '22222222-2222-4222-8222-222222222222',
        playerScore: 3,
        opponentScore: 10,
      })
    );
  });
});


describe('tournament forfeit apply durability (G2)', () => {
  beforeEach(() => {
    resetLiveRoomPersistenceForTests();
    setLiveRoomPersistenceShuttingDown(true);
    resetRoomRuntimeForTests();
    resetRatingCutoverGateForTests();
    persistRoomMatchLogMock.mockClear();
    applyMatchResultMock.mockReset();
    fetchMatchByIdMock.mockReset();
    emitMpAuthorityFunnelMock.mockClear();

    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: '11111111-1111-4111-8111-111111111111' }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => (typeof value === 'string' && value.trim() ? value.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
  });

  afterEach(() => {
    resetRatingCutoverGateForTests();
    resetLiveRoomPersistenceForTests();
    vi.useRealTimers();
  });

  function seedTournamentRoom(roomCode: string) {
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);
    const room = getRoom(roomCode);
    room.scheduledTournamentId = 'tour-1';
    room.scheduledTournamentMatchId = 'match-1';
    room.config = { ...room.config, winningScore: 30 };
    room.state = {
      config: { scoringMultiple: 5, winningScore: 30 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 5 },
        p2: { id: 'p2', hand: [], score: 10 },
      },
      sequence: 4,
      gameOver: false,
    } as any;
    fetchMatchByIdMock.mockResolvedValue({
      id: 'match-1',
      tournament_id: 'tour-1',
      player1_id: '11111111-1111-4111-8111-111111111111',
      player2_id: '22222222-2222-4222-8222-222222222222',
    });
    return room;
  }

  it('forfeit + applyMatchResult succeeds → abandonedAt set, abandon emit, opponent winner', async () => {
    const room = seedTournamentRoom('TFOR1');
    applyMatchResultMock.mockResolvedValue(undefined);

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    const result = await applyActiveMatchForfeit(io, socket, 'TFOR1', {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });

    expect(result).toEqual({ winnerUserId: '22222222-2222-4222-8222-222222222222' });
    expect(applyMatchResultMock).toHaveBeenCalledTimes(1);
    expect(applyMatchResultMock).toHaveBeenCalledWith(
      io,
      expect.objectContaining({
        matchId: 'match-1',
        winnerId: '22222222-2222-4222-8222-222222222222',
        winnerSource: 'forfeit',
        forfeitUserId: '11111111-1111-4111-8111-111111111111',
      }),
    );
    expect(room.abandonedAt).toEqual(expect.any(String));
    expect(room.tournamentForfeitApplyStatus).toBe('succeeded');
    expect(room.abandonedWinnerUserId).toBe('22222222-2222-4222-8222-222222222222');
    expect(io.__emit).toHaveBeenCalledWith(
      'room:match_abandoned',
      expect.objectContaining({
        winnerId: '22222222-2222-4222-8222-222222222222',
        isTournament: true,
        scheduledTournamentMatchId: 'match-1',
      }),
    );
    expect(persistRoomMatchLogMock).toHaveBeenCalledWith(expect.anything(), 'abandoned');
  });

  it('forfeit + apply fails then succeeds on retry — no abandonedAt until success', async () => {
    vi.useFakeTimers();
    const room = seedTournamentRoom('TFOR2');
    applyMatchResultMock
      .mockRejectedValueOnce(new Error('db_blip'))
      .mockResolvedValue(undefined);

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    const pending = applyActiveMatchForfeit(io, socket, 'TFOR2', {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });

    await vi.advanceTimersByTimeAsync(0);
    expect(room.tournamentForfeitApplyStatus).toBe('pending');
    expect(room.abandonedAt).toBeUndefined();
    expect(io.__emit).not.toHaveBeenCalledWith('room:match_abandoned', expect.anything());

    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result).toEqual({ winnerUserId: '22222222-2222-4222-8222-222222222222' });
    expect(applyMatchResultMock).toHaveBeenCalledTimes(2);
    expect(room.abandonedAt).toEqual(expect.any(String));
    expect(room.tournamentForfeitApplyStatus).toBe('succeeded');
    expect(io.__emit).toHaveBeenCalledWith(
      'room:match_abandoned',
      expect.objectContaining({ winnerId: '22222222-2222-4222-8222-222222222222' }),
    );
  });

  it('forfeit + apply exhausts retries → terminal failed, not abandoned, no abandon emit', async () => {
    vi.useFakeTimers();
    const room = seedTournamentRoom('TFOR3');
    applyMatchResultMock.mockRejectedValue(new Error('db_down'));

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    const pending = applyActiveMatchForfeit(io, socket, 'TFOR3', {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });
    await vi.runAllTimersAsync();
    const result = await pending;

    expect(result).toBeNull();
    expect(applyMatchResultMock.mock.calls.length).toBe(4);
    expect(room.abandonedAt).toBeUndefined();
    expect(room.tournamentForfeitApplyStatus).toBe('failed');
    expect(persistRoomMatchLogMock).not.toHaveBeenCalled();
    expect(io.__emit).not.toHaveBeenCalledWith('room:match_abandoned', expect.anything());
    expect(io.__emit).toHaveBeenCalledWith(
      'match:result_persist_failed',
      expect.objectContaining({
        message: expect.stringContaining('tournament result'),
      }),
    );
    expect(emitMpAuthorityFunnelMock).toHaveBeenCalledWith(
      'private_game_over_persist_failed',
      expect.objectContaining({
        roomCode: 'TFOR3',
        extra: expect.objectContaining({ kind: 'tournament_forfeit_apply' }),
      }),
    );
  });

  it('while pending/retrying, abandonedAt stays unset and match_abandoned is not emitted', async () => {
    vi.useFakeTimers();
    const room = seedTournamentRoom('TFOR4');
    let resolveApply!: () => void;
    let signalApplyEntered!: () => void;
    // Resolves exactly when applyMatchResult is entered — deterministic, no
    // dependence on how many async hops precede the retry loop.
    const applyEntered = new Promise<void>((resolve) => {
      signalApplyEntered = resolve;
    });
    applyMatchResultMock.mockImplementation(() => {
      signalApplyEntered();
      return new Promise<void>((resolve) => {
        resolveApply = resolve;
      });
    });

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    const pending = applyActiveMatchForfeit(io, socket, 'TFOR4', {
      id: 'p1',
      username: 'P1',
      userId: '11111111-1111-4111-8111-111111111111',
    });

    await applyEntered;
    expect(applyMatchResultMock).toHaveBeenCalledTimes(1);
    expect(room.tournamentForfeitApplyStatus).toBe('pending');
    expect(room.abandonedAt).toBeUndefined();
    expect(io.__emit).not.toHaveBeenCalledWith('room:match_abandoned', expect.anything());

    resolveApply();
    await vi.runAllTimersAsync();
    await pending;

    expect(room.abandonedAt).toEqual(expect.any(String));
    expect(room.tournamentForfeitApplyStatus).toBe('succeeded');
  });
});

describe('forfeit rating outcome is decided by who quit, not by the scoreboard', () => {
  beforeEach(() => {
    resetLiveRoomPersistenceForTests();
    setLiveRoomPersistenceShuttingDown(true);
    resetRoomRuntimeForTests();
    resetRatingCutoverGateForTests();
    vi.mocked(processRealtimeMultiplayerGame).mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();

    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: '11111111-1111-4111-8111-111111111111' }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => (typeof value === 'string' && value.trim() ? value.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
  });

  afterEach(() => {
    resetRatingCutoverGateForTests();
    resetLiveRoomPersistenceForTests();
  });

  async function forfeitWithScores(
    roomCode: string,
    abandonerScore: number,
    opponentScore: number,
    reason: 'manual' | 'disconnect_timeout' = 'manual',
  ) {
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);
    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: abandonerScore },
        p2: { id: 'p2', hand: [], score: opponentScore },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p1', data: { userId: '11111111-1111-4111-8111-111111111111' } } as any;
    return applyActiveMatchForfeit(
      io,
      socket,
      roomCode,
      { id: 'p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      reason,
    );
  }

  it('marks the abandoner as the loser when they quit while AHEAD on points', async () => {
    const result = await forfeitWithScores('FSIGN1', 40, 20);

    // Match history already had this right; the rating write now agrees with it.
    expect(result).toEqual({ winnerUserId: '22222222-2222-4222-8222-222222222222' });

    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        playerId: '11111111-1111-4111-8111-111111111111',
        opponentId: '22222222-2222-4222-8222-222222222222',
        playerScore: 40,
        opponentScore: 20,
        outcome: 'loss',
      }),
    );
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({
        playerId: '22222222-2222-4222-8222-222222222222',
        opponentId: '11111111-1111-4111-8111-111111111111',
        playerScore: 20,
        opponentScore: 40,
        outcome: 'win',
      }),
    );
  });

  it('passes the outcomes through to the Glicko update, not just the inserted row', async () => {
    await forfeitWithScores('FSIGN2', 40, 20);

    expect(processRealtimeMultiplayerGame).toHaveBeenCalledWith(
      expect.objectContaining({
        playerAGame: expect.objectContaining({ outcome: 'loss', rating_context: expect.objectContaining({ outcome: 'loss' }) }),
        playerBGame: expect.objectContaining({ outcome: 'win', rating_context: expect.objectContaining({ outcome: 'win' }) }),
      }),
    );
  });

  it('keeps the already-correct result when the abandoner quit while BEHIND', async () => {
    await forfeitWithScores('FSIGN3', 20, 40);

    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '11111111-1111-4111-8111-111111111111', outcome: 'loss' }),
    );
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '22222222-2222-4222-8222-222222222222', outcome: 'win' }),
    );
  });

  it('marks the abandoner as the loser from a level scoreboard', async () => {
    await forfeitWithScores('FSIGN4', 30, 30);

    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '11111111-1111-4111-8111-111111111111', outcome: 'loss' }),
    );
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '22222222-2222-4222-8222-222222222222', outcome: 'win' }),
    );
  });

  it('applies the same sign on a disconnect timeout, at half weight', async () => {
    await forfeitWithScores('FSIGN5', 55, 5, 'disconnect_timeout');

    expect(processRealtimeMultiplayerGame).toHaveBeenCalledWith(
      expect.objectContaining({
        playerAGame: expect.objectContaining({ outcome: 'loss', rating_context: expect.objectContaining({ treatment: 'disconnect_forfeit', outcome: 'loss' }) }),
        playerBGame: expect.objectContaining({ outcome: 'win', rating_context: expect.objectContaining({ outcome: 'win' }) }),
      }),
    );
  });

  it('orients the outcome by seat, not by argument order, when seat B abandons', async () => {
    const roomCode = 'FSIGN6';
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
    ]);
    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60 },
      playerIds: ['p1', 'p2'],
      players: {
        p1: { id: 'p1', hand: [], score: 10 },
        p2: { id: 'p2', hand: [], score: 45 },
      },
    } as any;

    const io = makeIo();
    const socket = { id: 'sock-p2', data: { userId: '22222222-2222-4222-8222-222222222222' } } as any;
    await applyActiveMatchForfeit(
      io,
      socket,
      roomCode,
      { id: 'p2', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
      'manual',
    );

    // Seat A is p1 (the stayer) — playerA is the seat, not the abandoner.
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledWith(
      expect.objectContaining({
        playerAGame: expect.objectContaining({ outcome: 'win' }),
        playerBGame: expect.objectContaining({ outcome: 'loss' }),
      }),
    );
    expect(insertRankedGameIdempotent).toHaveBeenCalledWith(
      expect.objectContaining({ playerId: '22222222-2222-4222-8222-222222222222', outcome: 'loss' }),
    );
  });
});

describe('forfeit completion durability (terminal-completion R1)', () => {
  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';

  beforeEach(() => {
    resetLiveRoomPersistenceForTests();
    resetRoomRuntimeForTests();
    resetRatingCutoverGateForTests();
    persistRoomMatchLogMock.mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();
    vi.mocked(supabaseFetch).mockClear();
    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: U1 }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => (typeof value === 'string' && value.trim() ? value.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
  });

  afterEach(() => {
    resetRatingCutoverGateForTests();
    resetLiveRoomPersistenceForTests();
  });

  function seed(roomCode: string) {
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: U1 },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: U2 },
    ]);
    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60, deadTileCount: 2, maxPips: 6, tilesPerPlayer: 7 },
      playerIds: ['p1', 'p2'],
      players: { p1: { id: 'p1', hand: [], score: 3 }, p2: { id: 'p2', hand: [], score: 10 } },
      boneyard: [], deadTiles: [], board: null, sequence: 1,
    } as any;
    return room;
  }
  const leaver = { id: 'p1', username: 'P1', userId: U1 };
  const socket = { id: 'sock-p1', data: { userId: U1 } } as any;

  it('makes the abandoned intent durable BEFORE any ranked row, carrying the reason a restart replay needs', async () => {
    const room = seed('WAHEAD');
    await applyActiveMatchForfeit(makeIo(), socket, 'WAHEAD', leaver, 'disconnect_timeout');
    const snapshotCall = vi.mocked(supabaseFetch).mock.calls.findIndex(
      ([path, init]) => String(path).includes('/room_live_sessions') && (init as RequestInit | undefined)?.method === 'POST',
    );
    expect(snapshotCall).toBeGreaterThanOrEqual(0);
    const snapshotOrder = vi.mocked(supabaseFetch).mock.invocationCallOrder[snapshotCall]!;
    expect(snapshotOrder).toBeLessThan(vi.mocked(insertRankedGameIdempotent).mock.invocationCallOrder[0]!);
    const body = JSON.parse(String((vi.mocked(supabaseFetch).mock.calls[snapshotCall]![1] as RequestInit).body))[0];
    expect(body.status).toBe('abandoned');
    expect(body.room_shell).toMatchObject({
      completionPending: true,
      matchLogged: false,
      abandonedReason: 'forfeit',
      abandonedForfeitReason: 'disconnect_timeout',
      abandonedByUserId: U1,
    });
    expect(room.abandonedForfeitReason).toBe('disconnect_timeout');
  });

  it('marks the completion logged only when the rated rows were written', async () => {
    const room = seed('WLOGGED');
    await applyActiveMatchForfeit(makeIo(), socket, 'WLOGGED', leaver, 'manual');
    expect(room.matchLogged).toBe(true);
  });

  it('a failed rating write leaves the completion owed (not logged) while the abandon still completes', async () => {
    const room = seed('WOWED');
    vi.mocked(insertRankedGameIdempotent).mockRejectedValueOnce(new Error('db down'));
    const result = await applyActiveMatchForfeit(makeIo(), socket, 'WOWED', leaver, 'manual');
    expect(result).toEqual({ winnerUserId: U2 });
    expect(room.matchLogged).toBe(false);
    expect(room.abandonedAt).toBeTruthy();
    expect(persistRoomMatchLogMock).toHaveBeenCalledWith(room, 'abandoned');
  });
});

describe('terminal arbitration for forfeits', () => {
  const U1 = '11111111-1111-4111-8111-111111111111';
  const U2 = '22222222-2222-4222-8222-222222222222';
  const leaver = { id: 'p1', username: 'P1', userId: U1 };
  const other = { id: 'p2', username: 'P2', userId: U2 };
  const socket = { id: 'sock-p1', data: { userId: U1 } } as any;

  beforeEach(() => {
    resetLiveRoomPersistenceForTests();
    resetRoomRuntimeForTests();
    resetRatingCutoverGateForTests();
    persistRoomMatchLogMock.mockClear();
    emitMpAuthorityFunnelMock.mockClear();
    vi.mocked(processRealtimeMultiplayerGame).mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();
    vi.mocked(supabaseFetch).mockClear();
    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: U1 }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => (typeof value === 'string' && value.trim() ? value.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
  });

  afterEach(() => {
    resetRatingCutoverGateForTests();
    resetLiveRoomPersistenceForTests();
  });

  function seed(roomCode: string, ids: [string | null, string | null] = [U1, U2]) {
    createReservedRoom(roomCode);
    joinRoom(roomCode, 'p1');
    joinRoom(roomCode, 'p2');
    setRoomRoster(roomCode, [
      { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: ids[0] },
      { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: ids[1] },
    ]);
    const room = getRoom(roomCode);
    room.state = {
      config: { scoringMultiple: 5, winningScore: 60, deadTileCount: 2, maxPips: 6, tilesPerPlayer: 7 },
      playerIds: ['p1', 'p2'],
      players: { p1: { id: 'p1', hand: [], score: 3 }, p2: { id: 'p2', hand: [], score: 10 } },
      boneyard: [], deadTiles: [], board: null, sequence: 1,
    } as any;
    return room;
  }
  const abandonEmits = (io: any) =>
    io.__emit.mock.calls.filter(([event]: [string]) => event === 'room:match_abandoned');

  it('two concurrent forfeits on one room: one result, one rating, one room:match_abandoned', async () => {
    seed('ARB1');
    const io = makeIo();
    const results = await Promise.all([
      applyActiveMatchForfeit(io, socket, 'ARB1', leaver, 'disconnect_timeout'),
      applyActiveMatchForfeit(io, socket, 'ARB1', leaver, 'manual'),
      applyActiveMatchForfeit(io, socket, 'ARB1', leaver, 'missed_turns'),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
    expect(abandonEmits(io)).toHaveLength(1);
    expect(persistRoomMatchLogMock).toHaveBeenCalledTimes(1);
    // The winner of the arbitration is the first caller, and its reason is what is rated and emitted.
    expect(getRoom('ARB1').abandonedForfeitReason).toBe('disconnect_timeout');
    expect(abandonEmits(io)[0][1]).toMatchObject({ abandonedForfeitReason: 'disconnect_timeout' });
    expect(getRoom('ARB1').terminalOutcomeClaim).toMatchObject({ kind: 'forfeit', reason: 'disconnect_timeout' });
    expect(emitMpAuthorityFunnelMock).toHaveBeenCalledWith(
      'private_terminal_claim_refused',
      expect.objectContaining({ roomCode: 'ARB1' }),
    );
  });

  it('a forfeit refuses when the normal game over already flipped (winning act awaiting its flush)', async () => {
    const room = seed('ARB2');
    room.state!.gameOver = true;
    const io = makeIo();
    const result = await applyActiveMatchForfeit(io, socket, 'ARB2', leaver, 'disconnect_timeout');
    expect(result).toBeNull();
    expect(room.abandonedAt).toBeUndefined();
    expect(room.terminalOutcomeClaim).toBeUndefined();
    expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
    expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
    expect(abandonEmits(io)).toHaveLength(0);
  });

  it('a forfeit refuses when the game-over claim is already held for this match', async () => {
    const room = seed('ARB3');
    room.terminalOutcomeClaim = { matchId: room.matchId, kind: 'game_over', reason: 'normal', at: 'now' };
    const io = makeIo();
    expect(await applyActiveMatchForfeit(io, socket, 'ARB3', leaver, 'manual')).toBeNull();
    expect(room.abandonedAt).toBeUndefined();
    expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
    expect(abandonEmits(io)).toHaveLength(0);
  });

  it('a claim left by an earlier match (rematch = new matchId) does not block this match', async () => {
    const room = seed('ARB4');
    room.terminalOutcomeClaim = { matchId: 'previous-match-id', kind: 'game_over', reason: 'normal', at: 'then' };
    const io = makeIo();
    expect(await applyActiveMatchForfeit(io, socket, 'ARB4', leaver, 'manual')).toEqual({ winnerUserId: U2 });
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
    expect(abandonEmits(io)).toHaveLength(1);
  });

  it('guest-vs-account disconnect_timeout terminates and emits once, but is never rated', async () => {
    seed('ARB5', ['guest:abc', U2]);
    const io = makeIo();
    const result = await applyActiveMatchForfeit(io, socket, 'ARB5', { ...leaver, userId: 'guest:abc' }, 'disconnect_timeout');
    expect(result).toEqual({ winnerUserId: U2 });
    expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
    expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
    expect(abandonEmits(io)).toHaveLength(1);
    expect(abandonEmits(io)[0][1]).toMatchObject({ abandonedForfeitReason: 'disconnect_timeout' });
    // and a second expiry for the same room is a no-op
    expect(await applyActiveMatchForfeit(io, socket, 'ARB5', { ...leaver, userId: 'guest:abc' }, 'disconnect_timeout')).toBeNull();
    expect(abandonEmits(io)).toHaveLength(1);
  });

  it('two accounts: disconnect_timeout rates once with the disconnect_forfeit treatment', async () => {
    seed('ARB6');
    await applyActiveMatchForfeit(makeIo(), socket, 'ARB6', leaver, 'disconnect_timeout');
    expect(insertRankedGameIdempotent).toHaveBeenCalledTimes(2);
    for (const call of vi.mocked(insertRankedGameIdempotent).mock.calls) {
      expect(call[0]).toMatchObject({
        ratingTreatment: 'disconnect_forfeit',
        completionCause: 'disconnect_timeout',
        source: { sourceType: 'live_room', sourceMatchId: getRoom('ARB6').matchId },
      });
    }
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
  });

  it.each(['manual', 'disconnect_timeout', 'missed_turns'] as const)(
    'emits abandonedForfeitReason=%s additively, keeping every existing field and the message',
    async (reason) => {
      seed(`ARBR_${reason}`.toUpperCase().slice(0, 12));
      const code = `ARBR_${reason}`.toUpperCase().slice(0, 12);
      const io = makeIo();
      await applyActiveMatchForfeit(io, socket, code, leaver, reason);
      expect(abandonEmits(io)[0][1]).toEqual({
        roomCode: code,
        abandonedUserId: U1,
        abandonedUsername: 'P1',
        winnerId: U2,
        message: 'P1 left the game',
        tournamentId: null,
        scheduledTournamentMatchId: null,
        isTournament: false,
        abandonedForfeitReason: reason,
      });
    },
  );

  describe('disconnect guard and post-latch best effort', () => {
    it('guard false at the claim point: null, no claim, no latch, no rating, no emit', async () => {
      const room = seed('ARB9');
      const io = makeIo();
      const guard = vi.fn(() => false);
      expect(await applyActiveMatchForfeit(io, socket, 'ARB9', leaver, 'disconnect_timeout', guard)).toBeNull();
      expect(guard).toHaveBeenCalledTimes(1);
      expect(room.terminalOutcomeClaim).toBeUndefined();
      expect(room.abandonedAt).toBeUndefined();
      expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
      expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
      expect(abandonEmits(io)).toHaveLength(0);
      expect(emitMpAuthorityFunnelMock).toHaveBeenCalledWith(
        'private_terminal_claim_refused',
        expect.objectContaining({ extra: expect.objectContaining({ why: 'guard_failed' }) }),
      );
    });

    it('guard false for a missed_turns forfeit (idle forfeit) on a rated room: refused, nothing claimed, latched or rated', async () => {
      const room = seed('ARB9B');
      const io = makeIo();
      const guard = vi.fn(() => false);
      expect(await applyActiveMatchForfeit(io, socket, 'ARB9B', leaver, 'missed_turns', guard)).toBeNull();
      expect(guard).toHaveBeenCalledTimes(1);
      expect(room.terminalOutcomeClaim).toBeUndefined();
      expect(room.abandonedAt).toBeUndefined();
      expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
      expect(abandonEmits(io)).toHaveLength(0);
    });

    it('guard true: unchanged behaviour; guard is ignored for manual', async () => {
      seed('ARB10');
      const io = makeIo();
      expect(await applyActiveMatchForfeit(io, socket, 'ARB10', leaver, 'disconnect_timeout', () => true))
        .toEqual({ winnerUserId: U2 });
      expect(abandonEmits(io)).toHaveLength(1);
      seed('ARB11');
      const never = vi.fn(() => false);
      expect(await applyActiveMatchForfeit(makeIo(), socket, 'ARB11', leaver, 'manual', never)).toEqual({ winnerUserId: U2 });
      expect(never).not.toHaveBeenCalled();
    });

    it('a reconnect injected during the cutover-fence await prevents the forfeit', async () => {
      const room = seed('ARB12');
      const io = makeIo();
      setLegacyRatingWritersEnforcedForTests(true);
      let release!: () => void;
      const gate = new Promise<void>((r) => { release = r; });
      const original = vi.mocked(supabaseFetch).getMockImplementation()!;
      vi.mocked(supabaseFetch).mockImplementation(async (path: string, init?: any) => {
        if (String(path).includes('rating_cutover_gate')) {
          await gate;
          return [{ quiesced: false }] as never;
        }
        return original(path, init);
      });
      let seatLive = false;
      try {
        const pending = applyActiveMatchForfeit(io, socket, 'ARB12', leaver, 'disconnect_timeout', () => !seatLive);
        seatLive = true; // reattach lands while the fence read is in flight
        release();
        expect(await pending).toBeNull();
      } finally {
        vi.mocked(supabaseFetch).mockImplementation(original);
      }
      expect(room.abandonedAt).toBeUndefined();
      expect(room.terminalOutcomeClaim).toBeUndefined();
      expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
      expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
      expect(abandonEmits(io)).toHaveLength(0);
    });

    it('persistRoomMatchLog throwing after the latch still emits once and rates normally', async () => {
      const room = seed('ARB13');
      const io = makeIo();
      persistRoomMatchLogMock.mockRejectedValueOnce(new Error('archive down'));
      const result = await applyActiveMatchForfeit(io, socket, 'ARB13', leaver, 'manual');
      expect(result).toEqual({ winnerUserId: U2 });
      expect(abandonEmits(io)).toHaveLength(1);
      expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
      expect(room.matchLogged).toBe(true);
    });
  });

  it('a throw between the claim and the latch releases the claim and a retry succeeds exactly once', async () => {
    const room = seed('ARB14');
    const io = makeIo();
    let first = true;
    initRoomSession({} as any, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: U1 }),
      normalizeUsername: (value) => (typeof value === 'string' && value.trim() ? value.trim() : 'Guest'),
      normalizeUserId: (value) => {
        if (first) { first = false; throw new Error('boom before latch'); }
        return typeof value === 'string' && value.trim() ? value.trim() : null;
      },
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog: persistRoomMatchLogMock,
      onGameOver: () => null,
    });
    await expect(applyActiveMatchForfeit(io, socket, 'ARB14', leaver, 'disconnect_timeout')).rejects.toThrow('boom before latch');
    expect(room.terminalOutcomeClaim).toBeUndefined();
    expect(room.abandonedAt).toBeUndefined();
    const [r1, r2] = await Promise.all([
      applyActiveMatchForfeit(io, socket, 'ARB14', leaver, 'disconnect_timeout'),
      applyActiveMatchForfeit(io, socket, 'ARB14', leaver, 'disconnect_timeout'),
    ]);
    expect([r1, r2].filter(Boolean)).toHaveLength(1);
    expect(abandonEmits(io)).toHaveLength(1);
    expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
  });

  describe('write-ahead intent fenced vs transient', () => {
    async function withSupabaseFailing<T>(error: Error, run: () => Promise<T>): Promise<T> {
      const original = vi.mocked(supabaseFetch).getMockImplementation()!;
      vi.mocked(supabaseFetch).mockImplementation(async (path: string, init?: any) => {
        // Writes only: the stale-instance ownership read (GET) is not what this fence test fails.
        if ((String(path).includes('room_live_session') || String(path).includes('persist_room_live_session')) && (init?.method ?? 'GET') !== 'GET') {
          throw error;
        }
        return original(path, init);
      });
      try {
        return await run();
      } finally {
        vi.mocked(supabaseFetch).mockImplementation(original);
      }
    }

    it('a fenced (stale-writer) intent aborts: no ranked rows, no rating, no emit, claim and abandon rolled back', async () => {
      const room = seed('ARB7');
      const io = makeIo();
      const result = await withSupabaseFailing(new Error('room_live_session_stale_writer'), () =>
        applyActiveMatchForfeit(io, socket, 'ARB7', leaver, 'disconnect_timeout'));
      expect(result).toBeNull();
      expect(insertRankedGameIdempotent).not.toHaveBeenCalled();
      expect(processRealtimeMultiplayerGame).not.toHaveBeenCalled();
      expect(abandonEmits(io)).toHaveLength(0);
      expect(persistRoomMatchLogMock).not.toHaveBeenCalled();
      expect(room.terminalOutcomeClaim).toBeUndefined();
      expect(room.abandonedAt).toBeUndefined();
      expect(room.abandonedReason).toBeUndefined();
      expect(room.abandonedForfeitReason).toBeUndefined();
      expect(room.matchLogged).toBe(false);
      expect(emitMpAuthorityFunnelMock).toHaveBeenCalledWith(
        'private_forfeit_fenced_abort',
        expect.objectContaining({ roomCode: 'ARB7' }),
      );
    });

    it('a transient intent failure keeps the owed-completion semantics: forfeit still completes and rates', async () => {
      const room = seed('ARB8');
      const io = makeIo();
      const result = await withSupabaseFailing(new Error('Supabase request timed out'), () =>
        applyActiveMatchForfeit(io, socket, 'ARB8', leaver, 'manual'));
      expect(result).toEqual({ winnerUserId: U2 });
      expect(processRealtimeMultiplayerGame).toHaveBeenCalledTimes(1);
      expect(abandonEmits(io)).toHaveLength(1);
      expect(room.abandonedAt).toBeTruthy();
      expect(room.terminalOutcomeClaim).toMatchObject({ kind: 'forfeit' });
    });
  });
});
