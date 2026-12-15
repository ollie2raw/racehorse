/**
 * An aborted (never dealt) matchmaking room must cancel its pending save retry and debounce, must never be written back
 * to room_live_sessions afterwards (not by a retry, a debounce, or a write that was already in flight), and its row must
 * not be left behind for a hydration to resurrect.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';
import { initRoomSession, resetRoomSessionStoresForTests } from '../multiplayer/roomSession';
import { hasLiveSaveRetry } from '../multiplayer/liveSaveRetry';
import {
  ensureRoomHydrated,
  resetLiveRoomPersistenceForTests,
  setLiveRoomWriterEpochForTests,
} from '../multiplayer/roomLivePersistence';
import { deferred, flush, makeFakeIo, makeFakeSocket, type FakeIo, type FakeSocket } from './mmTestKit';

type Mode = 'ok' | 'fail';
let mode: Mode;
let gate: ReturnType<typeof deferred<void>> | null;
const liveRows = new Map<string, unknown>();
const liveWrites: string[] = [];
const liveDeletes: string[] = [];
/** Every POST attempt (success or failure), by room code. */
const attempts: string[] = [];
const sessionCalls = () => liveWrites.length;

const supabaseFetchMock = vi.fn(async (path: string, init?: { method?: string; body?: string }) => {
  if (path.includes('/room_live_sessions')) {
    if (init?.method === 'DELETE') {
      const code = decodeURIComponent(path.match(/room_code=eq\.([^&]+)/)![1]);
      liveDeletes.push(code);
      liveRows.delete(code);
      return undefined;
    }
    if (init?.method === 'POST') {
      for (const row of JSON.parse(String(init.body)) as Array<{ room_code: string }>) attempts.push(row.room_code);
      const g = gate;
      if (g) await g.promise;
      if (mode === 'fail') throw new Error('database unavailable');
      for (const row of JSON.parse(String(init.body)) as Array<{ room_code: string }>) {
        liveWrites.push(row.room_code);
        liveRows.set(row.room_code, row);
      }
      return undefined;
    }
    if (init?.method === 'GET') {
      const code = decodeURIComponent(path.match(/room_code=eq\.([^&]+)/)![1]);
      return liveRows.has(code) ? [liveRows.get(code)] : [];
    }
  }
  if (path.includes('matchmaking_matches') && path.includes('status=eq.in_progress')) return [];
  if (path.startsWith('/rest/v1/profiles')) return [{ glicko_rating: 1500 }];
  return undefined;
});

vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: (path: string, init?: unknown) => supabaseFetchMock(path, init as never) };
});
vi.mock('../moderation/blockStore', async () => {
  const actual = await vi.importActual<typeof import('../moderation/blockStore')>('../moderation/blockStore');
  return { ...actual, listBlockCounterpartiesOrNull: vi.fn(async () => new Set<string>()) };
});
vi.mock('./persistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persistence')>();
  return { ...actual, recordMatchStart: vi.fn(async ({ roomCode }: { roomCode: string }) => ({ id: `mm-${roomCode}`, roomCode })) };
});

const { registerMatchmakingHandlers, resetMatchmakingRuntimeForTests, sweepTickets, abortMatchmakingMatchAndRequeue } =
  await import('./index');
const { getTicketBook } = await import('./ticketBook');

const T0 = 1_700_000_000_000;
const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
let io: FakeIo;

function sock(id: string, userId: string): FakeSocket {
  const s = makeFakeSocket(io, id, userId);
  registerMatchmakingHandlers(io as never, s as never, vi.fn());
  return s;
}
async function call(s: FakeSocket, event: string, payload?: unknown) {
  const ack = vi.fn();
  await s.trigger(event, payload, ack);
  return ack.mock.calls[0]?.[0];
}

