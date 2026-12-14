import { describe, expect, it, vi } from 'vitest';
import { createAuthResolver, readAuthResolverEnvOverrides, type AuthResolverOptions, type ResponseLike } from './authResolution';

type Deferred = { resolve: (r: ResponseLike) => void; reject: (e: unknown) => void; token: string };

function ok(id = 'user-1', extra: Record<string, unknown> = {}): ResponseLike {
  return { status: 200, ok: true, json: async () => ({ id, ...extra }) };
}
function status(s: number, retryAfter?: string): ResponseLike {
  return { status: s, ok: false, headers: { get: (n) => (n.toLowerCase() === 'retry-after' ? retryAfter ?? null : null) }, json: async () => ({}) };
}

/** Deterministic harness: virtual clock, virtual timers, scripted fetch. */
function harness(over: Partial<AuthResolverOptions> = {}, cfg = { supabaseUrl: 'https://x.supabase.co', supabaseServiceKey: 'k' }) {
  let t = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; live: boolean }> = [];
  const logs: string[] = [];
  const calls: string[] = [];
  const pending: Deferred[] = [];
  let inFlight = 0;
  let maxInFlight = 0;
  let script: Array<ResponseLike | Error | 'defer'> = [];
  let fallback: ResponseLike | Error | 'defer' = ok();

  const fetchFn: AuthResolverOptions['fetch'] = (_url, init) => {
    const token = init.headers.Authorization.replace('Bearer ', '');
    calls.push(token);
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    const next = script.length ? script.shift()! : fallback;
    return new Promise<ResponseLike>((resolve, reject) => {
      const done = <T,>(f: (v: T) => void) => (v: T) => { inFlight -= 1; f(v); };
      init.signal.addEventListener('abort', () => done(reject)(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
      if (next === 'defer') pending.push({ resolve: done(resolve), reject: done(reject), token });
      else if (next instanceof Error) done(reject)(next);
      else done(resolve)(next);
    });
  };
  const resolver = createAuthResolver({
    fetch: fetchFn,
    now: () => t,
    random: () => 0.5,
    schedule: (fn, ms) => {
      const e = { at: t + ms, fn, live: true };
      timers.push(e);
      return () => { e.live = false; };
    },
    getConfig: () => cfg,
    logError: (m) => { logs.push(m); },
    ...over,
  });
  const flush = async () => { for (let i = 0; i < 30; i += 1) await Promise.resolve(); };
  /** Advance virtual time, firing due timers in order. */
  const advance = async (ms: number) => {
    const target = t + ms;
    await flush();
    for (;;) {
      const due = timers.filter((x) => x.live && x.at <= target).sort((a, b) => a.at - b.at)[0];
      if (!due) break;
      due.live = false;
      t = Math.max(t, due.at);
      due.fn();
      await flush();
    }
    t = target;
    await flush();
  };
  return {
    resolver, calls, pending, logs, advance, flush,
    maxInFlight: () => maxInFlight,
    setScript: (s: typeof script, fb?: typeof fallback) => { script = s; if (fb) fallback = fb; },
    setFallback: (fb: typeof fallback) => { fallback = fb; },
  };
}

const settle = async <T,>(h: ReturnType<typeof harness>, p: Promise<T>, ms = 20_000): Promise<T> => {
  let out: { v: T } | undefined;
  void p.then((v) => { out = { v }; });
  await h.advance(ms);
  if (!out) throw new Error('did not settle');
  return out.v;
};

describe('classification', () => {
  it('no token => anonymous without fetch', async () => {
    const h = harness();
    expect(await h.resolver.resolve(null)).toEqual({ kind: 'anonymous' });
    expect(await h.resolver.resolve('')).toEqual({ kind: 'anonymous' });
    expect(h.calls).toHaveLength(0);
  });
  it('200 with id => authenticated, carries isAnonymous', async () => {
    const h = harness();
    h.setFallback(ok('u9', { is_anonymous: true }));
    expect(await h.resolver.resolve('t')).toEqual({ kind: 'authenticated', userId: 'u9', isAnonymous: true });
  });
  it.each([401, 403])('%i => auth_rejected, not retried', async (s) => {
    const h = harness();
    h.setFallback(status(s));
    expect(await h.resolver.resolve('t')).toEqual({ kind: 'auth_rejected' });
    expect(h.calls).toHaveLength(1);
  });
  it.each([500, 502, 503])('%i persistent => unavailable after 1+2 attempts', async (s) => {
    const h = harness();
    h.setFallback(status(s));
    const r = await settle(h, h.resolver.resolve('t'));
    expect(r.kind).toBe('auth_unavailable');
    expect(h.calls).toHaveLength(3);
    if (r.kind === 'auth_unavailable') {
      expect(r.reason).toBe('upstream_error');
      expect(r.retryAfterMs).toBeGreaterThanOrEqual(250);
      expect(r.retryAfterMs).toBeLessThanOrEqual(5000);
    }
  });
  it('success after one transient failure => authenticated via retry', async () => {
    const h = harness();
    h.setScript([status(503)], ok('u2'));
    expect(await settle(h, h.resolver.resolve('t'))).toEqual({ kind: 'authenticated', userId: 'u2', isAnonymous: false });
    expect(h.calls).toHaveLength(2);
  });
  it('ECONNRESET => unavailable(network) after retries', async () => {
    const h = harness();
    h.setFallback(Object.assign(new Error('fetch failed'), { cause: { code: 'ECONNRESET' } }));
    const r = await settle(h, h.resolver.resolve('t'));
    expect(r).toMatchObject({ kind: 'auth_unavailable', reason: 'network' });
    expect(h.calls).toHaveLength(3);
  });
  it('hung upstream => unavailable(timeout); attempt aborted at 4000ms', async () => {
    const h = harness();
    h.setFallback('defer');
    const r = await settle(h, h.resolver.resolve('t'), 30_000);
    expect(r).toMatchObject({ kind: 'auth_unavailable', reason: 'timeout' });
    expect(h.calls.length).toBeGreaterThanOrEqual(1);
  });
  it('200 without id => unavailable(upstream_error), never cached, not an identity', async () => {
    const h = harness();
    h.setFallback({ status: 200, ok: true, json: async () => ({}) });
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'auth_unavailable', reason: 'upstream_error' });
    expect(h.resolver.cacheSize()).toBe(0);
    h.setFallback(ok('u3'));
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'authenticated', userId: 'u3' });
  });
  it('missing config => unavailable(config), loud log, no fetch', async () => {
    const h = harness({}, { supabaseUrl: '', supabaseServiceKey: '' });
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'auth_unavailable', reason: 'config' });
    expect(h.logs.length).toBe(1);
    expect(h.calls).toHaveLength(0);
  });
});

