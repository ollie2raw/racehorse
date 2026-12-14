import { createHash } from 'crypto';
import { config } from '../../config';
import { AuthUnavailableError, type AuthResolution, type AuthUnavailableReason } from './authTypes';

// Types and the error class live in authTypes.ts (config-free, so the HTTP error handler can import them);
// re-exported here so this module stays the single public surface.
export { AuthUnavailableError };
export type { AuthResolution, AuthUnavailableReason };

/**
 * Resolves a bearer access token to an identity by asking Supabase `/auth/v1/user`.
 *
 * The one invariant: a TRANSIENT condition (429, 5xx, timeout, reset, overload, missing config) is never reported as
 * `anonymous` or `auth_rejected`. Those are identities / conclusions; transient failure is `auth_unavailable`, which
 * is never cached per token and always carries a jittered retry hint.
 *
 * Status classification (deliberately conservative):
 *   - 200 + user id              => authenticated
 *   - 401, 403                   => auth_rejected (the provider conclusively says this credential is not valid)
 *   - 408                        => unavailable('timeout'), retried
 *   - 429                        => unavailable('rate_limited'), retried, trips the global cool-down gate
 *   - 5xx                        => unavailable('upstream_error'), retried
 *   - 425, 3xx, odd statuses     => unavailable('upstream_error'), not retried (provider state unknown: not an identity conclusion)
 *   - any other 4xx (400, 404, 422..) => unavailable('upstream_error'), not cached, not retried: a rotated service key or a
 *     broken proxy answers like this for EVERY token, and must never turn every player anonymous/rejected.
 *   REJECTED IS 401/403 ONLY.
 *   - 200 without a usable id    => unavailable('upstream_error'), never cached
 */

/**
 * KNOWN RESIDUAL: admission control is one global FIFO with no per-source cap. Against a distributed junk-token flood it
 * relies on the existing per-IP socket/REST limiters; such a flood can still delay cache-miss reconnects with `overloaded`,
 * which is retryable and never an identity downgrade. Per-IP plumbing is deliberately not built here.
 */
export interface AuthResolverOptions {
  fetch: (url: URL, init: { headers: Record<string, string>; signal: AbortSignal }) => Promise<ResponseLike>;
  /** Wall clock in ms. */
  now: () => number;
  /** [0,1) */
  random: () => number;
  /** Schedule `fn` after `ms`; returns a cancel function. The single timer primitive (sleeps, timeouts, queue waits). */
  schedule: (fn: () => void, ms: number) => () => void;
  getConfig: () => { supabaseUrl: string; supabaseServiceKey: string };
  logError: (message: string, meta?: Record<string, unknown>) => void;
  /** Max concurrent upstream calls. */
  maxConcurrent: number;
  /** Max callers waiting for a permit. */
  maxQueue: number;
  queueWaitMs: number;
  /** Retries after the first attempt (429/5xx/timeout/network only). */
  maxRetries: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  /** Overall budget for one resolution, retries and sleeps included. */
  deadlineMs: number;
  attemptTimeoutMs: number;
  /** Upper clamp for honoured Retry-After and the cool-down gate. */
  maxRetryAfterMs: number;
  minRetryAfterMs: number;
  authenticatedTtlMs: number;
  rejectedTtlMs: number;
  maxCacheEntries: number;
  /** Separate small LRU for auth_rejected so junk tokens cannot evict good entries. */
  maxRejectedEntries: number;
}

