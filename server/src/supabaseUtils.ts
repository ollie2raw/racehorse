import { trackProcessWork } from './platform/processLifecycle';

import * as Sentry from '@sentry/node';
import { config } from './config';
import { childLogger } from './logger';

const log = childLogger('supabase');

/** Prevent hung PostgREST/auth calls from blocking HTTP handlers indefinitely. */
export const DEFAULT_SUPABASE_FETCH_TIMEOUT_MS = 15_000;

function requireEnv(name: string, value: string | undefined): string {
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function getConfig() {
  return {
    supabaseUrl: config.supabasePoolerUrl || requireEnv('SUPABASE_URL', config.supabaseUrl),
    serviceKey: requireEnv('SUPABASE_SERVICE_KEY', config.supabaseServiceKey),
  };
}

export function isSupabaseTimeoutError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return true;
  return /timed out|aborted/i.test(error.message);
}

export type SupabaseFetchOptions = RequestInit & {
  timeoutMs?: number;
  /** Mark as a non-critical read so the circuit breaker may short-circuit it. */
  circuitBreakable?: boolean;
};

// ---------------------------------------------------------------------------
// 3.2 — Circuit breaker for non-critical supabase reads
// ---------------------------------------------------------------------------

/** Failure timestamps within the current window. */
const failureTimestamps: number[] = [];
const CIRCUIT_FAILURE_THRESHOLD = 3;
const CIRCUIT_WINDOW_MS = 10_000;
const CIRCUIT_OPEN_DURATION_MS = 30_000;

let circuitOpenUntil = 0;

/** Exposed for tests only. Resets all circuit breaker state. */
export function resetCircuitBreaker(): void {
  failureTimestamps.length = 0;
  circuitOpenUntil = 0;
}

/** Returns true when the breaker is currently open (failing fast). */
export function isCircuitOpen(now = Date.now()): boolean {
  return now < circuitOpenUntil;
}

function recordFailure(now = Date.now()): void {
  // Prune timestamps outside the sliding window
  const windowStart = now - CIRCUIT_WINDOW_MS;
  while (failureTimestamps.length > 0 && failureTimestamps[0]! <= windowStart) {
    failureTimestamps.shift();
  }
  failureTimestamps.push(now);
  if (failureTimestamps.length >= CIRCUIT_FAILURE_THRESHOLD) {
    circuitOpenUntil = now + CIRCUIT_OPEN_DURATION_MS;
    Sentry.withScope((scope) => {
      scope.setTag('subsystem', 'supabase_circuit_breaker');
      scope.setContext('circuit_breaker', {
        failures: failureTimestamps.length,
        openUntil: new Date(circuitOpenUntil).toISOString(),
      });
      Sentry.captureException(new Error('Supabase circuit breaker opened'));
    });
    log.error(
      { failures: failureTimestamps.length, windowMs: CIRCUIT_WINDOW_MS },
      'supabase circuit breaker opened — failing fast for 30s',
    );
  }
}

// ---------------------------------------------------------------------------
// 3.1 — Timing wrapper emitting Sentry performance spans
// ---------------------------------------------------------------------------

async function runWithSpan<T>(
  path: string,
  method: string,
  fn: () => Promise<T>,
): Promise<T> {
  const startMs = Date.now();
  let failed = false;
  try {
    const result = await Sentry.startSpan(
      {
        name: `supabase.${method.toLowerCase()}`,
        op: 'db.query',
        attributes: { path, method },
      },
      () => fn(),
    );
    return result;
  } catch (err) {
    failed = true;
    throw err;
  } finally {
    const durationMs = Date.now() - startMs;
    // Always emit a timing log so slow calls are visible even without Sentry tracing enabled.
    if (durationMs > 1000 || failed) {
      log.warn({ path, method, durationMs, failed }, 'supabase slow/failed query');
    }
  }
}

// ---------------------------------------------------------------------------
// Usage counters (read hourly by platform/health/resourceUsageLog)
// ---------------------------------------------------------------------------

export type SupabaseUsageEntry = { requests: number; bodyBytes: number; wireBytes: number };

let supabaseUsage = new Map<string, SupabaseUsageEntry>();

/** `GET scheduled_tournaments`, `POST rpc/claim_review_completion_job_v2`, … */
export function supabaseUsageCaller(method: string, path: string): string {
  const resource = path.replace(/^\/rest\/v1\//, '').split('?')[0] ?? path;
  return `${method} ${resource}`;
}

function recordSupabaseUsage(method: string, path: string, bodyChars: number, contentLength: string | null): void {
  const key = supabaseUsageCaller(method, path);
  const entry = supabaseUsage.get(key) ?? { requests: 0, bodyBytes: 0, wireBytes: 0 };
  entry.requests += 1;
  entry.bodyBytes += bodyChars;
  // content-length is the compressed size when the response is gzipped; it
  // is absent on chunked responses, so wireBytes undercounts those.
  const wire = contentLength ? Number(contentLength) : NaN;
  if (Number.isFinite(wire)) entry.wireBytes += wire;
  supabaseUsage.set(key, entry);
}

/** Return the counters since the last call and start a new window. */
export function takeSupabaseUsage(): Map<string, SupabaseUsageEntry> {
  const snapshot = supabaseUsage;
  supabaseUsage = new Map();
  return snapshot;
}

// ---------------------------------------------------------------------------
// Core fetch
// ---------------------------------------------------------------------------

export function supabaseFetch<T>(path: string, init?: SupabaseFetchOptions): Promise<T> {
  return trackProcessWork('database', () => supabaseFetchImpl<T>(path, init));
}

async function supabaseFetchImpl<T>(path: string, init?: SupabaseFetchOptions): Promise<T> {
  const method = (init?.method ?? 'GET').toUpperCase();
  const isReadRequest = method === 'GET' || method === 'HEAD';

  // Circuit breaker: only short-circuit non-critical reads to avoid blocking writes.
  if (isReadRequest && init?.circuitBreakable && isCircuitOpen()) {
    throw new Error(`Supabase circuit breaker is open — skipping read: ${path}`);
  }

  return runWithSpan(path, method, async () => {
    const { supabaseUrl, serviceKey } = getConfig();
    const { timeoutMs = DEFAULT_SUPABASE_FETCH_TIMEOUT_MS, circuitBreakable: _, ...requestInit } = init ?? {};
    const url = new URL(path, supabaseUrl);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        ...requestInit,
        signal: controller.signal,
        headers: {
          apikey: serviceKey,
          Authorization: `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          Prefer: 'return=representation',
          ...(requestInit.headers ?? {}),
        },
      });

      if (!response.ok) {
        throw new Error(`Supabase request failed: ${response.status} ${await response.text()}`);
      }

      const text = await response.text();
      // Accounting must never affect the request it measures.
      try {
        recordSupabaseUsage(method, path, text.length, response.headers?.get?.('content-length') ?? null);
      } catch {
        // ignore
      }
      if (!text.trim()) {
        return undefined as T;
      }

      try {
        return JSON.parse(text) as T;
      } catch (error) {
        throw new Error(
          `Supabase response JSON parse failed: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    } catch (error) {
      // A missing column (42703) is an answer from a healthy database, not an outage.
      if (isReadRequest && init?.circuitBreakable && !(error instanceof Error && error.message.includes('"42703"'))) recordFailure();
      if (error instanceof Error && error.name === 'AbortError') {
        throw new Error(`Supabase request timed out after ${timeoutMs}ms: ${path}`);
      }
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  });
}