describe('hardening', () => {
  it.each([400, 404, 422, 418])('%i => unavailable(upstream_error), not cached, not retried', async (st) => {
    const h = harness();
    h.setFallback(status(st));
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'auth_unavailable', reason: 'upstream_error' });
    expect(h.calls).toHaveLength(1);
    expect(h.resolver.cacheSize()).toBe(0);
  });
  it('1000 junk (rejected) tokens do not evict a cached authenticated token', async () => {
    const h = harness();
    await h.resolver.resolve('good');
    h.setFallback(status(401));
    for (let i = 0; i < 1_000; i += 1) await h.resolver.resolve(`junk-${Math.random()}-${i}`);
    h.setFallback(status(500));
    const before = h.calls.length;
    expect(await h.resolver.resolve('good')).toMatchObject({ kind: 'authenticated' });
    expect(h.calls.length).toBe(before);
    expect(h.resolver.cacheSize()).toBeLessThanOrEqual(201);
  });
  it('429s while the gate is active do not extend it', async () => {
    const h = harness({ deadlineMs: 1_000 });
    h.setFallback('defer');
    const a = h.resolver.resolve('a'); const b = h.resolver.resolve('b');
    await h.flush();
    h.pending[0]!.resolve(status(429, '2'));
    await h.flush(); // gate open until +2000
    await h.advance(1_500);
    h.pending[1]!.resolve(status(429, '5')); // in-flight 429 must not push the gate to +6500
    await h.flush();
    await Promise.all([a, b]);
    await h.advance(600); // t = +2100: gate expired
    h.setFallback(ok('free'));
    expect(await h.resolver.resolve('c')).toMatchObject({ kind: 'authenticated' });
  });
  it('reset drops queued waiters, clamps stale releases, leaves no timers (default timers)', async () => {
    vi.useFakeTimers();
    try {
      const resolvers: Array<(r: ResponseLike) => void> = [];
      const r = createAuthResolver({
        maxConcurrent: 1, maxQueue: 5,
        getConfig: () => ({ supabaseUrl: 'https://x.supabase.co', supabaseServiceKey: 'k' }),
        fetch: () => new Promise<ResponseLike>((res) => { resolvers.push(res); }),
      });
      const first = r.resolve('a');
      const queued = r.resolve('b');
      await vi.advanceTimersByTimeAsync(0);
      r.reset();
      expect(await queued).toMatchObject({ reason: 'overloaded' });
      resolvers[0]!(ok()); // stale completion after reset
      await first;
      expect(vi.getTimerCount()).toBe(0);
      const c = r.resolve('c');
      await vi.advanceTimersByTimeAsync(0);
      resolvers[1]!(ok('c'));
      expect((await c).kind).toBe('authenticated');
      expect(vi.getTimerCount()).toBe(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('Retry-After and cool-down', () => {
  it('delta-seconds within deadline is honoured then retried', async () => {
    const h = harness();
    h.setScript([status(429, '2')], ok('u4'));
    const p = h.resolver.resolve('t');
    await h.advance(1_900);
    expect(h.calls).toHaveLength(1); // still sleeping
    await h.advance(200);
    expect(await p).toMatchObject({ kind: 'authenticated', userId: 'u4' });
  });
  it('HTTP-date Retry-After is parsed', async () => {
    const h = harness();
    const date = new Date(1_000_000 + 1_500).toUTCString(); // second resolution; <= 1.5s away
    h.setScript([status(429, date)], ok('u5'));
    expect(await settle(h, h.resolver.resolve('t'))).toMatchObject({ kind: 'authenticated' });
    expect(h.calls).toHaveLength(2);
  });
  it('huge Retry-After clamps to 5000 and, exceeding the deadline, returns unavailable without sleeping', async () => {
    const h = harness({ deadlineMs: 4_000 });
    h.setFallback(status(429, '120'));
    const r = await h.resolver.resolve('t'); // resolved with no timer advance
    expect(r).toMatchObject({ kind: 'auth_unavailable', reason: 'rate_limited' });
    if (r.kind === 'auth_unavailable') expect(r.retryAfterMs).toBeLessThanOrEqual(5000);
    expect(h.calls).toHaveLength(1);
  });
  it('429 trips a global gate: other tokens get rate_limited with no upstream call, then it expires', async () => {
    const h = harness({ deadlineMs: 1_000 });
    h.setFallback(status(429, '3'));
    await h.resolver.resolve('a');
    expect(h.calls).toHaveLength(1);
    const r = await h.resolver.resolve('b');
    expect(r).toMatchObject({ kind: 'auth_unavailable', reason: 'rate_limited' });
    expect(h.calls).toHaveLength(1);
    await h.advance(3_100);
    h.setFallback(ok('u6'));
    expect(await h.resolver.resolve('b')).toMatchObject({ kind: 'authenticated', userId: 'u6' });
  });
});

describe('caching', () => {
  it('authenticated cached 15s, then revalidated', async () => {
    const h = harness();
    await h.resolver.resolve('t'); await h.resolver.resolve('t');
    expect(h.calls).toHaveLength(1);
    await h.advance(15_001);
    await h.resolver.resolve('t');
    expect(h.calls).toHaveLength(2);
  });
  it('401 cached 10s, does not poison another token', async () => {
    const h = harness();
    h.setScript([status(401)], ok('good'));
    expect(await h.resolver.resolve('bad')).toEqual({ kind: 'auth_rejected' });
    expect(await h.resolver.resolve('bad')).toEqual({ kind: 'auth_rejected' });
    expect(h.calls).toHaveLength(1);
    expect(await h.resolver.resolve('other')).toMatchObject({ kind: 'authenticated', userId: 'good' });
    await h.advance(10_001);
    h.setFallback(ok('later'));
    expect(await h.resolver.resolve('bad')).toMatchObject({ kind: 'authenticated', userId: 'later' });
  });
  it('unavailable is never cached: the next call after recovery succeeds immediately', async () => {
    const h = harness({ deadlineMs: 1_000, maxRetries: 0 });
    h.setScript([status(503)], ok('rec'));
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'auth_unavailable' });
    expect(h.resolver.cacheSize()).toBe(0);
    expect(await h.resolver.resolve('t')).toMatchObject({ kind: 'authenticated', userId: 'rec' });
  });
  it('bounded, evicts LRU, keys are hashes (no raw tokens)', async () => {
    const h = harness({ maxCacheEntries: 3 });
    for (const t of ['secret-a', 'secret-b', 'secret-c']) await h.resolver.resolve(t);
    await h.resolver.resolve('secret-a'); // touch a => b is LRU
    await h.resolver.resolve('secret-d');
    expect(h.resolver.cacheSize()).toBe(3);
    const before = h.calls.length;
    await h.resolver.resolve('secret-a'); await h.resolver.resolve('secret-c'); await h.resolver.resolve('secret-d');
    expect(h.calls.length).toBe(before); // a, c, d retained
    await h.resolver.resolve('secret-b');
    expect(h.calls.length).toBe(before + 1); // b was evicted
    for (const k of h.resolver.cacheKeys()) {
      expect(k).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(k).not.toContain('secret');
    }
  });
  it('evicts expired entries before live ones', async () => {
    const h = harness({ maxCacheEntries: 2 });
    await h.resolver.resolve('old');
    await h.advance(15_001);
    await h.resolver.resolve('live1');
    await h.resolver.resolve('live2'); // 'old' (expired, and LRU) goes; both live stay
    const before = h.calls.length;
    await h.resolver.resolve('live1'); await h.resolver.resolve('live2');
    expect(h.calls.length).toBe(before);
  });
});

describe('single-flight and admission control', () => {
  it('N concurrent same-token calls => one fetch; different tokens are isolated', async () => {
    const h = harness();
    h.setFallback('defer');
    const same = Array.from({ length: 10 }, () => h.resolver.resolve('same'));
    const other = h.resolver.resolve('other');
    await h.flush();
    expect(h.calls.filter((c) => c === 'same')).toHaveLength(1);
    expect(h.calls.filter((c) => c === 'other')).toHaveLength(1);
    h.pending.find((p) => p.token === 'same')!.resolve(ok('s'));
    h.pending.find((p) => p.token === 'other')!.resolve(status(401));
    expect((await Promise.all(same)).every((r) => r.kind === 'authenticated')).toBe(true);
    expect(await other).toEqual({ kind: 'auth_rejected' });
  });
  it('concurrency never exceeds the bound; FIFO; all complete', async () => {
    const h = harness({ maxConcurrent: 3, maxQueue: 50, queueWaitMs: 60_000 });
    h.setFallback('defer');
    const ps = Array.from({ length: 12 }, (_, i) => h.resolver.resolve(`tok-${i}`));
    await h.flush();
    expect(h.maxInFlight()).toBe(3);
    for (let round = 0; round < 4; round += 1) {
      const batch = h.pending.splice(0, h.pending.length);
      expect(batch.length).toBeLessThanOrEqual(3);
      batch.forEach((b) => b.resolve(ok(b.token)));
      await h.flush();
    }
    expect(h.maxInFlight()).toBe(3);
    expect((await Promise.all(ps)).every((r) => r.kind === 'authenticated')).toBe(true);
    expect(h.calls).toEqual(Array.from({ length: 12 }, (_, i) => `tok-${i}`));
  });
  it('queue overflow => overloaded immediately', async () => {
    const h = harness({ maxConcurrent: 1, maxQueue: 2, queueWaitMs: 60_000 });
    h.setFallback('defer');
    const ps = ['a', 'b', 'c'].map((t) => h.resolver.resolve(t)); // a active, b,c queued
    await h.flush();
    const r = await h.resolver.resolve('d');
    expect(r).toMatchObject({ kind: 'auth_unavailable', reason: 'overloaded' });
    expect(h.calls).toEqual(['a']);
    h.pending[0]!.resolve(ok());
    await h.flush();
    h.pending.splice(0).forEach((p) => p.resolve(ok()));
    await h.flush();
    h.pending.splice(0).forEach((p) => p.resolve(ok()));
    await Promise.all(ps);
  });
  it('queue-wait timeout => overloaded; the timed-out waiter leaves the queue', async () => {
    const h = harness({ maxConcurrent: 1, maxQueue: 5, queueWaitMs: 3_000 });
    h.setFallback('defer');
    const a = h.resolver.resolve('a');
    const b = h.resolver.resolve('b');
    await h.flush();
    await h.advance(3_001);
    expect(await b).toMatchObject({ kind: 'auth_unavailable', reason: 'overloaded' });
    h.pending[0]!.resolve(ok());
    expect((await a).kind).toBe('authenticated');
    expect(h.calls).toEqual(['a']); // b never called upstream
  });
  it('permits are released after failures (no leak)', async () => {
    const h = harness({ maxConcurrent: 2, maxQueue: 0, maxRetries: 0 });
    h.setFallback(Object.assign(new Error('fetch failed'), {}));
    for (let i = 0; i < 6; i += 1) {
      expect(await h.resolver.resolve(`f-${i}`)).toMatchObject({ reason: 'network' });
    }
    h.setFallback(status(500));
    for (let i = 0; i < 6; i += 1) expect((await h.resolver.resolve(`g-${i}`)).kind).toBe('auth_unavailable');
    h.setFallback(ok());
    expect((await h.resolver.resolve('after')).kind).toBe('authenticated');
  });
  it('permits are released after a timeout abort', async () => {
    const h = harness({ maxConcurrent: 1, maxQueue: 0, maxRetries: 0, deadlineMs: 5_000 });
    h.setFallback('defer');
    const p = h.resolver.resolve('slow');
    await h.advance(4_001);
    expect(await p).toMatchObject({ reason: 'timeout' });
    h.setFallback(ok());
    expect((await h.resolver.resolve('next')).kind).toBe('authenticated');
  });
});

describe('env overrides', () => {
  it('accepts positive integers only', () => {
    expect(readAuthResolverEnvOverrides({ AUTH_UPSTREAM_MAX_CONCURRENT: '4', AUTH_UPSTREAM_MAX_QUEUE: 'x', AUTH_UPSTREAM_QUEUE_WAIT_MS: '0' }))
      .toEqual({ maxConcurrent: 4 });
  });
});

void vi;