export interface ResponseLike {
  status?: number;
  ok?: boolean;
  headers?: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export const DEFAULT_AUTH_RESOLVER_OPTIONS = {
  maxConcurrent: 8,
  maxQueue: 200,
  queueWaitMs: 3_000,
  maxRetries: 2,
  backoffBaseMs: 250,
  backoffCapMs: 2_000,
  deadlineMs: 6_000,
  attemptTimeoutMs: 4_000,
  maxRetryAfterMs: 5_000,
  minRetryAfterMs: 250,
  authenticatedTtlMs: 15_000,
  rejectedTtlMs: 10_000,
  maxCacheEntries: 1_000,
  maxRejectedEntries: 200,
} as const;

/**
 * Env overrides (all optional, positive integers; invalid values fall back to the default):
 * AUTH_UPSTREAM_MAX_CONCURRENT, AUTH_UPSTREAM_MAX_QUEUE, AUTH_UPSTREAM_QUEUE_WAIT_MS, AUTH_UPSTREAM_DEADLINE_MS,
 * AUTH_UPSTREAM_ATTEMPT_TIMEOUT_MS.
 */
export function readAuthResolverEnvOverrides(env: Record<string, string | undefined> = process.env): Partial<AuthResolverOptions> {
  const pick = (name: string): number | undefined => {
    const raw = env[name]?.trim();
    if (!raw || !/^\d+$/.test(raw)) return undefined;
    const n = Number(raw);
    return Number.isSafeInteger(n) && n > 0 ? n : undefined;
  };
  const out: Partial<AuthResolverOptions> = {};
  const set = <K extends keyof AuthResolverOptions>(k: K, v: number | undefined) => {
    if (v !== undefined) (out as Record<string, unknown>)[k] = v;
  };
  set('maxConcurrent', pick('AUTH_UPSTREAM_MAX_CONCURRENT'));
  set('maxQueue', pick('AUTH_UPSTREAM_MAX_QUEUE'));
  set('queueWaitMs', pick('AUTH_UPSTREAM_QUEUE_WAIT_MS'));
  set('deadlineMs', pick('AUTH_UPSTREAM_DEADLINE_MS'));
  set('attemptTimeoutMs', pick('AUTH_UPSTREAM_ATTEMPT_TIMEOUT_MS'));
  return out;
}

type Attempt =
  | { t: 'ok'; userId: string; isAnonymous: boolean }
  | { t: 'rejected' }
  | { t: 'unavailable'; reason: AuthUnavailableReason; retryable: boolean; retryAfterMs?: number };

type CacheEntry = { resolution: AuthResolution; expiresAt: number };

export interface AuthResolver {
  resolve(token: string | null | undefined): Promise<AuthResolution>;
  reset(): void;
  cacheSize(): number;
  /** Test/inspection: the (hashed) cache keys. */
  cacheKeys(): string[];
}

export function createAuthResolver(overrides: Partial<AuthResolverOptions> = {}): AuthResolver {
  const o: AuthResolverOptions = {
    fetch: (url, init) => globalThis.fetch(url, init) as unknown as Promise<ResponseLike>,
    now: () => Date.now(),
    random: () => Math.random(),
    schedule: (fn, ms) => {
      const h = setTimeout(fn, ms);
      (h as { unref?: () => void }).unref?.();
      return () => clearTimeout(h);
    },
    getConfig: () => ({ supabaseUrl: config.supabaseUrl, supabaseServiceKey: config.supabaseServiceKey }),
    // eslint-disable-next-line no-console -- auth deliberately has no logger dependency
    logError: (message, meta) => console.error(message, meta ?? {}),
    ...DEFAULT_AUTH_RESOLVER_OPTIONS,
    ...overrides,
  };

  // Recency-ordered (Map iteration order): a hit is re-inserted, so the first key is the least recently used.
  const cache = new Map<string, CacheEntry>();
  const rejectedCache = new Map<string, CacheEntry>();
  let epoch = 0;
  const inFlight = new Map<string, Promise<AuthResolution>>();
  let active = 0;
  const waiters: Array<{ grant: () => void; cancel: () => void; drop: () => void }> = [];
  let coolDownUntil = 0;
  let lastConfigLogAt = -Infinity;

  const hashToken = (token: string) => createHash('sha256').update(token).digest('base64url');

  const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
  /** Bounded, jittered retry hint so a reconnect wave desynchronises. */
  const retryHint = (baseMs: number | undefined): number => {
    const base = clamp(baseMs ?? 1_000, o.minRetryAfterMs, o.maxRetryAfterMs);
    return Math.round(clamp(base * (1 + o.random() * 0.5), o.minRetryAfterMs, o.maxRetryAfterMs));
  };
  const unavailable = (reason: AuthUnavailableReason, baseMs?: number): AuthResolution => ({
    kind: 'auth_unavailable', reason, retryAfterMs: retryHint(baseMs),
  });

  function cacheGet(key: string, now: number): AuthResolution | null {
    for (const c of [cache, rejectedCache]) {
      const hit = c.get(key);
      if (!hit) continue;
      if (hit.expiresAt <= now) { c.delete(key); continue; }
      c.delete(key);
      c.set(key, hit); // touch: most recently used
      return hit.resolution;
    }
    return null;
  }

  function cacheSet(key: string, resolution: AuthResolution, ttlMs: number, now: number): void {
    const target = resolution.kind === 'auth_rejected' ? rejectedCache : cache;
    const max = resolution.kind === 'auth_rejected' ? o.maxRejectedEntries : o.maxCacheEntries;
    target.delete(key);
    target.set(key, { resolution, expiresAt: now + ttlMs });
    if (target.size <= max) return;
    for (const [k, e] of target) if (e.expiresAt <= now) target.delete(k);
    while (target.size > max) {
      const lru = target.keys().next().value;
      if (lru === undefined) break;
      target.delete(lru);
    }
  }

  /** FIFO permit. Resolves a release function, or null when the queue is full / the wait timed out. */
  function acquire(): Promise<(() => void) | null> {
    const myEpoch = epoch;
    const makeRelease = () => {
      let done = false;
      return () => {
        if (done || myEpoch !== epoch) return; // stale release after a reset must not touch the new counters
        done = true;
        active = Math.max(0, active - 1);
        const next = waiters.shift();
        if (next) next.grant();
      };
    };
    if (active < o.maxConcurrent) {
      active += 1;
      return Promise.resolve(makeRelease());
    }
    if (waiters.length >= o.maxQueue) return Promise.resolve(null);
    return new Promise((resolve) => {
      const waiter = {
        grant: () => { waiter.cancel(); active += 1; resolve(makeRelease()); },
        cancel: () => {},
        drop: () => { waiter.cancel(); resolve(null); },
      };
      const cancelTimer = o.schedule(() => {
        const i = waiters.indexOf(waiter);
        if (i >= 0) waiters.splice(i, 1);
        resolve(null);
      }, o.queueWaitMs);
      waiter.cancel = cancelTimer;
      waiters.push(waiter);
    });
  }

  function parseRetryAfter(res: ResponseLike, now: number): number | undefined {
    const raw = res.headers?.get?.('retry-after')?.trim();
    if (!raw) return undefined;
    if (/^\d+$/.test(raw)) return Number(raw) * 1_000;
    const at = Date.parse(raw);
    if (Number.isNaN(at)) return undefined;
    return Math.max(0, at - now);
  }

  async function attemptOnce(token: string, timeoutMs: number): Promise<Attempt> {
    const { supabaseUrl, supabaseServiceKey } = o.getConfig();
    const controller = new AbortController();
    let cancelTimer: () => void = () => {};
    const timeout = new Promise<'timeout'>((resolve) => {
      cancelTimer = o.schedule(() => { controller.abort(); resolve('timeout'); }, timeoutMs);
    });
    const work = (async (): Promise<Attempt> => {
      let res: ResponseLike;
      try {
        res = await o.fetch(new URL('/auth/v1/user', supabaseUrl), {
          headers: { apikey: supabaseServiceKey, Authorization: `Bearer ${token}` },
          signal: controller.signal,
        });
      } catch (error) {
        if (error instanceof Error && error.name === 'AbortError') return { t: 'unavailable', reason: 'timeout', retryable: true };
        return { t: 'unavailable', reason: 'network', retryable: true };
      }
      const status = typeof res.status === 'number' ? res.status : res.ok ? 200 : 0;
      if (status === 200) {
        type UserBody = { id?: unknown; is_anonymous?: unknown } | null;
        let body = null as UserBody;
        try { body = (await res.json()) as UserBody; } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') return { t: 'unavailable', reason: 'timeout', retryable: true };
          return { t: 'unavailable', reason: 'upstream_error', retryable: false };
        }
        const id = body && typeof body.id === 'string' && body.id ? body.id : null;
        if (!id) return { t: 'unavailable', reason: 'upstream_error', retryable: false };
        return { t: 'ok', userId: id, isAnonymous: body?.is_anonymous === true };
      }
      if (status === 401 || status === 403) return { t: 'rejected' };
      if (status === 429) {
        return { t: 'unavailable', reason: 'rate_limited', retryable: true, retryAfterMs: parseRetryAfter(res, o.now()) };
      }
      if (status === 408) return { t: 'unavailable', reason: 'timeout', retryable: true };
      if (status >= 500 && status <= 599) {
        return { t: 'unavailable', reason: 'upstream_error', retryable: true, retryAfterMs: parseRetryAfter(res, o.now()) };
      }
      return { t: 'unavailable', reason: 'upstream_error', retryable: false };
    })();
    work.catch(() => {});
    try {
      const winner = await Promise.race([work, timeout]);
      return winner === 'timeout' ? { t: 'unavailable', reason: 'timeout', retryable: true } : winner;
    } finally {
      cancelTimer();
    }
  }

