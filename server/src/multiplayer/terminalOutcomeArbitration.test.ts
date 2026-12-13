import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReservedRoom, deleteRoom, getRoom, joinRoom, startGame } from '../rooms';
import { broadcastStateUpdate, initRoomSession, setRoomRoster } from './roomSession';
import { resetRoomEventLog } from '../roomEvents';
import {
  claimTerminalOutcome,
  getTerminalOutcomeClaim,
  releaseTerminalOutcomeClaim,
} from './terminalOutcomeClaim';
import { createGameOverPersistScheduler } from '../realtime/gameOverPersistence';

vi.mock('../supabaseUtils', () => ({
  supabaseFetch: vi.fn(async () => undefined),
}));

function makeIo() {
  return {
    sockets: { sockets: new Map(), adapter: { rooms: new Map() } },
    to: () => ({ emit: vi.fn(), except: () => ({ emit: vi.fn() }) }),
  } as any;
}

const onGameOver = vi.fn(() => null);

function initSession() {
  initRoomSession(makeIo(), {
    resolveSocketIdentity: async () => ({ username: 'Guest', userId: null }),
    normalizeUsername: (v: unknown) => (typeof v === 'string' ? v : 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
    tryHydrateMatchmakingRoomShell: async () => 'skipped',
    waitUntilMatchmakingRoomSocketsReady: async () => undefined,
    onAfterMatchStarted: async () => undefined,
    notifyRoomPlayersInGame: () => undefined,
    maybeFinalizeTournamentMatch: () => undefined,
    persistRoomMatchLog: async () => undefined,
    onGameOver,
    finalizeTournamentMatch: vi.fn(),
  });
}

async function makeGameOverRoom(code: string) {
  createReservedRoom(code, { winningScore: 30 });
  joinRoom(code, 'p1');
  joinRoom(code, 'p2');
  setRoomRoster(code, [
    { id: 'p1', socketId: '', username: 'P1', userId: 'u1' },
    { id: 'p2', socketId: '', username: 'P2', userId: 'u2' },
  ]);
  await startGame(code, makeIo());
  const started = getRoom(code);
  started.state!.gameOver = true;
  started.state!.handOver = true;
  started.state!.winnerId = started.state!.playerIds[0];
  return started;
}

describe('terminal outcome arbitration: normal game over side', () => {
  beforeEach(() => {
    onGameOver.mockClear();
    initSession();
  });
  afterEach(() => {
    ['TOA_WIN', 'TOA_FF', 'TOA_RE'].forEach(deleteRoom);
  });

  it('game over takes the claim before scheduling the persist, and schedules it exactly once', async () => {
    const room = await makeGameOverRoom('TOA_WIN');
    broadcastStateUpdate('TOA_WIN');
    broadcastStateUpdate('TOA_WIN');
    expect(onGameOver).toHaveBeenCalledTimes(1);
    expect(getTerminalOutcomeClaim(room)).toMatchObject({ kind: 'game_over', reason: 'normal', matchId: room.matchId });
  });

  it('a forfeit that already owns the match stops the game-over persist from being scheduled', async () => {
    const room = await makeGameOverRoom('TOA_FF');
    expect(claimTerminalOutcome(room, 'forfeit', 'disconnect_timeout').claimed).toBe(true);
    broadcastStateUpdate('TOA_FF');
    expect(onGameOver).not.toHaveBeenCalled();
    expect(room.gameOverPersistStatus ?? 'idle').toBe('idle');
    expect(room.matchLogged).toBe(false);
  });

  it('a claim is per matchId: a rematch (new matchId) is not blocked by the previous forfeit claim', async () => {
    const room = await makeGameOverRoom('TOA_RE');
    claimTerminalOutcome(room, 'forfeit', 'manual');
    resetRoomEventLog(room);
    expect(getTerminalOutcomeClaim(room)).toBeNull();
    expect(claimTerminalOutcome(room, 'game_over', 'normal').claimed).toBe(true);
    broadcastStateUpdate('TOA_RE');
    expect(onGameOver).toHaveBeenCalledTimes(1);
  });

  it('second claim is refused; release only removes the claim its owner took', async () => {
    const room = await makeGameOverRoom('TOA_RE');
    const first = claimTerminalOutcome(room, 'forfeit', 'manual');
    expect(first.claimed).toBe(true);
    const second = claimTerminalOutcome(room, 'forfeit', 'missed_turns');
    expect(second.claimed).toBe(false);
    if (first.claimed && !second.claimed) {
      expect(second.held).toBe(first.claim);
      releaseTerminalOutcomeClaim(room, { ...first.claim });
      expect(getTerminalOutcomeClaim(room)).not.toBeNull();
      releaseTerminalOutcomeClaim(room, first.claim);
      expect(getTerminalOutcomeClaim(room)).toBeNull();
    }
  });

  it('the scheduled persist is a no-op (no ranked write, matchLogged untouched) if a forfeit owns the match', async () => {
    const room = await makeGameOverRoom('TOA_FF');
    claimTerminalOutcome(room, 'forfeit', 'manual');
    const run = createGameOverPersistScheduler(makeIo())({
      room,
      sourceMatchId: room.matchId,
      cfg: room.config,
      aId: 'p1',
      bId: 'p2',
      a: { id: 'p1', socketId: '', username: 'P1', userId: '11111111-1111-4111-8111-111111111111' },
      b: { id: 'p2', socketId: '', username: 'P2', userId: '22222222-2222-4222-8222-222222222222' },
      scoreA: 30,
      scoreB: 10,
      winnerSeatId: 'p1',
    } as any);
    await expect(run()).resolves.toBe('succeeded');
    expect(room.matchLogged).toBe(false);
    expect(room.gameOverPersistStatus ?? 'idle').not.toBe('succeeded');
  });
});
