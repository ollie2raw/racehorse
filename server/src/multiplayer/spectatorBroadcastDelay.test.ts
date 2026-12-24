import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createReservedRoom, deleteRoom, getRoom, joinRoom, startGame } from '../rooms';
import { broadcastStateUpdate, initRoomSession, setRoomRoster } from './roomSession';

vi.mock('../supabaseUtils', () => ({ supabaseFetch: vi.fn(async () => undefined) }));

const T0 = Date.UTC(2041, 5, 1, 12, 0, 0);
const SPECTATOR_USER = '3f2b9c1e-8a44-4d52-9b0e-6a1f2c3d4e5f';

type FakeSocket = { id: string; data: Record<string, unknown>; connected: boolean; rooms: Set<string>; emit: ReturnType<typeof vi.fn>; join: (c: string) => void };
const fakeSocket = (id: string, data: Record<string, unknown>, code: string): FakeSocket => ({ id, data, connected: true, rooms: new Set([code]), emit: vi.fn(), join: vi.fn() });

function makeIo(code: string, sockets: FakeSocket[]) {
  return {
    sockets: { sockets: new Map(sockets.map((s) => [s.id, s])), adapter: { rooms: new Map([[code, new Set(sockets.map((s) => s.id))]]) } },
    to: () => ({ emit: vi.fn(), except: () => ({ emit: vi.fn() }) }),
    emit: vi.fn(),
  } as never;
}

function init(io: never) {
  initRoomSession(io, {
    resolveSocketIdentity: async () => ({ username: 'Guest', userId: null }),
    normalizeUsername: (v: unknown) => (typeof v === 'string' ? v : 'Guest'),
    normalizeUserId: (v: unknown) => (typeof v === 'string' ? v : null),
    tryHydrateMatchmakingRoomShell: async () => 'skipped',
    waitUntilMatchmakingRoomSocketsReady: async () => undefined,
    onAfterMatchStarted: async () => undefined,
    notifyRoomPlayersInGame: () => undefined,
    maybeFinalizeTournamentMatch: () => undefined,
    persistRoomMatchLog: async () => undefined,
    onGameOver: () => null,
  } as never);
}

async function liveRoom(code: string, rated: boolean, io: never) {
  createReservedRoom(code, { winningScore: 30 });
  joinRoom(code, 'p1');
  joinRoom(code, 'p2');
  setRoomRoster(code, [
    { id: 'p1', socketId: 'sock-p1', username: 'P1', userId: 'u1' },
    { id: 'p2', socketId: 'sock-p2', username: 'P2', userId: 'u2' },
  ]);
  await startGame(code, io);
  const room = getRoom(code);
  if (rated) room.matchmakingMatchId = 'matchmaking:1';
  return room;
}

describe('live socket feed to spectators of a rated room is delayed', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    delete process.env.SPECTATOR_RATED_DELAY_MS;
  });
  afterEach(() => { ['SBD_RATED', 'SBD_PRIV'].forEach(deleteRoom); vi.useRealTimers(); delete process.env.SPECTATOR_RATED_DELAY_MS; });

  async function run(code: string, rated: boolean) {
    const player = fakeSocket('sock-p1', { playerId: 'p1' }, code);
    const spectator = fakeSocket('sock-spec', { userId: SPECTATOR_USER, playerId: 'sock-spec', isSpectator: true }, code);
    const io = makeIo(code, [player, spectator]);
    init(io);
    await liveRoom(code, rated, io);
    broadcastStateUpdate(code);
    return { player, spectator };
  }
  const events = (s: FakeSocket) => s.emit.mock.calls.map((c) => c[0] as string);

  it('players get the update at once; the spectator gets it only after the delay', async () => {
    const { player, spectator } = await run('SBD_RATED', true);
    expect(events(player)).toContain('state:update');
    expect(events(spectator)).not.toContain('state:update');
    expect(events(spectator)).not.toContain('state:spectate');
    vi.advanceTimersByTime(59_000);
    expect(events(spectator)).not.toContain('state:update');
    vi.advanceTimersByTime(2_000);
    expect(events(spectator)).toContain('state:update');
    expect(events(spectator)).toContain('state:spectate');
  });

  it('what the spectator receives, now or later, has every hand hidden and the boneyard anonymised', async () => {
    const { spectator } = await run('SBD_RATED', true);
    vi.advanceTimersByTime(61_000);
    for (const call of spectator.emit.mock.calls) {
      const state = (call[1] as { state?: { players: Record<string, { hand: unknown[] }>; boneyard: Array<{ high: number; low: number }> } }).state;
      if (!state) continue;
      for (const p of Object.values(state.players)) expect(p.hand).toEqual([]);
      expect(state.boneyard.every((t) => t.high === -1 && t.low === -1)).toBe(true);
    }
  });

  it('a socket that is not a spectator is never delayed, even when its seat is not mapped yet', async () => {
    const code = 'SBD_RATED';
    const unmapped = fakeSocket('sock-unmapped', { userId: SPECTATOR_USER }, code);
    const io = makeIo(code, [unmapped]);
    init(io);
    await liveRoom(code, true, io);
    broadcastStateUpdate(code);
    expect(events(unmapped)).toContain('state:update');
  });

  it('a private room that opted in to spectators is not delayed', async () => {
    const { spectator } = await run('SBD_PRIV', false);
    expect(events(spectator)).toContain('state:update');
  });

  it('with the delay set to 0 a rated room is immediate again (the rollback)', async () => {
    process.env.SPECTATOR_RATED_DELAY_MS = '0';
    const { spectator } = await run('SBD_RATED', true);
    expect(events(spectator)).toContain('state:update');
  });
});