  async function runChain(token: string, key: string): Promise<AuthResolution> {
    const { supabaseUrl, supabaseServiceKey } = o.getConfig();
    if (!supabaseUrl || !supabaseServiceKey) {
      const now = o.now();
      if (now - lastConfigLogAt >= 5_000) {
        lastConfigLogAt = now;
        o.logError('[auth] SUPABASE_URL / SUPABASE_SERVICE_KEY missing: cannot verify any token (auth_unavailable)', {});
      }
      return unavailable('config');
    }

    const start = o.now();
    let last: Extract<Attempt, { t: 'unavailable' }> = { t: 'unavailable', reason: 'upstream_error', retryable: false };
    for (let n = 0; n <= o.maxRetries; n += 1) {
      const remaining = o.deadlineMs - (o.now() - start);
      if (remaining <= 0) break;
      const release = await acquire();
      if (!release) return unavailable('overloaded');
      let attempt: Attempt;
      try {
        const left = o.deadlineMs - (o.now() - start);
        if (left <= 0) { last = { ...last, retryable: false }; break; }
        attempt = await attemptOnce(token, Math.min(o.attemptTimeoutMs, left));
      } finally {
        release();
      }
      const now = o.now();
      if (attempt.t === 'ok') {
        const r: AuthResolution = { kind: 'authenticated', userId: attempt.userId, isAnonymous: attempt.isAnonymous };
        cacheSet(key, r, o.authenticatedTtlMs, now);
        return r;
      }
      if (attempt.t === 'rejected') {
        const r: AuthResolution = { kind: 'auth_rejected' };
        cacheSet(key, r, o.rejectedTtlMs, now);
        return r;
      }
      last = attempt;
      if (attempt.reason === 'rate_limited') {
        // Only open the gate when it is closed: 429s from calls already in flight must not extend it, so a flood of
        // junk-token 429s cannot hold it open indefinitely.
        if (coolDownUntil <= now) {
          coolDownUntil = now + clamp(attempt.retryAfterMs ?? 1_000, 0, o.maxRetryAfterMs);
        }
      }
      if (!attempt.retryable || n === o.maxRetries) break;

      let delay: number;
      if (attempt.retryAfterMs !== undefined) {
        delay = clamp(attempt.retryAfterMs, 0, o.maxRetryAfterMs);
      } else {
        delay = Math.floor(o.random() * Math.min(o.backoffCapMs, o.backoffBaseMs * 2 ** n));
      }
      if (now - start + delay >= o.deadlineMs) break;
      await new Promise<void>((resolve) => { o.schedule(resolve, delay); });
    }
    return unavailable(last.reason, last.retryAfterMs);
  }

