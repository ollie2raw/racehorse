/**
 * Cross-process terminal-outcome fence (application side). Two "processes" (P1 = old instance at writer
 * epoch 1, P2 = new instance at epoch 2) share ONE fake Supabase store; every store call is a manual gate so
 * each interleaving is replayed deterministically. P1 and P2 hold the same match under different in-memory
 * room codes (FENCEP1 / FENCEP2) that the fake store folds to one room_live_sessions row (FENCE).
 *
 * The fake store emulates the REAL database rules only where production has them:
 *  - room_live_sessions: lower writer epoch rejected, terminal -> non-terminal rejected (the trigger). It does
 *    NOT reject game_over <-> abandoned or a different winner: that is the gap under test.
 *  - room_match_logs: PostgREST upsert semantics (merge / ignore duplicates, conditional PATCH).
 *  - ranked_games: unique (player_id, source_match_id), ignore-duplicates.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GameState } from '../game/types';
import { createReservedRoom, getRoom, joinRoom, resetRoomRuntimeForTests } from '../rooms';
import { createHydratedRoomDurabilityState, captureRoomDurabilityFence } from './roomDurability';
import * as livePersistence from './roomLivePersistence';
import { initRoomSession, resetRoomSessionStoresForTests, setRoomRoster } from './roomSession';
import { applyActiveMatchForfeit } from './roomForfeit';
import { persistRoomMatchLog } from './roomMatchLogPersistence';
import { getTerminalOutcomeClaim } from './terminalOutcomeClaim';
import { processRealtimeMultiplayerGame } from '../ranking/periodService';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { supabaseFetch } from '../supabaseUtils';
import { resetRatingCutoverGateForTests } from '../ranking/ratingCutoverGate';

type Proc = 'P1' | 'P2';
type Row = Record<string, any>;

const store = vi.hoisted(() => ({
  live: new Map<string, Row>(),
  logs: new Map<string, Row>(),
  ranked: new Map<string, Row>(),
  failLiveReads: 0 as number | 'always',
  failLiveReadAfter: -1 as number,
  liveReads: 0,
  current: 'P1' as 'P1' | 'P2',
  pending: [] as Array<{ owner: 'P1' | 'P2'; label: string; go: () => void }>,
  autoRelease: false,
  epochOf: { P1: 1, P2: 2 } as Record<'P1' | 'P2', number>,
  setEpoch: (_e: number) => {},
}));

const canon = (code: string) => code.trim().toUpperCase().replace(/P[12]$/, '');

function gate(label: string): Promise<void> {
  const owner = store.current;
  if (store.autoRelease) return Promise.resolve();
  return new Promise<void>((resolve) => store.pending.push({ owner, label, go: resolve }));
}

const isTerminal = (s: string) => s === 'game_over' || s === 'abandoned';

vi.mock('../ranking/periodService', () => ({
  processRealtimeMultiplayerGame: vi.fn(async () => ({ playerA: { delta: -10 }, playerB: { delta: 10 } })),
}));

vi.mock('../ranking/insertRankedGameIdempotent', () => ({
  insertRankedGameIdempotent: vi.fn(async (input: any) => {
    await gate(`ranked:${input.playerId}`);
    const key = `${input.playerId}|${input.source.sourceMatchId}`;
    if (store.ranked.has(key)) return { isNew: false, game: null };
    const row = { id: key, player_id: input.playerId, outcome: input.outcome, cause: input.completionCause };
    store.ranked.set(key, row);
    return { isNew: true, game: row };
  }),
}));

vi.mock('../supabaseUtils', () => ({
  supabaseFetch: vi.fn(async (path: string, init?: RequestInit) => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (path.includes('rating_cutover_gate')) return [{ quiesced: false }];
    if (path.includes('/profiles?id=eq.')) {
      const userId = path.match(/eq\.([^&]+)/)?.[1] ?? 'unknown';
      return [{ id: userId, glicko_rating: 1500, glicko_rd: 350, glicko_vol: 0.06 }];
    }
    if (path.includes('/room_live_sessions')) {
      if (method === 'GET') {
        await gate('GET live');
        store.liveReads += 1;
        if (store.failLiveReads === 'always' || (store.failLiveReadAfter >= 0 && store.liveReads > store.failLiveReadAfter)) {
          throw new Error('Supabase request failed: 503 upstream unavailable');
        }
        const code = canon(decodeURIComponent(path.match(/room_code=eq\.([^&]+)/)?.[1] ?? ''));
        const row = store.live.get(code);
        return row ? [structuredClone(row)] : [];
      }
      if (method === 'POST') {
        await gate('POST live');
        const rows = JSON.parse(String(init!.body)) as Row[];
        for (const row of rows) {
          const code = canon(String(row.room_code));
          const stored = store.live.get(code);
          const epoch = Number(row.room_shell?.writerEpoch ?? 0);
          if (stored) {
            const storedEpoch = Number(stored.room_shell?.writerEpoch ?? 0);
            if (epoch < storedEpoch) throw new Error('Supabase request failed: 400 room_live_session_stale_writer');
            if (isTerminal(stored.status) && !isTerminal(row.status)) {
              throw new Error('Supabase request failed: 400 room_live_session_terminal_regression');
            }
          }
          store.live.set(code, { ...row, room_code: code });
        }
        return undefined;
      }
      if (method === 'DELETE') {
        await gate('DELETE live');
        store.live.delete(canon(decodeURIComponent(path.match(/room_code=eq\.([^&]+)/)?.[1] ?? '')));
        return undefined;
      }
    }
    if (path.includes('/room_match_logs')) {
      const prefer = String((init?.headers as Record<string, string> | undefined)?.Prefer ?? '');
      if (method === 'POST') {
        await gate(`POST log`);
        const rows = JSON.parse(String(init!.body)) as Row[];
        const inserted: Row[] = [];
        for (const row of rows) {
          const id = String(row.match_id);
          if (!store.logs.has(id) || prefer.includes('merge-duplicates')) {
            store.logs.set(id, row);
            inserted.push(row);
          }
        }
        // ignore-duplicates + return=representation answers only the inserted rows; minimal answers nothing.
        return prefer.includes('return=representation') ? inserted : undefined;
      }
      if (method === 'PATCH') {
        await gate(`PATCH log`);
        const id = decodeURIComponent(path.match(/match_id=eq\.([^&]+)/)?.[1] ?? '');
        const eq = path.match(/status=eq\.([a-z_]+)/)?.[1];
        const inList = path.match(/status=in\.\(([^)]*)\)/)?.[1]?.split(',');
        const stored = store.logs.get(id);
        if (!stored || (eq && stored.status !== eq) || (inList && !inList.includes(stored.status))) return [];
        const next = { ...stored, ...JSON.parse(String(init!.body)) };
        store.logs.set(id, next);
        return [next];
      }
      if (method === 'GET') {
        const id = decodeURIComponent(path.match(/match_id=eq\.([^&]+)/)?.[1] ?? '');
        const row = store.logs.get(id);
        return row ? [row] : [];
      }
    }
    return [];
  }),
}));

vi.mock('./mpAuthorityTelemetry', () => ({
  emitMpAuthorityFunnel: vi.fn(),
  resolveMpAuthoritySourceType: vi.fn(() => 'private'),
}));

const UA = '11111111-1111-4111-8111-111111111111'; // seat-a
const UB = '22222222-2222-4222-8222-222222222222'; // seat-b
const MATCH = 'match-fence-1';
const t = (low: number, high: number) => ({ low: Math.min(low, high), high: Math.max(low, high) });

function mkState(): GameState {
  return {
    config: { maxPips: 6, tilesPerPlayer: 7, deadTileCount: 2, scoringMultiple: 5, blockedHandRule: 'lowestPips', endHandBonus: 'sumOpponentPenalties', winningScore: 60 },
    playerIds: ['seat-a', 'seat-b'],
    players: { 'seat-a': { id: 'seat-a', hand: [t(6, 5)], score: 0 }, 'seat-b': { id: 'seat-b', hand: [t(4, 4)], score: 0 } },
    board: { left: [t(6, 6)], right: [t(6, 3)] },
    boneyard: [t(1, 0)],
    deadTiles: [t(0, 0), t(1, 1)],
    currentPlayerIndex: 0,
    handNumber: 1,
    handOpen: true,
    handOver: false,
    gameOver: false,
    winnerId: null,
    consecutivePasses: 0,
    sequence: 3,
  } as GameState;
}

function seed(proc: Proc) {
  const code = `FENCE${proc}`;
  const room = createReservedRoom(code);
  joinRoom(code, 'seat-a');
  joinRoom(code, 'seat-b');
  room.players = ['seat-a', 'seat-b'];
  room.state = mkState();
  room.matchId = MATCH;
  room.disconnectExpiries = {};
  room.durability = createHydratedRoomDurabilityState(room, captureRoomDurabilityFence(room));
  setRoomRoster(code, [
    { id: 'seat-a', socketId: 'sock-a', username: 'A', userId: UA },
    { id: 'seat-b', socketId: 'sock-b', username: 'B', userId: UB },
  ]);
  room.eventSequence = 1;
  room.events = [{ sequence: 1, type: 'game_started', timestamp: new Date().toISOString(), payload: {} } as any];
  return room;
}

function seedLive(over: Partial<Row> & { epoch?: number } = {}) {
  const { epoch = 1, ...rest } = over;
  store.live.set('FENCE', {
    room_code: 'FENCE',
    match_id: MATCH,
    status: 'playing',
    room_shell: epoch ? { writerEpoch: epoch } : {},
    ...rest,
  });
}

const settle = async () => { for (let i = 0; i < 40; i += 1) await new Promise((r) => setImmediate(r)); };

/** Release the first pending store call of `owner` whose label starts with `label`, then let that process run on. */
async function step(owner: Proc, label: string) {
  await settle();
  const idx = store.pending.findIndex((p) => p.owner === owner && p.label.startsWith(label));
  if (idx < 0) throw new Error(`no pending ${owner} ${label}; pending: ${store.pending.map((p) => `${p.owner}:${p.label}`).join(', ')}`);
  const [p] = store.pending.splice(idx, 1);
  store.current = owner;
  livePersistence.setLiveRoomWriterEpochForTests(store.epochOf[owner]);
  p.go();
  await settle();
}