import { beginSpectating, clearSpectatorFrames, emitToSpectatorSocket, endSpectating, frameForJoiningSpectator, recordSpectatorFrame, resetSpectatorFramesForTests, sendJoinFramesToSpectator } from '../spectator/spectatorDelay';

describe('delayed frames follow the socket: leave, switch, cap, and the join snapshot', () => {
  const ratedRoom = (code: string) => ({ code, matchmakingMatchId: 'mm', matchId: `match-${code}`, config: {} }) as never;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(T0);
    delete process.env.SPECTATOR_RATED_DELAY_MS;
    resetSpectatorFramesForTests();
  });
  afterEach(() => { vi.useRealTimers(); delete process.env.SPECTATOR_RATED_DELAY_MS; });

  const spectatorOf = (code: string) => {
    const s = fakeSocket('s1', {}, code);
    beginSpectating(s, code);
    return s;
  };

  it('spectate A, leave, join B: A\'s frames never arrive', () => {
    const s = spectatorOf('ROOMA');
    emitToSpectatorSocket(s, 'state:update', { n: 1 }, ratedRoom('ROOMA'));
    // leave A (room switch), spectate B
    s.rooms.delete('ROOMA');
    endSpectating(s);
    s.rooms.add('ROOMB');
    beginSpectating(s, 'ROOMB');
    emitToSpectatorSocket(s, 'state:update', { n: 2 }, ratedRoom('ROOMB'));
    vi.advanceTimersByTime(61_000);
    expect(s.emit.mock.calls.map((c) => (c[1] as { n: number }).n)).toEqual([2]);
  });

  it('a frame for a room the socket has left is dropped even without a new session', () => {
    const s = spectatorOf('ROOMA');
    emitToSpectatorSocket(s, 'state:update', { n: 1 }, ratedRoom('ROOMA'));
    s.rooms.delete('ROOMA');
    vi.advanceTimersByTime(61_000);
    expect(s.emit).not.toHaveBeenCalled();
  });

  it('leaving and sitting down as a player clears the spectator mark and cancels waiting frames', () => {
    const s = spectatorOf('ROOMA');
    emitToSpectatorSocket(s, 'state:update', { n: 1 }, ratedRoom('ROOMA'));
    endSpectating(s);
    expect(s.data.isSpectator).toBe(false);
    vi.advanceTimersByTime(61_000);
    expect(s.emit).not.toHaveBeenCalled();
  });

  it('at the cap the oldest non-final frame is dropped: the newest frame and a game-over frame still arrive', () => {
    const s = spectatorOf('ROOMA');
    for (let i = 0; i < 200; i += 1) emitToSpectatorSocket(s, 'state:update', { n: i, state: { gameOver: false } }, ratedRoom('ROOMA'));
    emitToSpectatorSocket(s, 'state:update', { n: 200, state: { gameOver: true } }, ratedRoom('ROOMA'));
    emitToSpectatorSocket(s, 'state:update', { n: 201, state: { gameOver: false } }, ratedRoom('ROOMA'));
    vi.advanceTimersByTime(61_000);
    const seen = s.emit.mock.calls.map((c) => (c[1] as { n: number }).n);
    expect(seen).toContain(200);
    expect(seen).toContain(201);
    expect(seen).not.toContain(0);
    expect(seen.length).toBe(200);
  });

  it('the join snapshot is the newest frame at least the delay old, or the earliest while the game is younger', () => {
    const room = ratedRoom('ROOMJ');
    recordSpectatorFrame('ROOMJ', { tag: 'first' }, room, T0);
    recordSpectatorFrame('ROOMJ', { tag: 'second' }, room, T0 + 30_000);
    recordSpectatorFrame('ROOMJ', { tag: 'third' }, room, T0 + 90_000);
    expect(frameForJoiningSpectator('ROOMJ', 'match-ROOMJ', T0 + 40_000)).toEqual({ tag: 'first' });
    expect(frameForJoiningSpectator('ROOMJ', 'match-ROOMJ', T0 + 100_000)).toEqual({ tag: 'second' });
    expect(frameForJoiningSpectator('ROOMJ', 'match-ROOMJ', T0 + 160_000)).toEqual({ tag: 'third' });
    expect(frameForJoiningSpectator('ROOMJ', 'another-match', T0 + 160_000)).toBeNull();
  });

  describe('a spectator who joins mid-window', () => {
    const room = () => ratedRoom('ROOMJ');
    const updates = (s: FakeSocket) => s.emit.mock.calls.map((c) => (c[1] as { tag?: string }).tag);
    function seed() {
      recordSpectatorFrame('ROOMJ', { tag: 'old', state: { gameOver: false } }, room(), T0 - 90_000);
      recordSpectatorFrame('ROOMJ', { tag: 'mid', state: { gameOver: false } }, room(), T0 - 20_000);
      recordSpectatorFrame('ROOMJ', { tag: 'over', state: { gameOver: true } }, room(), T0 - 5_000);
    }

    it('gets the old frame now, then each newer frame when it turns the delay old, ending with the game-over frame', () => {
      seed();
      const s = spectatorOf('ROOMJ');
      expect(sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room())).toBe(true);
      expect(updates(s)).toEqual(['old']);
      vi.advanceTimersByTime(39_000);
      expect(updates(s)).toEqual(['old']);
      vi.advanceTimersByTime(2_000); // mid is 20 s old now + 41 s = 61 s
      expect(updates(s)).toEqual(['old', 'mid']);
      vi.advanceTimersByTime(40_000);
      expect(updates(s)).toEqual(['old', 'mid', 'over']);
    });

    it('join then leave cancels every scheduled frame', () => {
      seed();
      const s = spectatorOf('ROOMJ');
      sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room());
      s.rooms.delete('ROOMJ');
      endSpectating(s);
      vi.advanceTimersByTime(120_000);
      expect(updates(s)).toEqual(['old']);
    });

    it('join twice delivers each frame once', () => {
      seed();
      const s = spectatorOf('ROOMJ');
      sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room());
      beginSpectating(s, 'ROOMJ');
      sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room());
      vi.advanceTimersByTime(120_000);
      expect(updates(s)).toEqual(['old', 'old', 'mid', 'over']);
    });

    it('a seated player who spectated earlier gets nothing delayed after sitting down (seat path ends spectating)', () => {
      seed();
      const s = spectatorOf('ROOMJ');
      sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room());
      endSpectating(s); // what ensureSocketDataSeat does
      vi.advanceTimersByTime(120_000);
      expect(updates(s)).toEqual(['old']);
      expect(s.data.isSpectator).toBe(false);
    });

    it('a disconnected socket receives nothing', () => {
      seed();
      const s = spectatorOf('ROOMJ');
      sendJoinFramesToSpectator(s, 'ROOMJ', 'match-ROOMJ', room());
      s.connected = false;
      vi.advanceTimersByTime(120_000);
      expect(updates(s)).toEqual(['old']);
    });

    it('a recorded frame does not change when the live state it was built from changes later', () => {
      const live = { board: { tiles: [1] } };
      recordSpectatorFrame('ROOMJ', { tag: 'x', state: live }, room(), T0 - 90_000);
      live.board.tiles.push(2);
      const frame = frameForJoiningSpectator('ROOMJ', 'match-ROOMJ', T0) as { state: typeof live };
      expect(frame.state.board.tiles).toEqual([1]);
    });

    it('deleting the room drops its frames', () => {
      seed();
      clearSpectatorFrames('ROOMJ');
      expect(frameForJoiningSpectator('ROOMJ', 'match-ROOMJ', T0)).toBeNull();
    });
  });
});