  async function resolve(token: string | null | undefined): Promise<AuthResolution> {
    if (!token) return { kind: 'anonymous' };
    const key = hashToken(token);
    const cached = cacheGet(key, o.now());
    if (cached) return cached;
    const pending = inFlight.get(key);
    if (pending) return pending;
    const now = o.now();
    if (coolDownUntil > now) {
      return { kind: 'auth_unavailable', reason: 'rate_limited', retryAfterMs: retryHint(coolDownUntil - now) };
    }
    const chain = runChain(token, key).finally(() => { inFlight.delete(key); });
    inFlight.set(key, chain);
    return chain;
  }

  return {
    resolve,
    reset() {
      cache.clear();
      inFlight.clear();
      rejectedCache.clear();
      for (const w of waiters.splice(0)) w.drop();
      epoch += 1;
      active = 0;
      coolDownUntil = 0;
      lastConfigLogAt = -Infinity;
    },
    cacheSize: () => cache.size + rejectedCache.size,
    cacheKeys: () => [...cache.keys(), ...rejectedCache.keys()],
  };
}

let defaultResolver: AuthResolver | null = null;
function getDefaultResolver(): AuthResolver {
  defaultResolver ??= createAuthResolver(readAuthResolverEnvOverrides());
  return defaultResolver;
}

/** Resolve a bearer token to an identity. Never throws; transient failure is `auth_unavailable`. */
export function resolveAccessToken(token: string | null | undefined): Promise<AuthResolution> {
  return getDefaultResolver().resolve(token);
}

export function authResolutionCacheSize(): number {
  return getDefaultResolver().cacheSize();
}

export function resetAuthResolutionForTests(): void {
  getDefaultResolver().reset();
}
