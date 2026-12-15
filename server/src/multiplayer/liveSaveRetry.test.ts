/** Live save retry: backoff, single flight, supersession, disposal, exhaustion. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import { createReservedRoom, type Room } from '../rooms';
import { supabaseFetch } from '../supabaseUtils';
import { createInitialRoomDurabilityState } from './roomDurability';
import { recordOperationalFailure } from '../operationalTelemetry';
import { deleteRoom, resetRoomRuntimeForTests } from '../rooms';
import {
  LIVE_SAVE_RETRY_MAX_ATTEMPTS,
  hasLiveSaveRetry,
  liveSaveRetryDelayMs,
  setLiveSaveRetryRandomForTests,
} from './liveSaveRetry';
import {
  cancelScheduledLiveRoomPersistence,
  flushScheduledLiveRoomPersistence,
  persistLiveRoomSessionNow,
  schedulePersistLiveRoomSession,
  setLiveRoomPersistenceShuttingDown,
  resetLiveRoomPersistenceForTests,
  setLiveRoomWriterEpochForTests,
} from './roomLivePersistence';

vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));
vi.mock('../operationalTelemetry', () => ({ recordOperationalFailure: vi.fn() }));

const t = (low: number, high: number) => ({ low: Math.min(low, high), high: Math.max(low, high) });
const roster = [
  { seatId: 'seat-a', userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', username: 'A' },
  { seatId: 'seat-b', userId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', username: 'B' },
];

function mkState(sequence: number): GameState {
  return {
    config: { maxPips: 6, tilesPerPlayer: 7, deadTileCount: 2, scoringMultiple: 5, blockedHandRule: 'lowestPips', endHandBonus: 'sumOpponentPenalties', winningScore: 60 },
    playerIds: ['seat-a', 'seat-b'],
    players: {
      'seat-a': { id: 'seat-a', hand: [t(6, 5)], score: 12 },
      'seat-b': { id: 'seat-b', hand: [t(4, 4)], score: 8 },
    },
    board: null, boneyard: [t(6, 6)], deadTiles: [t(0, 0), t(1, 1)],
    currentPlayerIndex: 0, handNumber: 2, handOpen: true, handOver: false, gameOver: false,
    winnerId: null, consecutivePasses: 0, sequence,
  } as GameState;
}

function mkRoom(code: string, sequence = 14): Room {
  // Registered like a production room: an unregistered (deleted) room is never retried.
  const room = createReservedRoom(code);
  Object.assign(room, {
    code, players: ['seat-a', 'seat-b'], state: mkState(sequence), config: { winningScore: 60 },
    asyncStateVersion: 3, nextHandReady: new Set(), rematchReady: new Set(), matchStartReady: new Set(),
    lastHandEndedNotifiedHand: null, lastHandEndedAtMs: null, lastBroadcastScores: {}, ghostMoveLogs: {},
    ghostTurnIndex: 0, matchId: '11111111-1111-4111-8111-111111111111', matchLogged: false, leadTracker: null,
    eventLogVersion: 1, eventSequence: 0, events: [],
  });
  room.durability = createInitialRoomDurabilityState(room);
  return room;
}

type Outcome = 'ok' | Error;
let outcomes: Outcome[];
let defaultOutcome: Outcome;
const written: Array<{ code: string; sequence: number }> = [];

beforeEach(() => {
  vi.useFakeTimers();
  resetLiveRoomPersistenceForTests();
  setLiveRoomWriterEpochForTests(7);
  setLiveSaveRetryRandomForTests(() => 0.5); // zero jitter
  vi.mocked(recordOperationalFailure).mockClear();
  written.length = 0;
  outcomes = [];
  defaultOutcome = 'ok';
  vi.mocked(supabaseFetch).mockReset();
  vi.mocked(supabaseFetch).mockImplementation(async (path: string, init?: RequestInit) => {
    if (path.includes('/room_live_sessions') && init?.method === 'POST') {
      const outcome = outcomes.length > 0 ? outcomes.shift()! : defaultOutcome;
      if (outcome !== 'ok') throw outcome;
      for (const row of JSON.parse(String(init.body)) as Array<Record<string, unknown>>) {
        written.push({ code: String(row.room_code), sequence: Number(row.game_state_sequence) });
      }
      return undefined;
    }
    if (path.includes('/mp_authority_events')) return undefined;
    throw new Error(`unexpected supabaseFetch call: ${init?.method ?? 'GET'} ${path}`);
  });
});

afterEach(() => {
  setLiveSaveRetryRandomForTests(null);
  resetRoomRuntimeForTests();
  resetLiveRoomPersistenceForTests();
  vi.useRealTimers();
});


const fail = () => new Error('database unavailable');
const posts = () => vi.mocked(supabaseFetch).mock.calls.filter(([p]) => String(p).includes('/room_live_sessions')).length;

describe('backoff schedule', () => {
  it('(b) delay_n = min(30s, 1s*2^n) with +/-20% jitter', () => {
    const lo = () => 0;
    const hi = () => 1;
    const mid = () => 0.5;
    const expected = [1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000];
    expected.forEach((base, n) => {
      expect(liveSaveRetryDelayMs(n, mid)).toBe(base);
      expect(liveSaveRetryDelayMs(n, lo)).toBe(Math.round(base * 0.8));
      expect(liveSaveRetryDelayMs(n, hi)).toBe(Math.round(base * 1.2));
    });
  });

  it('(b) real attempts land at 1s, 3s, 7s, 15s, 31s, 61s, 91s', async () => {
    defaultOutcome = fail();
    const room = mkRoom('BACK01');
    await persistLiveRoomSessionNow(room, roster);
    expect(posts()).toBe(1);
    const at = [1000, 3000, 7000, 15000, 31000, 61000, 91000];
    let now = 0;
    for (let i = 0; i < at.length; i += 1) {
      await vi.advanceTimersByTimeAsync(at[i] - now - 1);
      expect(posts()).toBe(i + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(posts()).toBe(i + 2);
      now = at[i];
    }
  });
});

describe('one retry in flight per room', () => {
  it('(c) repeated failures and concurrent commits never add a second timer or attempt', async () => {
    defaultOutcome = fail();
    const room = mkRoom('ONE001');
    await persistLiveRoomSessionNow(room, roster);
    expect(vi.getTimerCount()).toBe(1);
    for (let i = 0; i < 5; i += 1) {
      schedulePersistLiveRoomSession(room, roster);
      await vi.advanceTimersByTimeAsync(75);
      expect(vi.getTimerCount()).toBe(1);
    }
    expect(posts()).toBe(6); // 1 initial + 5 commit writes, no retry yet (t=375ms)
    await vi.advanceTimersByTimeAsync(700);
    expect(posts()).toBe(7);
    expect(vi.getTimerCount()).toBe(1);
  });

  it('(c) two rooms retry independently', async () => {
    defaultOutcome = fail();
    const a = mkRoom('IND001');
    const b = mkRoom('IND002');
    await persistLiveRoomSessionNow(a, roster);
    await vi.advanceTimersByTimeAsync(500);
    await persistLiveRoomSessionNow(b, roster);
    expect(vi.getTimerCount()).toBe(2);
    defaultOutcome = 'ok';
    await vi.advanceTimersByTimeAsync(600); // a's retry at 1000
    expect(a.durability.status).toBe('healthy');
    expect(b.durability.status).toBe('degraded');
    expect(hasLiveSaveRetry('IND002')).toBe(true);
    await vi.advanceTimersByTimeAsync(1000);
    expect(b.durability.status).toBe('healthy');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('success from another path', () => {
  it('(f) a commit write that lands cancels the retry and resets the budget', async () => {
    defaultOutcome = fail();
    const room = mkRoom('SUCC01');
    await persistLiveRoomSessionNow(room, roster);
    await vi.advanceTimersByTimeAsync(1000); // retry 1 fails, next at +2000
    expect(hasLiveSaveRetry('SUCC01')).toBe(true);
    defaultOutcome = 'ok';
    schedulePersistLiveRoomSession(room, roster);
    await vi.advanceTimersByTimeAsync(75);
    expect(room.durability.status).toBe('healthy');
    expect(hasLiveSaveRetry('SUCC01')).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    const n = posts();
    await vi.advanceTimersByTimeAsync(120_000);
    expect(posts()).toBe(n);
    // fresh budget: the next failure starts again at 1s
    defaultOutcome = fail();
    await persistLiveRoomSessionNow(room, roster);
    expect(posts()).toBe(n + 1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(posts()).toBe(n + 2);
  });

  it('(f) a synchronous flush that lands cancels the retry', async () => {
    defaultOutcome = fail();
    const room = mkRoom('SUCC02');
    await persistLiveRoomSessionNow(room, roster);
    defaultOutcome = 'ok';
    schedulePersistLiveRoomSession(room, roster);
    await flushScheduledLiveRoomPersistence('SUCC02');
    expect(room.durability.status).toBe('healthy');
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('disposal', () => {
  async function degraded(code: string) {
    defaultOutcome = fail();
    const room = mkRoom(code);
    await persistLiveRoomSessionNow(room, roster);
    expect(vi.getTimerCount()).toBe(1);
    defaultOutcome = 'ok';
    return room;
  }
  const quiet = async () => {
    const n = posts();
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(posts()).toBe(n);
    expect(vi.getTimerCount()).toBe(0);
  };

  it('(g) deleteRoom cancels the timer', async () => {
    await degraded('DISP01');
    deleteRoom('DISP01');
    expect(vi.getTimerCount()).toBe(0);
    await quiet();
  });

  it('(g) terminal finalize (cancelScheduledLiveRoomPersistence) cancels the timer', async () => {
    await degraded('DISP02');
    cancelScheduledLiveRoomPersistence('DISP02');
    expect(vi.getTimerCount()).toBe(0);
    await quiet();
  });

  it('(g) a different matchId in the same code inherits nothing', async () => {
    const room = await degraded('DISP03');
    room.matchId = '22222222-2222-4222-8222-222222222222';
    await quiet();
  });

  it('(g) a replacement room object for the same code inherits nothing', async () => {
    const old = await degraded('DISP04');
    deleteRoom('DISP04');
    expect(vi.getTimerCount()).toBe(0);
    const fresh = mkRoom('DISP04');
    defaultOutcome = fail();
    await persistLiveRoomSessionNow(fresh, roster);
    expect(vi.getTimerCount()).toBe(1);
    defaultOutcome = 'ok';
    await vi.advanceTimersByTimeAsync(5000);
    expect(fresh.durability.status).toBe('healthy');
    expect(old.durability.status).toBe('degraded');
  });

  it('(A) an unregistered (deleted) room is not current: its failure schedules no retry', async () => {
    const room = mkRoom('DISP07');
    deleteRoom('DISP07');
    defaultOutcome = fail();
    await persistLiveRoomSessionNow(room, roster);
    expect(posts()).toBe(0); // a disposed room is never written
    expect(vi.getTimerCount()).toBe(0);
  });

  it('(g) persistenceShuttingDown cancels at attempt time and blocks new scheduling', async () => {
    await degraded('DISP05');
    setLiveRoomPersistenceShuttingDown(true);
    await quiet();
    defaultOutcome = fail();
    await persistLiveRoomSessionNow(mkRoom('DISP06'), roster);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('exhaustion', () => {
  it('(h) stops after the budget, reports once, stays degraded, and a later failure gets a fresh budget', async () => {
    defaultOutcome = fail();
    const room = mkRoom('EXH001');
    await persistLiveRoomSessionNow(room, roster);
    await vi.advanceTimersByTimeAsync(20 * 60_000);
    expect(posts()).toBe(1 + LIVE_SAVE_RETRY_MAX_ATTEMPTS);
    expect(recordOperationalFailure).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordOperationalFailure).mock.calls[0][0]).toBe('live_room_save_retry_exhausted');
    expect(room.durability.status).toBe('degraded');
    expect(vi.getTimerCount()).toBe(0);
    expect(hasLiveSaveRetry('EXH001')).toBe(false);

    schedulePersistLiveRoomSession(room, roster); // later commit, still failing
    await vi.advanceTimersByTimeAsync(75);
    expect(hasLiveSaveRetry('EXH001')).toBe(true);
    const n = posts();
    await vi.advanceTimersByTimeAsync(1000);
    expect(posts()).toBe(n + 1);
    defaultOutcome = 'ok';
    await vi.advanceTimersByTimeAsync(3000);
    expect(room.durability.status).toBe('healthy');
  });
});

describe('telemetry', () => {
  it('emits private_durability_retry_attempt per attempt and keeps degrade events', async () => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
    defaultOutcome = fail();
    const room = mkRoom('TEL001');
    await persistLiveRoomSessionNow(room, roster);
    await vi.advanceTimersByTimeAsync(1000);
    const lines = info.mock.calls.map((c) => String(c[1]));
    expect(lines.filter((l) => l.includes('private_durability_degraded')).length).toBe(2);
    const retry = lines.filter((l) => l.includes('private_durability_retry_attempt'));
    expect(retry.length).toBe(1);
    expect(retry[0]).toContain('"attempt":1');
    expect(retry[0]).toContain('TEL001');
    info.mockRestore();
  });
});