/** Release every pending store call of `owner` (and the ones it queues next) until it has none. */
async function runAll(owner: Proc) {
  for (let i = 0; i < 60; i += 1) {
    await settle();
    const next = store.pending.find((x) => x.owner === owner);
    if (!next) return;
    await step(owner, next.label);
  }
}

async function drain() {
  store.autoRelease = true;
  for (let i = 0; i < 60 && store.pending.length; i += 1) {
    const p = store.pending.shift()!;
    store.current = p.owner;
    livePersistence.setLiveRoomWriterEpochForTests(store.epochOf[p.owner]);
    p.go();
    await settle();
  }
  await settle();
}

const abandoner = { id: 'seat-a', username: 'A', userId: UA };
const io = { to: vi.fn(() => ({ emit: vi.fn() })), sockets: { sockets: { get: () => undefined } } } as any;
const sock = { id: 'sock-a', data: {} } as any;

/** P1 (old instance) starts a disconnect-timeout forfeit of seat-a. */
function startForfeit() {
  store.current = 'P1';
  livePersistence.setLiveRoomWriterEpochForTests(1);
  return applyActiveMatchForfeit(io, sock, 'FENCEP1', abandoner, 'disconnect_timeout').then(
    (v) => ({ ok: true as const, v }),
    (e) => ({ ok: false as const, e }),
  );
}

