/**
 * Ticket-integrity regressions for quick match. Everything is deterministic: the rating read and recordMatchStart are
 * held on controlled deferred promises, the clock is a faked Date (no real sleeps), and the sockets are fakes whose
 * `io.sockets.sockets` map is the source of truth for "connected".
 *
 * Each test names, in a comment, the assertion that fails on the pre-change code (a per-socket queue with only an
 * in-flight `pendingJoins` guard, an offer sent unconditionally after recordMatchStart, requeue keyed on the original
 * socket id and a reset wait clock).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as rooms from '../rooms';
import { deferred, flush, makeFakeIo, makeFakeSocket, type FakeIo, type FakeSocket } from './mmTestKit';

type Deferred<T> = ReturnType<typeof deferred<T>>;
const ratingGates: Deferred<void>[] = [];
const startGates: Deferred<void>[] = [];
let patchFailures = 0;
const supabaseFetchMock = vi.fn(async (path: string, init?: unknown) => {
  if (path.includes('matchmaking_matches') && (init as { method?: string })?.method === 'PATCH' && patchFailures > 0) {
    patchFailures -= 1;
    throw new Error('supabase 503');
  }
  if (path.startsWith('/rest/v1/profiles')) {
    const gate = ratingGates.shift();
    if (gate) await gate.promise;
    return [{ glicko_rating: 1500 }];
  }
  return undefined;
});

vi.mock('../supabaseUtils', async () => {
  const actual = await vi.importActual<typeof import('../supabaseUtils')>('../supabaseUtils');
  return { ...actual, supabaseFetch: (path: string, init?: unknown) => supabaseFetchMock(path, init) };
});
vi.mock('../moderation/blockStore', async () => {
  const actual = await vi.importActual<typeof import('../moderation/blockStore')>('../moderation/blockStore');
  return { ...actual, listBlockCounterpartiesOrNull: vi.fn(async () => new Set<string>()) };
});
vi.mock('./persistence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./persistence')>();
  return {
    ...actual,
    recordMatchStart: vi.fn(async ({ roomCode }: { roomCode: string }) => {
      const gate = startGates.shift();
      if (gate) await gate.promise;
      return { id: `mm-${roomCode}`, roomCode };
    }),
  };
});

const {
  registerMatchmakingHandlers,
  getMatchmakingQueueServiceForTests,
  resetMatchmakingRuntimeForTests,
  sweepTickets,
  handleMatched,
  abortMatchmakingMatchAndRequeue,
} = await import('./index');
const { getTicketBook, endTicketsForStartedRoom } = await import('./ticketBook');
const { getTrackedMatchedPairRoomCodesForTests } = await import('./matchedPairRegistry');
const { QueueService } = await import('./queueService');
const persistence = await import('./persistence');

const T0 = 1_700_000_000_000;
const UA = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const UB = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const UC = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

let io: FakeIo;

function sock(id: string, userId: string | null): FakeSocket {
  const s = makeFakeSocket(io, id, userId);
  registerMatchmakingHandlers(io as never, s as never, vi.fn());
  return s;
}

type Ack = { ok: boolean; error?: string; recovered?: boolean };
async function join(s: FakeSocket, payload: unknown = {}): Promise<Ack> {
  const ack = vi.fn();
  await s.trigger('queue:join', payload, ack);
  return ack.mock.calls[0]?.[0] as Ack;
}
function joinHeld(s: FakeSocket, payload: unknown = {}) {
  const gate = deferred<void>();
  ratingGates.push(gate);
  const ack = vi.fn();
  const done = s.trigger('queue:join', payload, ack);
  return { gate, ack, done };
}
async function call(s: FakeSocket, event: string, payload?: unknown): Promise<Ack> {
  const ack = vi.fn();
  await s.trigger(event, payload, ack);
  return ack.mock.calls[0]?.[0] as Ack;
}
const queue = () => getMatchmakingQueueServiceForTests()!;
const queued = () => queue().list();
const book = () => getTicketBook();
const patches = () =>
  supabaseFetchMock.mock.calls.filter(([p, init]) => String(p).includes('matchmaking_matches') && (init as { method?: string })?.method === 'PATCH');
const emitted = (id: string, event: string) => io.__emittedTo(id, event);
const seat = (s: FakeSocket, code: string) => { (s.data as Record<string, unknown>).roomId = code; };

/** A and B joined, paired, reserving (recordMatchStart held). */
async function reserving() {
  const gate = deferred<void>();
  startGates.push(gate);
  const a = sock('sa1', UA);
  const b = sock('sb1', UB);
  await join(a);
  T0 && vi.setSystemTime(Date.now() + 1000);
  await join(b);
  await flush();
  const code = book().get(UA)!.roomCode!;
  return { a, b, code, release: async () => { gate.resolve(); await flush(); } };
}
/** ...and the offer sent. */
async function offered() {
  const r = await reserving();
  await r.release();
  return r;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(T0);
  ratingGates.length = 0;
  startGates.length = 0;
  patchFailures = 0;
  supabaseFetchMock.mockClear();
  vi.mocked(persistence.recordMatchStart).mockClear();
  rooms.resetRoomRuntimeForTests();
  resetMatchmakingRuntimeForTests();
  io = makeFakeIo();
});
afterEach(() => {
  resetMatchmakingRuntimeForTests();
  rooms.resetRoomRuntimeForTests();
  vi.useRealTimers();
});

