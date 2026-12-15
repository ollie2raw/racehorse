/**
 * Key behaviours of the live save retry, written against the public persistence API only (so they also run on the
 * pre-retry code, where they fail).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import { createReservedRoom, resetRoomRuntimeForTests, type Room } from '../rooms';
import { supabaseFetch } from '../supabaseUtils';
import { createInitialRoomDurabilityState, markRoomDurabilityPending } from './roomDurability';
import { evaluateRoomDurabilityOperation } from './roomDurabilityPolicy';
import {
  persistLiveRoomSessionNow,
  resetLiveRoomPersistenceForTests,
  setLiveRoomWriterEpochForTests,
} from './roomLivePersistence';

vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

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
  resetRoomRuntimeForTests();
  resetLiveRoomPersistenceForTests();
  vi.useRealTimers();
});

describe('live save retry: idle recovery', () => {
  it('(a) an idle room whose save failed recovers with no further move', async () => {
    const room = mkRoom('IDLE01');
    outcomes = [new Error('database unavailable'), new Error('database unavailable')];
    expect(await persistLiveRoomSessionNow(room, roster)).toBe(false);
    expect(room.durability.status).toBe('degraded');
    expect(evaluateRoomDurabilityOperation(room, 'join_new_player').allowed).toBe(false);

    await vi.advanceTimersByTimeAsync(60_000);

    expect(room.durability.status).toBe('healthy');
    expect(written).toEqual([{ code: 'IDLE01', sequence: 14 }]);
    expect(evaluateRoomDurabilityOperation(room, 'join_new_player').allowed).toBe(true);
    expect(evaluateRoomDurabilityOperation(room, 'reconnect_existing_player', { attachSource: 'hydrated_from_db' } as never).allowed).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('live save retry: newest state only', () => {
  it('(d) a mutation between the failure and the retry is what gets written', async () => {
    const room = mkRoom('NEWEST');
    outcomes = [new Error('database unavailable')];
    await persistLiveRoomSessionNow(room, roster);
    room.state = mkState(15);
    room.asyncStateVersion += 1;
    markRoomDurabilityPending(room); // what a commit hook does before it schedules
    outcomes = [];
    await vi.advanceTimersByTimeAsync(60_000);
    expect(written.map((w) => w.sequence)).toEqual([15]);
    expect(room.durability.status).toBe('healthy');
  });
});

describe('live save retry: fence refusal', () => {
  it('(e) a DB fence refusal is terminal: no retry, ever', async () => {
    const room = mkRoom('FENCE1');
    outcomes = [new Error('room_live_session_stale_write')];
    expect(await persistLiveRoomSessionNow(room, roster)).toBe(false);
    expect(room.durability.status).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
    const calls = vi.mocked(supabaseFetch).mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(vi.mocked(supabaseFetch).mock.calls.length).toBe(calls);
    expect(written).toEqual([]);
  });

  it('(e) a pending retry is cancelled when the room turns failed', async () => {
    const room = mkRoom('FENCE2');
    outcomes = [new Error('database unavailable'), new Error('room_live_session_terminal_regression')];
    await persistLiveRoomSessionNow(room, roster);
    expect(room.durability.status).toBe('degraded');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(room.durability.status).toBe('failed');
    expect(vi.getTimerCount()).toBe(0);
    const calls = vi.mocked(supabaseFetch).mock.calls.length;
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(vi.mocked(supabaseFetch).mock.calls.length).toBe(calls);
  });
});