/**
 * P2 (new instance) finishes the SAME match normally, winner = seat-a: the terminal writes of the real game over
 * (ranked rows for both seats, rating when both are new, archive 'completed' + live game_over + delete).
 */
async function p2GameOver(prefix?: (label: string) => Promise<void>) {
  store.current = 'P2';
  livePersistence.setLiveRoomWriterEpochForTests(2);
  const room = getRoom('FENCEP2');
  room.state = { ...room.state!, gameOver: true, handOver: true, winnerId: 'seat-a' } as GameState;
  room.matchLogged = true;
  const common = { gameType: 'multiplayer', playedAt: new Date().toISOString(), source: { sourceType: 'live_room', sourceMatchId: MATCH } } as any;
  const [ia, ib] = await Promise.all([
    insertRankedGameIdempotent({ ...common, playerId: UA, opponentId: UB, outcome: 'win', completionCause: 'normal' }),
    insertRankedGameIdempotent({ ...common, playerId: UB, opponentId: UA, outcome: 'loss', completionCause: 'normal' }),
  ]);
  if (ia.isNew && ib.isNew) await processRealtimeMultiplayerGame({} as any);
  await persistRoomMatchLog(room, 'completed');
  void prefix;
}

const rankedOutcomes = () => [...store.ranked.values()].map((r) => `${r.player_id === UA ? 'A' : 'B'}:${r.outcome}`).sort();
const ratingCalls = () => vi.mocked(processRealtimeMultiplayerGame).mock.calls.length;
const logStatus = () => store.logs.get(MATCH)?.status;