describe('(1) queue:leave during the queue:join await', () => {
  it('does not queue, acks cancelled, and nobody is ever matched with the leaver', async () => {
    const a = sock('sa1', UA);
    const h = joinHeld(a);
    await flush();
    expect(book().get(UA)?.state).toBe('resolving');
    expect((await call(a, 'queue:leave')).ok).toBe(true);
    h.gate.resolve();
    await h.done;
    // OLD BUG: the continuation ignored the leave and queued anyway (queue size 1, ack ok:true).
    expect(h.ack.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
    expect(queue().size()).toBe(0);
    expect(book().size()).toBe(0);
    const b = sock('sb1', UB);
    await join(b);
    await flush();
    expect(queued().map((p) => p.userId)).toEqual([UB]);
    expect(emitted('sa1', 'queue:matched')).toEqual([]);
    expect(emitted('sb1', 'queue:matched')).toEqual([]);
  });
});

describe('(2) disconnect during the queue:join await', () => {
  it('leaves no dead queue entry and no ticket', async () => {
    const a = sock('sa1', UA);
    const h = joinHeld(a);
    await flush();
    await a.disconnect();
    h.gate.resolve();
    await h.done;
    // OLD BUG: the disconnect found nothing to remove, then the join queued a socket that no longer exists.
    expect(h.ack.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
    expect(queue().size()).toBe(0);
    expect(book().size()).toBe(0);
  });

  it('a disconnect whose handler never ran (socket just gone) is still caught by socket.connected', async () => {
    const a = sock('sa1', UA);
    const h = joinHeld(a);
    await flush();
    a.connected = false; // transport gone, 'disconnect' event not delivered yet
    h.gate.resolve();
    await h.done;
    expect(h.ack.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
    expect(queue().size()).toBe(0);
    expect(book().size()).toBe(0);
  });
});

describe('(3) queue:leave after pairing while recordMatchStart is pending (reserving)', () => {
  it('sends no queue:matched, deletes the room, abandons the row, requeues the other with the ORIGINAL wait', async () => {
    const { a, b, code, release } = await reserving();
    expect(book().get(UA)!.state).toBe('reserving');
    expect((await call(a, 'queue:leave')).ok).toBe(true);
    await release();
    // OLD BUG: the offer was sent to both regardless; A (who cancelled) got queue:matched and a stranded room.
    expect(emitted('sa1', 'queue:matched')).toEqual([]);
    expect(emitted('sb1', 'queue:matched')).toEqual([]);
    expect(rooms.peekRoom(code)).toBeUndefined();
    const p = patches();
    expect(p).toHaveLength(1);
    expect(String(p[0][0])).toContain(`id=eq.mm-${code}`);
    expect(JSON.parse((p[0][1] as { body: string }).body)).toMatchObject({ status: 'abandoned', winner_id: null });
    expect(queued().map((q) => [q.userId, q.socketId, q.joinedAtMs])).toEqual([[UB, 'sb1', T0 + 1000]]);
    expect(book().get(UA)).toBeUndefined();
    expect(emitted('sb1', 'queue:offer_cancelled')).toEqual([]); // never offered, so nothing to cancel
    void b;
  });
});

describe('(4) the same account queues again while reserving/offered', () => {
  it('verified, offered: recovered on the new socket, offer re-sent, still one ticket each', async () => {
    const { code } = await offered();
    const a2 = sock('sa2', UA);
    const ack = await join(a2);
    // OLD BUG: already_queued (or a second queue entry).
    expect(ack).toMatchObject({ ok: true, recovered: true });
    expect(emitted('sa2', 'queue:matched')).toEqual([expect.objectContaining({ roomCode: code })]);
    expect(book().size()).toBe(2);
    expect(book().get(UA)!.socketId).toBe('sa2');
    expect(queue().size()).toBe(0);
  });

  it('verified, reserving: recovered, and the offer later goes to the NEW socket only', async () => {
    const { release } = await reserving();
    const a2 = sock('sa2', UA);
    expect(await join(a2)).toMatchObject({ ok: true, recovered: true });
    expect(emitted('sa2', 'queue:matched')).toEqual([]);
    await release();
    expect(emitted('sa2', 'queue:matched')).toHaveLength(1);
    expect(emitted('sa1', 'queue:matched')).toEqual([]);
    expect(emitted('sb1', 'queue:matched')).toHaveLength(1);
    expect(book().size()).toBe(2);
  });

  it('guest while reserving/offered: already_queued, no second ticket, no takeover', async () => {
    const gate = deferred<void>();
    startGates.push(gate);
    const g1 = sock('sg1', null);
    const g2 = sock('sg2', null);
    await join(g1, { userId: 'guest-1', username: 'G1' });
    await join(g2, { userId: 'guest-2', username: 'G2' });
    await flush();
    expect(book().get('guest-1')!.state).toBe('reserving');
    const g1b = sock('sg1b', null);
    expect(await join(g1b, { userId: 'guest-1', username: 'G1' })).toMatchObject({ ok: false, error: 'already_queued' });
    gate.resolve();
    await flush();
    expect(await join(sock('sg1c', null), { userId: 'guest-1', username: 'G1' })).toMatchObject({ ok: false, error: 'already_queued' });
    expect(book().size()).toBe(2);
    expect(book().get('guest-1')!.socketId).toBe('sg1');
    expect(emitted('sg1b', 'queue:matched')).toEqual([]);
  });
});

describe('(5) handleMatched with one socket missing from io.sockets.sockets', () => {
  it('offers nobody, leaves no room, requeues the survivor with the original wait', async () => {
    io.__connect('sock-a'); // sock-b never connected / already gone
    const a = { socketId: 'sock-a', userId: UA, username: 'A', rating: 1500, joinedAtMs: T0 - 5000, isSim: false };
    const b = { socketId: 'sock-b', userId: UB, username: 'B', rating: 1500, joinedAtMs: T0 - 7000, isSim: false };
    const { ensureMatchmakingServiceForTests } = await import('./index');
    ensureMatchmakingServiceForTests(io as never);
    await handleMatched(io as never, a, b);
    // OLD BUG: a room was created and queue:matched was emitted to a dead socket and a live one.
    expect(io.__emitted).toEqual([]);
    expect(rooms.getRoomRuntimeStats().roomCount).toBe(0);
    expect(persistence.recordMatchStart).not.toHaveBeenCalled();
    expect(queued().map((p) => [p.userId, p.socketId, p.joinedAtMs])).toEqual([[UA, 'sock-a', T0 - 5000]]);
    expect(book().get(UB)).toBeUndefined();
  });
});

describe('(6) abort requeues the CURRENT socket and cancels only those who had an offer', () => {
  it('player reconnected on a new socket inside the window', async () => {
    const { a, code } = await offered();
    await a.disconnect(); // offered: ticket survives, socketGone
    expect(book().get(UA)!.socketGone).toBe(true);
    vi.setSystemTime(T0 + 4000);
    const a2 = sock('sa2', UA);
    expect(await join(a2)).toMatchObject({ recovered: true });
    expect(await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed')).toBe('requeued');
    // OLD BUG: requeued on the stale sa1 (a dead socket) with a reset clock.
    expect(queued().map((p) => [p.userId, p.socketId, p.joinedAtMs]).sort()).toEqual([
      [UA, 'sa2', T0],
      [UB, 'sb1', T0 + 1000],
    ]);
    expect(emitted('sa2', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'sync_failed', requeued: true }]);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([]);
  });

  it('a player never offered gets no offer_cancelled (still requeued)', async () => {
    const { a, code } = await reserving(); // reserving: nobody offered yet
    await a.trigger('queue:leave', undefined, vi.fn());
    await abortMatchmakingMatchAndRequeue(code, 'server_error');
    expect(emitted('sb1', 'queue:offer_cancelled')).toEqual([]);
    expect(queued().map((p) => p.userId)).toEqual([UB]);
  });
});

describe('(7) abort marks the matchmaking_matches row abandoned', () => {
  it('PATCH body: abandoned, no winner, no rating fields set', async () => {
    const { code } = await offered();
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    const p = patches();
    expect(p).toHaveLength(1);
    expect(String(p[0][0])).toBe(`/rest/v1/matchmaking_matches?id=eq.mm-${code}&status=eq.in_progress`);
    const body = JSON.parse((p[0][1] as { body: string }).body);
    // OLD BUG: no PATCH at all, the in_progress row waited for the M5 sweep.
    expect(body).toMatchObject({ status: 'abandoned', winner_id: null, player_a_rating_change: null, player_b_rating_change: null });
    expect(supabaseFetchMock.mock.calls.some(([path]) => String(path).includes('profiles') && (path as string).includes('PATCH'))).toBe(false);
  });
});

describe('(8) opponent never seats: bounded by the 30s deadline', () => {
  it('nobody seated: sweep at the deadline requeues both with offer_cancelled seat_timeout; no rating write', async () => {
    const { code } = await offered();
    vi.setSystemTime(T0 + 1000 + 30_000 - 1);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeDefined(); // not yet
    vi.setSystemTime(T0 + 1000 + 30_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(queued().map((p) => [p.userId, p.joinedAtMs]).sort()).toEqual([[UA, T0], [UB, T0 + 1000]]);
    // Both requeued players keep a live 'queued' ticket (the sweep's stale snapshot must not end the second one).
    expect(book().list().map((t) => [t.userId, t.state]).sort()).toEqual([[UA, 'queued'], [UB, 'queued']]);
    for (const id of ['sa1', 'sb1']) {
      expect(emitted(id, 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'seat_timeout', requeued: true }]);
    }
    expect(patches()).toHaveLength(1);
    const body = JSON.parse((patches()[0][1] as { body: string }).body);
    expect(body.status).toBe('abandoned');
    expect(body.player_a_rating_change).toBeNull();
  });

  it('seated player is told requeued:false and is NOT queued; the unseated one is requeued', async () => {
    const { a, code } = await offered();
    seat(a, code);
    vi.setSystemTime(T0 + 1000 + 30_000);
    await sweepTickets(io as never);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'seat_timeout', requeued: false }]);
    expect(emitted('sb1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'seat_timeout', requeued: true }]);
    expect(queued().map((p) => p.userId)).toEqual([UB]);
    expect(book().get(UA)).toBeUndefined();
    expect((a.data as { roomId?: string }).roomId).toBeUndefined();
    expect(a.leave).toHaveBeenCalledWith(code);
  });

  it('a started room is never aborted by the sweep: the tickets just end', async () => {
    const { code } = await offered();
    rooms.peekRoom(code)!.state = { gameOver: false } as never;
    vi.setSystemTime(T0 + 1000 + 31_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeDefined();
    expect(book().size()).toBe(0);
    expect(queue().size()).toBe(0);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([]);
  });
});

describe('(9) same-account re-search on a new socket while the old one is half-open', () => {
  it('replaces immediately, tells the live old socket queue:ended, keeps the wait', async () => {
    const a1 = sock('sa1', UA);
    await join(a1);
    vi.setSystemTime(T0 + 20_000);
    const a2 = sock('sa2', UA);
    const ack = await join(a2); // sa1 never disconnected
    // OLD BUG: already_queued until the half-open socket timed out.
    expect(ack.ok).toBe(true);
    expect(queued().map((p) => [p.socketId, p.joinedAtMs])).toEqual([['sa2', T0]]);
    expect(emitted('sa1', 'queue:ended')).toEqual([{ reason: 'replaced' }]);
    expect(book().size()).toBe(1);
  });

  it('old socket already gone from the server: replaced silently', async () => {
    const a1 = sock('sa1', UA);
    await join(a1);
    io.__drop('sa1');
    const a2 = sock('sa2', UA);
    expect((await join(a2)).ok).toBe(true);
    expect(emitted('sa1', 'queue:ended')).toEqual([]);
    expect(queued().map((p) => p.socketId)).toEqual(['sa2']);
  });

  it('a stale join continuation never queues after its ticket was replaced (either release order)', async () => {
    for (const staleFirst of [true, false]) {
      resetMatchmakingRuntimeForTests();
      io = makeFakeIo();
      const a1 = sock('sa1', UA);
      const a2 = sock('sa2', UA);
      const h1 = joinHeld(a1);
      const h2 = joinHeld(a2);
      await flush();
      expect(book().get(UA)!.socketId).toBe('sa2');
      if (staleFirst) { h1.gate.resolve(); await h1.done; h2.gate.resolve(); await h2.done; }
      else { h2.gate.resolve(); await h2.done; h1.gate.resolve(); await h1.done; }
      expect(h1.ack.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
      expect(h2.ack.mock.calls[0][0]).toMatchObject({ ok: true });
      expect(queued().map((p) => p.socketId)).toEqual(['sa2']);
      expect(book().size()).toBe(1);
    }
  });

  it('pendingJoins successor: a guest is never replaced (already_queued) while resolving', async () => {
    const g1 = sock('sg1', null);
    const h = joinHeld(g1, { userId: 'guest-1', username: 'G' });
    await flush();
    expect(await join(sock('sg2', null), { userId: 'guest-1', username: 'G' })).toMatchObject({ ok: false, error: 'already_queued' });
    h.gate.resolve();
    await h.done;
    expect(h.ack.mock.calls[0][0]).toMatchObject({ ok: true });
    expect(queued()).toHaveLength(1);
  });
});

describe('(10) queue tick while the process is closing', () => {
  it('nobody is dequeued', () => {
    const onMatched = vi.fn();
    let closing = true;
    const svc = new QueueService({ onMatched, onTimeout: vi.fn(), isClosing: () => closing, tickIntervalMs: 99999 });
    svc.join({ socketId: 's1', userId: 'u1', username: 'a', rating: 1500, isSim: false });
    svc.join({ socketId: 's2', userId: 'u2', username: 'b', rating: 1500, isSim: false });
    svc.tick();
    // OLD BUG: the pair was removed from the queue and handed to a handler that dropped it (both players lost).
    expect(onMatched).not.toHaveBeenCalled();
    expect(svc.size()).toBe(2);
    closing = false;
    svc.tick();
    expect(onMatched).toHaveBeenCalledTimes(1);
  });
});

describe('(11) identity claims cannot take over a ticket', () => {
  it('a guest claiming a verified account id is refused and the ticket is untouched', async () => {
    const v = sock('sv1', 'user-verified');
    await join(v);
    const g = sock('sg1', null);
    expect(await join(g, { userId: 'user-verified', username: 'x' })).toMatchObject({ ok: false, error: 'already_queued' });
    expect(queued().map((p) => p.socketId)).toEqual(['sv1']);
    expect(emitted('sv1', 'queue:ended')).toEqual([]);
  });
  it('a guest claiming another guest id, and a verified account claiming a guest id, are refused', async () => {
    await join(sock('sg1', null), { userId: 'guest-1', username: 'G' });
    expect(await join(sock('sg2', null), { userId: 'guest-1', username: 'G' })).toMatchObject({ ok: false, error: 'already_queued' });
    expect(await join(sock('sv9', 'guest-1'))).toMatchObject({ ok: false, error: 'already_queued' });
    expect(queued().map((p) => p.socketId)).toEqual(['sg1']);
  });
});

describe('orderings', () => {
  it('cancel vs offer: leave AFTER the offer is ignored (offered) and the match stands', async () => {
    const { a, code } = await offered();
    expect(await call(a, 'queue:leave')).toEqual({ ok: false, error: 'offered' });
    expect(rooms.peekRoom(code)).toBeDefined();
    expect(book().get(UA)!.state).toBe('offered');
    expect(queue().size()).toBe(0);
    expect(patches()).toHaveLength(0);
  });

  it('disconnect vs offer: disconnect while reserving => nobody is offered, the other is requeued', async () => {
    const { a, code, release } = await reserving();
    await a.disconnect();
    await release();
    expect(emitted('sa1', 'queue:matched')).toEqual([]);
    expect(emitted('sb1', 'queue:matched')).toEqual([]);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(queued().map((p) => [p.userId, p.joinedAtMs])).toEqual([[UB, T0 + 1000]]);
  });

  it('disconnect vs offer: disconnect AFTER the offer keeps the match for 10s, then the sweep aborts it', async () => {
    const { a, b, code } = await offered();
    vi.setSystemTime(T0 + 5000);
    await a.disconnect();
    const t = book().get(UA)!;
    expect(t.socketGone).toBe(true);
    expect(t.deadlineMs).toBe(T0 + 5000 + 10_000); // shortened from +30s
    vi.setSystemTime(T0 + 5000 + 10_000 - 1);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeDefined();
    vi.setSystemTime(T0 + 5000 + 10_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(queued().map((p) => p.userId)).toEqual([UB]); // the one who left is not requeued
    expect(emitted('sb1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'seat_timeout', requeued: true }]);
    void b;
  });

  it('a reconnect (recovered) after an offered-state disconnect restores at least the 10s grace', async () => {
    const { a } = await offered();
    vi.setSystemTime(T0 + 5000);
    await a.disconnect();
    vi.setSystemTime(T0 + 9000);
    const a2 = sock('sa2', UA);
    expect(await join(a2)).toMatchObject({ recovered: true });
    const t = book().get(UA)!;
    expect(t.socketGone).toBe(false);
    expect(t.deadlineMs!).toBeGreaterThanOrEqual(T0 + 9000 + 10_000);
    vi.setSystemTime(T0 + 15_000); // past the OLD shortened deadline (T0+15000)
    await sweepTickets(io as never);
    expect(book().get(UA)!.state).toBe('offered');
  });

  it('decline first: room aborted, decliner ended and not requeued, opponent requeued; later start refused', async () => {
    const { a, b, code } = await offered();
    expect(await call(b, 'queue:decline', { roomCode: code })).toMatchObject({ ok: true });
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(book().get(UB)).toBeUndefined();
    expect(queued().map((p) => [p.userId, p.joinedAtMs])).toEqual([[UA, T0]]);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'opponent_declined', requeued: true }]);
    // The seat/start that arrives afterwards finds no room and no ticket to end.
    expect(() => rooms.joinRoom(code, 'late')).not.toThrow(/never/);
    expect(rooms.peekRoom(code)?.state).toBeUndefined();
    endTicketsForStartedRoom(code); // harmless
    expect(book().get(UA)!.state).toBe('queued');
    void a;
  });

  it('decline when the decliner is already seated: told requeued:false is for the OTHER seated player, decliner just ends', async () => {
    const { a, b, code } = await offered();
    seat(a, code);
    expect(await call(b, 'queue:decline', { roomCode: code })).toMatchObject({ ok: true });
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'opponent_declined', requeued: false }]);
    expect(queued()).toEqual([]);
    expect((a.data as { roomId?: string }).roomId).toBeUndefined();
  });

  it('start first: decline answers already_started and the room is untouched', async () => {
    const { b, code } = await offered();
    rooms.peekRoom(code)!.state = { gameOver: false } as never;
    expect(await call(b, 'queue:decline', { roomCode: code })).toEqual({ ok: false, error: 'already_started' });
    expect(rooms.peekRoom(code)).toBeDefined();
    expect(book().get(UB)!.state).toBe('offered');
    expect(queue().size()).toBe(0);
    expect(patches()).toHaveLength(0);
  });

  it('deadline vs second seat: seating at deadline-1ms starts and the tickets end started; sweep at the deadline does nothing', async () => {
    const { code } = await offered();
    const deadline = T0 + 1000 + 30_000;
    vi.setSystemTime(deadline - 1);
    await sweepTickets(io as never);
    rooms.peekRoom(code)!.state = { gameOver: false } as never; // second player seats, room deals
    endTicketsForStartedRoom(code);
    expect(book().size()).toBe(0);
    vi.setSystemTime(deadline);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeDefined();
    expect(queue().size()).toBe(0);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([]);
  });

  it('deadline vs second seat: at the deadline with no deal the abort wins', async () => {
    const { code } = await offered();
    vi.setSystemTime(T0 + 1000 + 30_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(queue().size()).toBe(2);
  });

  it('decline from a non-participant or with the wrong roomCode: not_participant, nothing changes', async () => {
    const { code } = await offered();
    const c = sock('sc1', UC);
    await join(c);
    expect(await call(c, 'queue:decline', { roomCode: code })).toEqual({ ok: false, error: 'not_participant' });
    expect(await call(sock('sx', 'someone'), 'queue:decline', { roomCode: code })).toEqual({ ok: false, error: 'not_participant' });
    const a = io.__sockets.get('sa1') as FakeSocket;
    expect(await call(a, 'queue:decline', { roomCode: 'MMWRONG' })).toEqual({ ok: false, error: 'not_participant' });
    expect(await call(a, 'queue:decline', {})).toEqual({ ok: false, error: 'not_participant' });
    expect(rooms.peekRoom(code)).toBeDefined();
    expect(book().get(UA)!.state).toBe('offered');
    expect(book().get(UB)!.state).toBe('offered');
    expect(book().get(UC)!.state).toBe('queued');
    expect(patches()).toHaveLength(0);
  });
});

describe('all ticket states end in bounded time', () => {
  it('a resolving ticket older than 30s is ended by the sweep and its late continuation creates nothing', async () => {
    const a = sock('sa1', UA);
    const h = joinHeld(a);
    await flush();
    vi.setSystemTime(T0 + 30_000);
    await sweepTickets(io as never);
    expect(book().size()).toBe(0);
    h.gate.resolve();
    await h.done;
    expect(h.ack.mock.calls[0][0]).toMatchObject({ ok: false, error: 'cancelled' });
    expect(queue().size()).toBe(0);
  });

  it('a reserving ticket stuck >45s is aborted (server_error) and the room is released', async () => {
    const { code } = await reserving();
    vi.setSystemTime(T0 + 1000 + 45_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(book().size()).toBe(2); // requeued survivors, not stuck reserving
    expect(book().list().every((t) => t.state === 'queued')).toBe(true);
    expect(queue().size()).toBe(2);
  });
});

describe('production-found: failure before the pair is recorded', () => {
  it('createReservedRoom throwing requeues both humans (no stranded tickets)', async () => {
    io.__connect('sock-a', 'sock-b');
    const { ensureMatchmakingServiceForTests } = await import('./index');
    ensureMatchmakingServiceForTests(io as never);
    vi.spyOn(rooms, 'createReservedRoom').mockImplementation(() => { throw new Error('boom'); });
    const mk = (id: string, u: string) => ({ socketId: id, userId: u, username: u, rating: 1500, joinedAtMs: T0 - 3000, isSim: false });
    await handleMatched(io as never, mk('sock-a', UA), mk('sock-b', UB));
    expect(queued().map((p) => p.userId).sort()).toEqual([UA, UB]);
    vi.restoreAllMocks();
  });
});

describe('(A) an abort that wins while recordMatchStart is in flight', () => {
  const idPatch = (code: string) => patches().filter(([p]) => String(p).includes(`id=eq.mm-${code}&`));

  it('reserving-ticket expiry: on resume the room stays gone, no offer, and the row it created is abandoned', async () => {
    const { code, release } = await reserving();
    vi.setSystemTime(T0 + 1000 + 45_000);
    await sweepTickets(io as never);
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(idPatch(code)).toHaveLength(0); // the row id is not known to the abort yet
    await release();
    // OLD BUG: the resumed handleMatched recreated state on a deleted room / offered it, and the row stayed in_progress.
    expect(rooms.peekRoom(code)).toBeUndefined();
    expect(io.__emitted.filter((e) => e.event === 'queue:matched')).toEqual([]);
    expect(idPatch(code)).toHaveLength(1);
    expect(JSON.parse((idPatch(code)[0][1] as { body: string }).body)).toMatchObject({ status: 'abandoned', winner_id: null });
    expect(queue().size()).toBe(2);
  });

  it('an explicit abort of the pair while reserving behaves the same', async () => {
    const { code, release } = await reserving();
    expect(await abortMatchmakingMatchAndRequeue(code, 'server_error')).toBe('requeued');
    await release();
    expect(io.__emitted.filter((e) => e.event === 'queue:matched')).toEqual([]);
    expect(idPatch(code)).toHaveLength(1);
  });
});

describe('(B) abandon write durability', () => {
  it('a failed PATCH is retried by the sweep every 10s and succeeds', async () => {
    const { code } = await offered();
    patchFailures = 1;
    await expect(abortMatchmakingMatchAndRequeue(code, 'match_sync_failed')).resolves.toBe('requeued');
    expect(patches()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 9_999);
    await sweepTickets(io as never);
    expect(patches()).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1);
    await sweepTickets(io as never);
    expect(patches()).toHaveLength(2);
    vi.setSystemTime(Date.now() + 60_000);
    await sweepTickets(io as never);
    expect(patches()).toHaveLength(2); // succeeded: no more attempts
  });

  it('gives up after 6 attempts, spaced 10s apart, without an unhandled rejection', async () => {
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const { code } = await offered();
    patchFailures = 1000;
    await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed');
    for (let i = 0; i < 12; i += 1) {
      vi.setSystemTime(Date.now() + 10_000);
      await sweepTickets(io as never);
    }
    await flush();
    process.off('unhandledRejection', unhandled);
    expect(patches()).toHaveLength(6);
    expect(unhandled).not.toHaveBeenCalled();
  });
});

describe('(D) the matched-pair registry is cleared when the room already dealt', () => {
  it('sweep "already dealt" branch', async () => {
    const { code } = await offered();
    expect(getTrackedMatchedPairRoomCodesForTests()).toEqual([code]);
    rooms.peekRoom(code)!.state = { gameOver: false } as never;
    vi.setSystemTime(T0 + 1000 + 31_000);
    await sweepTickets(io as never);
    expect(getTrackedMatchedPairRoomCodesForTests()).toEqual([]);
  });

  it('abortOffer already_started return', async () => {
    const { code } = await offered();
    rooms.peekRoom(code)!.state = { gameOver: false } as never;
    expect(await abortMatchmakingMatchAndRequeue(code, 'match_sync_failed')).toBe('already_started');
    expect(getTrackedMatchedPairRoomCodesForTests()).toEqual([]);
  });
});

describe('(E) a SEATED decliner', () => {
  it('leaves the room channel, roomId cleared; the unseated opponent is requeued with opponent_declined', async () => {
    const { a, b, code } = await offered();
    seat(b, code);
    expect(await call(b, 'queue:decline', { roomCode: code })).toMatchObject({ ok: true });
    expect(b.leave).toHaveBeenCalledWith(code);
    expect((b.data as { roomId?: string }).roomId).toBeUndefined();
    expect(book().get(UB)).toBeUndefined();
    expect(queued().map((p) => [p.userId, p.joinedAtMs])).toEqual([[UA, T0]]);
    expect(emitted('sa1', 'queue:offer_cancelled')).toEqual([{ roomCode: code, reason: 'opponent_declined', requeued: true }]);
    void a;
  });
});