/** Pair A and B; the room is reserved and offered. */
async function offered() {
  const a = sock('sa1', UA);
  const b = sock('sb1', UB);
  await call(a, 'queue:join', {});
  vi.setSystemTime(Date.now() + 1000);
  await call(b, 'queue:join', {});
  await vi.advanceTimersByTimeAsync(0);
  await flush(50);
  const code = getTicketBook().get(UA)!.roomCode!;
  return { a, b, code };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(T0);
  mode = 'ok';
  gate = null;
  liveRows.clear();
  liveWrites.length = 0;
  liveDeletes.length = 0;
  attempts.length = 0;
  supabaseFetchMock.mockClear();
  rooms.resetRoomRuntimeForTests();
  resetRoomSessionStoresForTests();
  resetLiveRoomPersistenceForTests();
  resetMatchmakingRuntimeForTests();
  io = makeFakeIo();
  initRoomSession(io as never, {
    resolveSocketIdentity: async () => ({ username: 'Guest', userId: null }),
    normalizeUsername: (v: unknown) => String(v ?? 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
    tryHydrateMatchmakingRoomShell: async () => 'skipped' as const,
    waitUntilMatchmakingRoomSocketsReady: async () => 'ready' as const,
    onAfterMatchStarted: async () => undefined,
    notifyRoomPlayersInGame: () => undefined,
    persistRoomMatchLog: async () => undefined,
    onGameOver: () => null,
  } as never);
  setLiveRoomWriterEpochForTests(7);
});
afterEach(() => {
  resetMatchmakingRuntimeForTests();
  rooms.resetRoomRuntimeForTests();
  resetLiveRoomPersistenceForTests();
  vi.useRealTimers();
});

type Abort = (code: string, a: FakeSocket, b: FakeSocket) => Promise<void>;
const aborts: Array<[string, Abort]> = [
  ['seat_timeout', async () => { vi.setSystemTime(Date.now() + 31_000); await sweepTickets(io as never); }],
  ['decline', async (code, _a, b) => { await call(b, 'queue:decline', { roomCode: code }); }],
  ['sync_failed', async (code) => { await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed'); }],
];

describe('(1) degraded room with a pending retry, then the real abortOffer', () => {
  for (const [name, abort] of aborts) {
    it(`${name}: cancels the retry; no live-session write ever follows`, async () => {
      mode = 'fail';
      const { a, b, code } = await offered();
      await vi.advanceTimersByTimeAsync(200); // the reserved room's debounced persist fails -> degraded + retry timer
      expect(rooms.peekRoom(code)!.durability.status).toBe('degraded');
      expect(hasLiveSaveRetry(code)).toBe(true);
      await abort(code, a, b);
      expect(rooms.peekRoom(code)).toBeUndefined();
      expect(hasLiveSaveRetry(code)).toBe(false);
      mode = 'ok';
      const before = liveWrites.filter((c) => c === code).length;
      const mine = () => attempts.filter((c) => c === code).length;
      const p0 = mine();
      await vi.advanceTimersByTimeAsync(15 * 60_000);
      expect(mine()).toBe(p0); // (sync_failed requeues both players, who re-pair into a NEW room: not counted)
      expect(liveWrites.filter((c) => c === code).length).toBe(before);
      expect(liveRows.has(code)).toBe(false);
    });
  }
});

describe('(3) in-flight and pending persists at abort', () => {
  it('a pending debounce at abort never writes', async () => {
    const { code } = await offered(); // persist for the reserved room is scheduled at 75ms; not yet fired
    expect(rooms.peekRoom(code)).toBeDefined();
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(liveWrites.filter((c) => c === code)).toEqual([]);
    expect(liveRows.has(code)).toBe(false);
  });

  it('a write in flight at abort lands late: the row is removed and nothing is rescheduled', async () => {
    gate = deferred<void>();
    const { code } = await offered();
    await vi.advanceTimersByTimeAsync(200); // write started, held on the gate
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    const held = gate;
    gate = null;
    held.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await flush(50);
    expect(liveRows.has(code)).toBe(false);
    expect(hasLiveSaveRetry(code)).toBe(false);
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(liveRows.has(code)).toBe(false);
    expect(liveWrites.filter((c) => c === code).length).toBeLessThanOrEqual(1);
  });

  it('a FAILED write in flight at abort schedules no retry', async () => {
    gate = deferred<void>();
    mode = 'fail';
    const { code } = await offered();
    await vi.advanceTimersByTimeAsync(200);
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    const held = gate;
    gate = null;
    held.resolve();
    await vi.advanceTimersByTimeAsync(0);
    await flush(50);
    expect(hasLiveSaveRetry(code)).toBe(false);
    mode = 'ok';
    const p0 = attempts.filter((c) => c === code).length;
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(attempts.filter((c) => c === code).length).toBe(p0);
    expect(liveRows.has(code)).toBe(false);
  });
});

describe('no resurrection', () => {
  it('a row that had already landed is deleted by the abort, and hydration finds nothing', async () => {
    const { code } = await offered();
    await vi.advanceTimersByTimeAsync(200); // landed
    expect(liveRows.has(code)).toBe(true);
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    await flush(50);
    expect(liveRows.has(code)).toBe(false);
    expect(liveDeletes).toContain(code);
    const result = await ensureRoomHydrated(code);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('hydrated"');
  });
});