/** Winner per ranked row pair must agree: A:win with B:loss, or A:loss with B:win, never two of the same. */
function expectRankedRowsAgree() {
  const out = rankedOutcomes();
  if (out.length < 2) return;
  expect(out).toHaveLength(2);
  const a = out.find((o) => o.startsWith('A'))!.split(':')[1];
  const b = out.find((o) => o.startsWith('B'))!.split(':')[1];
  expect(a === 'win' ? b === 'loss' : a === 'loss' && b === 'win').toBe(true);
}

describe('terminal outcome fence (two processes, one store)', () => {
  beforeEach(() => {
    store.live.clear(); store.logs.clear(); store.ranked.clear(); store.pending.length = 0;
    store.failLiveReads = 0; store.failLiveReadAfter = -1; store.liveReads = 0; store.autoRelease = false; store.current = 'P1';
    vi.mocked(processRealtimeMultiplayerGame).mockClear();
    vi.mocked(insertRankedGameIdempotent).mockClear();
    vi.mocked(supabaseFetch).mockClear();
    resetRoomRuntimeForTests();
    resetRoomSessionStoresForTests();
    resetRatingCutoverGateForTests();
    livePersistence.resetLiveRoomPersistenceForTests();
    initRoomSession(io, {
      resolveSocketIdentity: async () => ({ username: 'Player', userId: UA }),
      normalizeUsername: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : 'Guest'),
      normalizeUserId: (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null),
      tryHydrateMatchmakingRoomShell: async () => 'skipped',
      waitUntilMatchmakingRoomSocketsReady: async () => undefined,
      onAfterMatchStarted: async () => undefined,
      notifyRoomPlayersInGame: () => undefined,
      persistRoomMatchLog,
      onGameOver: () => null,
    } as any);
    seed('P1');
    seed('P2');
    seedLive({ epoch: 1 });
  });
  afterEach(() => {
    livePersistence.resetLiveRoomPersistenceForTests();
  });

  describe('(1) late forfeit on P1 vs normal game over on P2', () => {
    it('baseline: with no competitor the forfeit rates exactly once and archives abandoned', async () => {
      const forfeit = startForfeit();
      await drain();
      expect((await forfeit).ok).toBe(true);
      expect(rankedOutcomes()).toEqual(['A:loss', 'B:win']);
      expect(ratingCalls()).toBe(1);
      expect(logStatus()).toBe('abandoned');
    });

    it('order A: P1 durable intent, then P2 completes the whole game over, then P1 resumes: archive stays completed, rating <= once', async () => {
      const forfeit = startForfeit();
      await step('P1', 'GET live');
      await step('P1', 'POST live'); // the write-ahead intent (abandoned, epoch 1): the trigger allows P2 to follow it
      const over = p2GameOver();
      await runAll('P2');
      await over;
      await drain();
      await forfeit;
      expect(logStatus()).toBe('completed');
      expectRankedRowsAgree();
      expect(ratingCalls()).toBeLessThanOrEqual(1);
    });

    it('order B: P1 intent + profile reads done, P2 finishes everything, then P1 inserts ranked + archives', async () => {
      const forfeit = startForfeit();
      await settle();
      // let P1 run until it blocks at its first ranked insert (or earlier gate), releasing only P1 store calls
      for (let i = 0; i < 6; i += 1) {
        await settle();
        const p = store.pending.find((x) => x.owner === 'P1' && !x.label.startsWith('ranked'));
        if (!p) break;
        await step('P1', p.label);
      }
      const over = p2GameOver();
      // P2 first (everything it needs), P1's ranked inserts last
      for (let i = 0; i < 40; i += 1) {
        const next = store.pending.find((x) => x.owner === 'P2');
        if (!next) break;
        await step('P2', next.label);
      }
      await over;
      await drain();
      await forfeit;
      expect(logStatus()).toBe('completed');
      expectRankedRowsAgree();
      expect(ratingCalls()).toBeLessThanOrEqual(1);
      // every ranked row says seat-a won (the game over), never the stale forfeit
      expect(rankedOutcomes()).toEqual(['A:win', 'B:loss']);
    });

    it('order C: P2 completes first, then P1 starts its forfeit: P1 aborts, nothing it writes survives', async () => {
      const over = p2GameOver();
      await drain();
      await over;
      store.autoRelease = false;
      const forfeit = startForfeit();
      await drain();
      await forfeit;
      expect(logStatus()).toBe('completed');
      expect(rankedOutcomes()).toEqual(['A:win', 'B:loss']);
      expect(ratingCalls()).toBe(1);
    });

    it('RESIDUAL (needs the room_terminal_outcomes claim, see docs/design/terminal-outcome-fence.md): P1 passes its last read, then P2 and P1 split the two ranked inserts', async () => {
      const forfeit = startForfeit();
      for (let i = 0; i < 8; i += 1) {
        await settle();
        const p = store.pending.find((x) => x.owner === 'P1' && !x.label.startsWith('ranked'));
        if (!p) break;
        await step('P1', p.label);
      }
      // P1 is now blocked on its two ranked inserts. P2 wins seat B's insert first, P1 then takes seat A's.
      const over = p2GameOver();
      await settle();
      await step('P2', `ranked:${UB}`);
      await step('P1', `ranked:${UA}`);
      await drain();
      await over;
      await forfeit;
      // Documented, accepted, residual: the rows disagree and no rating is applied (neither side saw both new).
      expect(ratingCalls()).toBe(0);
      expect(rankedOutcomes()).toEqual(['A:loss', 'B:loss']);
      // The archive is still first-terminal-wins (only one kind survives).
      expect(['completed', 'abandoned']).toContain(logStatus());
    });
  });

  describe('(2) stale-instance guard on a disconnect forfeit', () => {
    const expectAborted = async (forfeit: ReturnType<typeof startForfeit>) => {
      await drain();
      await forfeit;
      expect(vi.mocked(insertRankedGameIdempotent)).not.toHaveBeenCalled();
      expect(ratingCalls()).toBe(0);
      expect(store.logs.has(MATCH)).toBe(false);
    };

    it('aborts when the stored live session is already terminal (game_over)', async () => {
      seedLive({ epoch: 1, status: 'game_over' });
      await expectAborted(startForfeit());
      expect(getTerminalOutcomeClaim(getRoom('FENCEP1'))).toBeNull();
      expect(getRoom('FENCEP1').abandonedAt).toBeUndefined();
      expect(store.live.get('FENCE')!.status).toBe('game_over');
    });

    it('aborts when the stored row belongs to a higher writer epoch', async () => {
      seedLive({ epoch: 2, status: 'playing' });
      await expectAborted(startForfeit());
      expect(getTerminalOutcomeClaim(getRoom('FENCEP1'))).toBeNull();
      expect(getRoom('FENCEP1').abandonedAt).toBeUndefined();
    });

    it('aborts when the stored row is a different match (retired / rematch)', async () => {
      seedLive({ epoch: 1, status: 'playing', match_id: 'some-other-match' });
      await expectAborted(startForfeit());
    });

    it('unreadable stored row before the intent: fails closed (no ranked writes), unlatched and retryable (the grace backoff retries a throw)', async () => {
      store.failLiveReads = 'always';
      const forfeit = startForfeit();
      await drain();
      const result = await forfeit;
      expect(result.ok).toBe(false);
      expect(vi.mocked(insertRankedGameIdempotent)).not.toHaveBeenCalled();
      expect(getRoom('FENCEP1').abandonedAt).toBeUndefined();
      expect(getTerminalOutcomeClaim(getRoom('FENCEP1'))).toBeNull();
      // the retry (read healthy again) goes through
      store.failLiveReads = 0;
      const again = startForfeit();
      await drain();
      expect((await again).ok).toBe(true);
      expect(rankedOutcomes()).toEqual(['A:loss', 'B:win']);
    });

    it('unreadable stored row after the intent (second read): no ranked writes now, completion stays owed for the recovery sweep', async () => {
      store.failLiveReadAfter = 1; // first read ok, every later read fails
      const forfeit = startForfeit();
      await drain();
      await forfeit;
      expect(vi.mocked(insertRankedGameIdempotent)).not.toHaveBeenCalled();
      expect(getRoom('FENCEP1').matchLogged).toBe(false);
      // intent row retained as the durable replay source
      expect(store.live.get('FENCE')!.status).toBe('abandoned');
      expect(store.live.get('FENCE')!.room_shell.completionPending).toBe(true);
    });

    it('a legitimate forfeit still goes through when the stored row is this process\'s own non-terminal row', async () => {
      seedLive({ epoch: 1, status: 'playing' });
      const forfeit = startForfeit();
      await drain();
      expect((await forfeit).ok).toBe(true);
      expect(rankedOutcomes()).toEqual(['A:loss', 'B:win']);
      expect(ratingCalls()).toBe(1);
      expect(logStatus()).toBe('abandoned');
    });

    it('a legitimate forfeit still goes through when no live row is stored (nothing to prove against)', async () => {
      store.live.clear();
      const forfeit = startForfeit();
      await drain();
      expect((await forfeit).ok).toBe(true);
      expect(ratingCalls()).toBe(1);
    });
  });

  describe('(3) archive writer is first-terminal-wins across kinds', () => {
    it('completed then abandoned for one match_id keeps completed', async () => {
      store.autoRelease = true;
      await persistRoomMatchLog(getRoom('FENCEP2'), 'completed');
      await persistRoomMatchLog(getRoom('FENCEP1'), 'abandoned');
      expect(logStatus()).toBe('completed');
    });

    it('abandoned then completed upgrades to completed and finalizes (deletes) the live session', async () => {
      store.autoRelease = true;
      const p2 = getRoom('FENCEP2');
      p2.state = { ...p2.state!, gameOver: true, handOver: true, winnerId: 'seat-a' } as GameState;
      p2.matchLogged = true;
      await persistRoomMatchLog(getRoom('FENCEP1'), 'abandoned');
      expect(logStatus()).toBe('abandoned');
      livePersistence.setLiveRoomWriterEpochForTests(1);
      await persistRoomMatchLog(p2, 'completed');
      expect(logStatus()).toBe('completed');
      expect(store.live.has('FENCE')).toBe(false);
    });

    it('in-flight reconnect: cleanup archives abandoned, the game then finishes, the completed archive wins and cleans up', async () => {
      store.autoRelease = true;
      const room = getRoom('FENCEP1');
      livePersistence.setLiveRoomWriterEpochForTests(1);
      // cleanup's abandoned archive lands (its live finalize is then superseded by the reconnect guard)
      await persistRoomMatchLog(room, 'abandoned', { shouldFinalize: () => false, restoreLiveSession: async () => undefined });
      expect(logStatus()).toBe('abandoned');
      // the reconnect restores a playing live row, the game finishes
      seedLive({ epoch: 1, status: 'playing' });
      room.state = { ...room.state!, gameOver: true, handOver: true, winnerId: 'seat-a' } as GameState;
      room.matchLogged = true;
      await persistRoomMatchLog(room, 'completed');
      expect(logStatus()).toBe('completed');
      expect(store.live.has('FENCE')).toBe(false);
      // a late abandoned archive can no longer downgrade it
      await persistRoomMatchLog(room, 'abandoned');
      expect(logStatus()).toBe('completed');
    });

    it('same-kind rewrite still replaces the archive (enrichment) as before', async () => {
      store.autoRelease = true;
      const room = getRoom('FENCEP2');
      await persistRoomMatchLog(room, 'completed');
      room.eventSequence = 2;
      room.events = [...room.events, { sequence: 2, type: 'late_event', timestamp: new Date().toISOString(), payload: {} } as any];
      await persistRoomMatchLog(room, 'completed');
      expect(logStatus()).toBe('completed');
      expect(store.logs.get(MATCH)!.event_count).toBe(2);
    });

    it('a refused abandoned writer does not write its terminal status to the live session', async () => {
      store.autoRelease = true;
      await persistRoomMatchLog(getRoom('FENCEP2'), 'completed');
      const before = structuredClone(store.live.get('FENCE') ?? null);
      livePersistence.setLiveRoomWriterEpochForTests(2);
      await persistRoomMatchLog(getRoom('FENCEP1'), 'abandoned');
      expect(store.live.get('FENCE') ?? null).toEqual(before);
    });
  });
});
