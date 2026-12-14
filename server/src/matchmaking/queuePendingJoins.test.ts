/**
 * Per-account queue uniqueness while a queue:join awaits its rating read.
 *
 * Old rule (pendingJoins): the second join of the same account was rejected as already_queued.
 * Ticket rule: a VERIFIED account re-searching (another tab, a new socket after a network drop) REPLACES its own
 * in-flight search and keeps its original wait; the first join acks 'cancelled' and creates nothing. A GUEST id is
 * client-asserted, so a guest never replaces anything: the second join is still already_queued.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { deferred, makeFakeIo, makeFakeSocket, flush } from './mmTestKit';

const ratingGates: Array<ReturnType<typeof deferred<number>>> = [];
vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return {
    ...actual,
    supabaseFetch: async (path: string) => {
      if (path.startsWith('/rest/v1/profiles')) {
        const g = ratingGates.shift();
        return [{ glicko_rating: g ? await g.promise : 1200 }];
      }
      return [];
    },
  };
});
vi.mock('../moderation/blockStore', async () => {
  const actual = await vi.importActual<typeof import('../moderation/blockStore')>('../moderation/blockStore');
  return { ...actual, listBlockCounterpartiesOrNull: vi.fn(async () => new Set<string>()) };
});

const { registerMatchmakingHandlers, getMatchmakingQueueServiceForTests, resetMatchmakingRuntimeForTests } =
  await import('./index');

describe('matchmaking per-account uniqueness while the first join awaits its rating', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
    vi.setSystemTime(1_000_000);
    resetMatchmakingRuntimeForTests();
    ratingGates.length = 0;
  });
  afterEach(() => {
    resetMatchmakingRuntimeForTests();
    vi.useRealTimers();
  });

  it('a second join of the same verified account replaces the first: first acks cancelled, one queue entry, original wait kept', async () => {
    const io = makeFakeIo();
    const s1 = makeFakeSocket(io, 's1', 'user-abc');
    const s2 = makeFakeSocket(io, 's2', 'user-abc');
    registerMatchmakingHandlers(io as never, s1 as never, vi.fn());
    registerMatchmakingHandlers(io as never, s2 as never, vi.fn());
    const g1 = deferred<number>();
    const g2 = deferred<number>();
    ratingGates.push(g1, g2);
    const ack1 = vi.fn();
    const ack2 = vi.fn();
    const p1 = s1.trigger('queue:join', { userId: 'user-abc', username: 'player' }, ack1);
    vi.setSystemTime(1_005_000);
    const p2 = s2.trigger('queue:join', { userId: 'user-abc', username: 'player' }, ack2);
    await flush();
    g1.resolve(1200);
    g2.resolve(1200);
    await Promise.all([p1, p2]);

    expect(ack1.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
    expect(ack2.mock.calls[0][0]).toMatchObject({ ok: true });
    const queued = getMatchmakingQueueServiceForTests()!.list();
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ socketId: 's2', userId: 'user-abc', joinedAtMs: 1_000_000 });
    expect(io.__emittedTo('s1', 'queue:ended')).toEqual([{ reason: 'replaced' }]);
  });

  it('a guest id is never replaced: the second join is already_queued and the first still queues once', async () => {
    const io = makeFakeIo();
    const s1 = makeFakeSocket(io, 's1', null);
    const s2 = makeFakeSocket(io, 's2', null);
    registerMatchmakingHandlers(io as never, s1 as never, vi.fn());
    registerMatchmakingHandlers(io as never, s2 as never, vi.fn());
    const g1 = deferred<number>();
    ratingGates.push(g1);
    const ack1 = vi.fn();
    const ack2 = vi.fn();
    const p1 = s1.trigger('queue:join', { userId: 'guest-abc', username: 'player' }, ack1);
    await s2.trigger('queue:join', { userId: 'guest-abc', username: 'player' }, ack2);
    g1.resolve(1200);
    await p1;
    expect(ack2.mock.calls[0][0]).toMatchObject({ ok: false, error: 'already_queued' });
    expect(ack1.mock.calls[0][0]).toMatchObject({ ok: true });
    expect(getMatchmakingQueueServiceForTests()!.list().map((p) => p.socketId)).toEqual(['s1']);
  });
});
