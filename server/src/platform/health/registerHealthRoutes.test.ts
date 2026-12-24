/**
 * Regression guard for CODE_QUALITY_PLAN.md §CQ9.1.6.4: the `/ready`
 * `dailyPuzzleGeneration` check must NOT be able to flip `/ready`'s overall `ok`
 * to false (it was `dailyPuzzleLadder` and it *did* gate the 503 — a retired
 * feature's content lag could mark the prod instance unhealthy).
 *
 * These tests fail against the pre-change (gated) code: with
 * `&& dailyPuzzleGeneration.ok` still in the `ok` expression, "503s /ready when
 * the generation pipeline is behind" would pass and this file's opposite
 * assertion would fail.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { captureExceptionMock, captureMessageMock, supabaseFetchMock } = vi.hoisted(() => ({
  captureExceptionMock: vi.fn(),
  captureMessageMock: vi.fn(),
  supabaseFetchMock: vi.fn(),
}));

vi.mock('@sentry/node', () => ({
  captureException: captureExceptionMock,
  captureMessage: captureMessageMock,
}));
vi.mock('../../supabaseUtils', () => ({
  supabaseFetch: supabaseFetchMock,
}));
vi.mock('../gracefulShutdown', () => ({
  isGracefulShutdownInProgress: () => false,
}));
vi.mock('../gameCoreConsistency', () => ({
  gameCoreReadyReport: () => ({ consistent: true }),
}));

import { registerHealthRoutes, type HealthRouteDeps } from './registerHealthRoutes';
import {
  configureLiveRoomPersistence,
  resetLiveRoomPersistenceForTests,
  settleLiveRoomWriterEpoch,
  WRITER_EPOCH_BOOT_BACKOFF_MS,
} from '../../multiplayer/roomLivePersistence';
import type { Application } from 'express';

type Handler = (req: unknown, res: unknown) => unknown | Promise<unknown>;

const TODAY = '2026-09-05';

function makeHarness(overrides: Partial<HealthRouteDeps> = {}) {
  const routes = new Map<string, Handler>();
  const app = {
    get(path: string, handler: Handler) { routes.set(`GET ${path}`, handler); },
    post() {},
  };

  const deps: HealthRouteDeps = {
    app: app as unknown as Application,
    io: { sockets: { sockets: { size: 0 } } } as unknown as HealthRouteDeps['io'],
    getRoomRuntimeStats: () => ({ roomCount: 0, gamesInProgress: 0 }),
    getPacificDateKey: () => TODAY,
    getFurthestPublishedDailyPuzzleDate: async () => '2027-09-01', // healthy: ~1yr out
    getRoomMatchLogsPersistenceAvailability: () => true,
    probeRoomMatchLogsTable: async () => true,
    isRoomMatchLogsPersistenceAvailable: () => true,
    getDailyFritzEventsPersistenceAvailability: () => true,
    probeDailyFritzEventsPersistence: async () => true,
    isDailyFritzTransactionalAuthorityEnabled: () => false,
    getDailyFritzAuthoritySchemaAvailability: () => true,
    probeDailyFritzAuthoritySchema: async () => true,
    ...overrides,
  };
  registerHealthRoutes(deps);

  return async function request(method: 'GET', path: string, ip?: string) {
    const handler = routes.get(`${method} ${path}`);
    if (!handler) throw new Error(`Missing route ${method} ${path}`);
    let status = 200;
    let body: Record<string, unknown> = {};
    const res = {
      setHeader() { return res; },
      status(code: number) { status = code; return res; },
      json(value: unknown) { body = value as Record<string, unknown>; return res; },
    };
    await handler({ headers: {}, params: {}, query: {}, body: {}, method, path, ip }, res);
    return { status, body };
  };
}

describe('GET /ready — dailyPuzzleGeneration is observed but not gating', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'test-key';
    supabaseFetchMock.mockReset().mockResolvedValue(undefined); // getSupabaseReadiness → ok
    captureExceptionMock.mockReset();
  });
  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
  });

  it('reports dailyPuzzleGeneration.ok = true and 200 when the pipeline is healthy', async () => {
    const request = makeHarness();
    const { status, body } = await request('GET', '/ready');

    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    const checks = body.checks as Record<string, { ok: boolean }>;
    expect(checks.dailyPuzzleGeneration.ok).toBe(true);
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });

  it('does NOT 503 /ready when the generation pipeline is behind (the coupling being removed)', async () => {
    const request = makeHarness({
      // furthest published date only 5 days out — well inside the 30-day horizon
      getFurthestPublishedDailyPuzzleDate: async () => '2026-09-10',
    });
    const { status, body } = await request('GET', '/ready');

    const checks = body.checks as Record<string, { ok: boolean; shouldAlert: boolean }>;
    expect(checks.dailyPuzzleGeneration.ok).toBe(false);
    expect(checks.dailyPuzzleGeneration.shouldAlert).toBe(true);

    // The whole point: a behind pipeline is surfaced + alerted, but /ready stays green.
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
  });

  it('does NOT 503 /ready even when daily_puzzles has zero published rows', async () => {
    const request = makeHarness({
      getFurthestPublishedDailyPuzzleDate: async () => null,
    });
    const { status, body } = await request('GET', '/ready');

    const checks = body.checks as Record<string, { ok: boolean }>;
    expect(checks.dailyPuzzleGeneration.ok).toBe(false);
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
  });

  it('still 503s /ready for a real readiness failure (supabase probe down)', async () => {
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('db unreachable'));
    const request = makeHarness();
    const { status, body } = await request('GET', '/ready');

    expect(status).toBe(503);
    expect(body.ok).toBe(false);
  });

  it('bounds the supabase readiness probe: short timeout + circuit-breakable', async () => {
    const request = makeHarness();
    await request('GET', '/ready');

    const readinessCall = supabaseFetchMock.mock.calls.find(
      ([path]) => typeof path === 'string' && path.startsWith('/rest/v1/profiles?select=id'),
    );
    expect(readinessCall).toBeDefined();
    const opts = readinessCall![1] as { timeoutMs?: number; circuitBreakable?: boolean };
    expect(opts.circuitBreakable).toBe(true);
    expect(opts.timeoutMs).toBeLessThanOrEqual(2_000);
  });

  it('still 503s /ready (does not hang) when the probe is short-circuited by an open breaker', async () => {
    supabaseFetchMock
      .mockReset()
      .mockRejectedValue(new Error('Supabase circuit breaker is open — skipping read: /rest/v1/profiles'));
    const request = makeHarness();
    const { status, body } = await request('GET', '/ready');

    expect(status).toBe(503);
    expect(body.ok).toBe(false);
  });

  it('does not probe or alert when required env is missing', async () => {
    delete process.env.SUPABASE_URL;
    const probe = vi.fn(async () => '2027-09-01');
    const request = makeHarness({ getFurthestPublishedDailyPuzzleDate: probe });
    const { status } = await request('GET', '/ready');

    expect(status).toBe(503); // missing_required_env, via supabase.ok = false
    expect(probe).not.toHaveBeenCalled();
    expect(captureExceptionMock).not.toHaveBeenCalled();
  });
});

describe('GET /health — reviewSweep', () => {
  afterEach(() => {
    delete process.env.REVIEW_SWEEP_ENABLED;
  });

  // Post-game review runs only while the sweep is on, and the player sees "Review unavailable" when it is off. This lets anyone check the deployed state with one request.
  it('says whether the review sweep is on, using the same rule as the sweep (exactly "true")', async () => {
    const request = makeHarness();
    delete process.env.REVIEW_SWEEP_ENABLED;
    expect((await request('GET', '/health')).body.reviewSweep).toBe(false);
    process.env.REVIEW_SWEEP_ENABLED = '1';
    expect((await request('GET', '/health')).body.reviewSweep).toBe(false);
    process.env.REVIEW_SWEEP_ENABLED = 'true';
    expect((await request('GET', '/health')).body.reviewSweep).toBe(true);
  });

  it('says whether the bounded exact review path is on (off by default; exactly "true" turns it on)', async () => {
    const request = makeHarness();
    delete process.env.REVIEW_BOUNDED_EXACT_ENABLED;
    expect((await request('GET', '/health')).body.reviewBoundedExact).toBe(false);
    process.env.REVIEW_BOUNDED_EXACT_ENABLED = '1';
    expect((await request('GET', '/health')).body.reviewBoundedExact).toBe(false);
    process.env.REVIEW_BOUNDED_EXACT_ENABLED = 'true';
    expect((await request('GET', '/health')).body.reviewBoundedExact).toBe(true);
    delete process.env.REVIEW_BOUNDED_EXACT_ENABLED;
  });

  it('shows whether review is paused for live play, and the counters behind it', async () => {
    const request = makeHarness();
    const { body } = await request('GET', '/health');
    expect(body.reviewYield).toMatchObject({
      enabled: true,
      pausedForLivePlay: false,
      claimsDeferred: 0,
      decisionsHeld: 0,
      starvationSlices: 0,
      config: { activityWindowMs: 60_000, lagThresholdMs: 100, starvationAfterMs: 600_000, sliceOnMs: 5_000, slicePeriodMs: 60_000 },
    });
  });

  it('says whether incremental live-session log writes are on (off by default; exactly "true" turns it on)', async () => {
    const request = makeHarness();
    delete process.env.LIVE_SESSION_LOG_ENTRIES;
    expect((await request('GET', '/health')).body.liveSessionLogEntries).toBe(false);
    process.env.LIVE_SESSION_LOG_ENTRIES = '1';
    expect((await request('GET', '/health')).body.liveSessionLogEntries).toBe(false);
    process.env.LIVE_SESSION_LOG_ENTRIES = 'true';
    expect((await request('GET', '/health')).body.liveSessionLogEntries).toBe(true);
    delete process.env.LIVE_SESSION_LOG_ENTRIES;
  });

  it('says whether honest labelling of cut review verdicts is on (off by default; exactly "true" turns it on)', async () => {
    const request = makeHarness();
    delete process.env.REVIEW_CUT_HONESTY_ENABLED;
    expect((await request('GET', '/health')).body.reviewCutHonesty).toBe(false);
    process.env.REVIEW_CUT_HONESTY_ENABLED = '1';
    expect((await request('GET', '/health')).body.reviewCutHonesty).toBe(false);
    process.env.REVIEW_CUT_HONESTY_ENABLED = 'true';
    expect((await request('GET', '/health')).body.reviewCutHonesty).toBe(true);
    delete process.env.REVIEW_CUT_HONESTY_ENABLED;
  });

  // A review stuck at "0 / N" with the sweep on: this is where the cause shows (last tick, last error as a code, and any database functions the sweep is missing).
  it('reports what the sweep is doing and why it is failing, without raw error text', async () => {
    const { noteReviewSweepError, noteReviewSweepTick, resetReviewSweepStatusForTests } = await import('../../reviewCompletion/reviewSweepStatus');
    resetReviewSweepStatusForTests();
    noteReviewSweepTick(1_700_000_000_000, { ran: 1, completed: 0, jobId: 'job-9' });
    noteReviewSweepError(new Error('Supabase request failed: 404 {"code":"PGRST202","message":"Could not find the function public.claim_review_completion_job_v2 secret-ish-text"}'), 1_700_000_001_000);
    const body = (await makeHarness()('GET', '/health')).body;
    expect(body.reviewSweepStatus).toMatchObject({
      lastTickAt: 1_700_000_000_000,
      lastJobId: 'job-9',
      lastErrorCode: 'rpc_missing',
      lastErrorDetail: 'claim_review_completion_job_v2',
    });
    expect(JSON.stringify(body.reviewSweepStatus)).not.toContain('secret-ish-text');
    resetReviewSweepStatusForTests();
  });

  // Slow reviews on the free instance: tell an expensive search from a CPU-starved container in one request (per-tier counts, CPU over wall time, cgroup throttle counters).
  it('reports what a review decision costs here and whether the container is CPU-throttled', async () => {
    const { noteReviewDecisionCost, resetReviewDecisionCostForTests } = await import('../../reviewCompletion/reviewDecisionCost');
    resetReviewDecisionCostForTests();
    noteReviewDecisionCost({ jobId: 'job-9', tier: 2, wallMs: 900, cpuMs: 90, incomplete: false });
    const body = (await makeHarness()('GET', '/health')).body;
    expect(body.reviewSweepStatus.decisionCost.sinceBoot).toMatchObject({ decisions: 1, byTier: { '2': 1 }, cpuToWallRatio: 0.1 });
    expect(body.reviewSweepStatus.decisionCost.lastJob).toMatchObject({ jobId: 'job-9' });
    // null off Linux or outside a container, an object of counters inside one
    expect(body.reviewSweepStatus).toHaveProperty('cpuThrottle');
    resetReviewDecisionCostForTests();
  });
});

describe('GET /health: process and socket counts for soak reads', () => {
  const PREVIOUS_KEYS = [
    'ok', 'release', 'nodeEnv', 'uptimeSeconds', 'reviewSweep', 'reviewBoundedExact', 'reviewCutHonesty',
    'liveSessionLogEntries', 'reviewSweepStatus', 'reviewYield',
  ];

  it('adds process memory and connected-socket counts and keeps every previous key', async () => {
    const request = makeHarness({ io: { sockets: { sockets: { size: 7 } } } as unknown as HealthRouteDeps['io'] });
    const { body } = await request('GET', '/health');
    for (const key of PREVIOUS_KEYS) expect(body).toHaveProperty(key);
    expect(Object.keys(body).sort()).toEqual([...PREVIOUS_KEYS, 'process', 'sockets'].sort());
    const proc = body.process as Record<string, unknown>;
    expect(typeof proc.rssMb).toBe('number');
    expect(typeof proc.heapUsedMb).toBe('number');
    expect(proc).not.toHaveProperty('uptimeSeconds');
    expect(Math.round((proc.rssMb as number) * 10) / 10).toBe(proc.rssMb);
    expect(Math.round((proc.heapUsedMb as number) * 10) / 10).toBe(proc.heapUsedMb);
    expect(proc.rssMb as number).toBeGreaterThan(0);
    expect(body.sockets).toEqual({ connected: 7 });
  });

  it('carries only counts: no identifier-like key anywhere in the new fields', async () => {
    const { body } = await makeHarness()('GET', '/health');
    const keys: string[] = [];
    const walk = (value: unknown) => {
      if (value && typeof value === 'object') {
        for (const [k, v] of Object.entries(value)) { keys.push(k); walk(v); }
      }
    };
    walk({ process: body.process, sockets: body.sockets });
    const forbidden = ['id', 'userid', 'socketid', 'roomcode', 'ip', 'address', 'email', 'token'];
    for (const key of keys) expect(forbidden).not.toContain(key.toLowerCase());
    expect(Object.keys(body.sockets as object)).toEqual(['connected']);
    for (const value of Object.values(body.process as object)) expect(typeof value).toBe('number');
  });

  it('leaves the lag fields out before the first window, and shows them after', async () => {
    const { resetEventLoopLagLatestForTests, startEventLoopLagMonitor } = await import('./eventLoopLagMonitor');
    resetEventLoopLagLatestForTests();
    const before = (await makeHarness()('GET', '/health')).body.process as Record<string, unknown>;
    expect(before).not.toHaveProperty('eventLoopLagMs');
    expect(before).not.toHaveProperty('eventLoopLagP99Ms');
    const monitor = startEventLoopLagMonitor({ windowMs: 50, stallMs: 60_000, report: () => undefined, watchdogPath: '/nonexistent-watchdog.cjs' });
    await new Promise((resolve) => setTimeout(resolve, 200));
    const after = (await makeHarness()('GET', '/health')).body.process as Record<string, unknown>;
    await monitor.stop();
    expect(Number.isInteger(after.eventLoopLagMs)).toBe(true);
    expect(Number.isInteger(after.eventLoopLagP99Ms)).toBe(true);
    resetEventLoopLagLatestForTests();
  });

  it('never fails /health because of the new fields', async () => {
    const io = { sockets: { get sockets(): never { throw new Error('boom'); } } } as unknown as HealthRouteDeps['io'];
    const { status, body } = await makeHarness({ io })('GET', '/health');
    expect(status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body).not.toHaveProperty('sockets');
    expect(body).toHaveProperty('process');
  });
});

describe('GET /ready — the writer epoch', () => {
  const ALL_BACKOFF_MS = WRITER_EPOCH_BOOT_BACKOFF_MS.reduce((a, b) => a + b, 0);
  const epochRpc = (impl: () => Promise<unknown>) =>
    supabaseFetchMock.mockReset().mockImplementation(async (path: string) => (String(path).includes('next_room_writer_epoch') ? impl() : undefined));

  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'test-key';
    vi.useFakeTimers();
    resetLiveRoomPersistenceForTests();
    captureExceptionMock.mockReset();
    captureMessageMock.mockReset();
  });
  afterEach(() => {
    vi.useRealTimers();
    resetLiveRoomPersistenceForTests();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
  });

  it('is 200 with an allocated epoch, and reports it', async () => {
    epochRpc(async () => 31);
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await settleLiveRoomWriterEpoch();
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(200);
    expect((body.checks as Record<string, unknown>).writerEpoch).toMatchObject({ ok: true, state: 'allocated', epoch: 31 });
  });

  it('is 503 while the boot allocation is still retrying: an instance with no identity yet must not take traffic', async () => {
    epochRpc(() => new Promise(() => undefined));
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(503);
    expect((body.checks as Record<string, unknown>).writerEpoch).toMatchObject({ ok: false, state: 'pending' });
  });

  it('is 503 once the allocation failed for good (legacy epoch 0 against a database that has epochs): the instance is replaced', async () => {
    epochRpc(async () => { throw new Error('Supabase request timed out'); });
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await vi.advanceTimersByTimeAsync(ALL_BACKOFF_MS);
    await settleLiveRoomWriterEpoch();
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(503);
    expect(body.ok).toBe(false);
    expect((body.checks as Record<string, unknown>).writerEpoch).toMatchObject({ ok: false, state: 'failed', epoch: 0 });
    expect(captureMessageMock).toHaveBeenCalledTimes(1); // and someone is told, once, when it gives up
  });

  it('stays 200 for a database that has no fence migration (function missing): legacy by design, not a fault', async () => {
    epochRpc(async () => { throw new Error('Supabase request failed: 404 {"code":"PGRST202"}'); });
    configureLiveRoomPersistence({ resolveRoster: () => [] });
    await settleLiveRoomWriterEpoch();
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(200);
    expect((body.checks as Record<string, unknown>).writerEpoch).toMatchObject({ ok: true, state: 'legacy_fence_absent' });
  });

  it('says nothing when persistence was never configured in this process (tests, tools)', async () => {
    supabaseFetchMock.mockReset().mockResolvedValue(undefined);
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(200);
    expect((body.checks as Record<string, unknown>).writerEpoch).toMatchObject({ ok: true, state: 'uninitialized' });
  });
});

describe('public health endpoints: bounded and quiet', () => {
  beforeEach(() => {
    process.env.SUPABASE_URL = 'https://test.supabase.co';
    process.env.SUPABASE_SERVICE_KEY = 'test-key';
    supabaseFetchMock.mockReset().mockResolvedValue(undefined);
    captureExceptionMock.mockReset();
  });
  afterEach(() => {
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_SERVICE_KEY;
    delete process.env.HEALTH_PROBE_CACHE;
    delete process.env.HEALTH_PROBE_CACHE_MS;
    vi.useRealTimers();
    delete process.env.HEALTH_RATE_LIMIT_MAX;
  });

  it('shares one database probe between calls within the cache window', async () => {
    const request = makeHarness();
    await request('GET', '/healthz');
    await request('GET', '/healthz');
    await request('GET', '/ready');
    expect(supabaseFetchMock.mock.calls.filter(([p]) => String(p).startsWith('/rest/v1/profiles?select=id')).length).toBe(1);
  });

  it('shares a single in-flight probe between concurrent calls', async () => {
    const request = makeHarness();
    await Promise.all([request('GET', '/healthz'), request('GET', '/healthz'), request('GET', '/healthz')]);
    expect(supabaseFetchMock.mock.calls.filter(([p]) => String(p).startsWith('/rest/v1/profiles?select=id')).length).toBe(1);
  });

  it('probes every call when the cache switch is off', async () => {
    process.env.HEALTH_PROBE_CACHE = 'false';
    const request = makeHarness();
    await request('GET', '/healthz');
    await request('GET', '/healthz');
    expect(supabaseFetchMock.mock.calls.filter(([p]) => String(p).startsWith('/rest/v1/profiles?select=id')).length).toBe(2);
  });

  it('returns only a status and a short code when the database check fails', async () => {
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5:5432 secret-ish-text'));
    const { status, body } = await makeHarness()('GET', '/healthz');
    expect(status).toBe(503);
    expect(body).toEqual({ status: 'degraded', db: 'error', code: 'db_unavailable' });
    expect(JSON.stringify(body)).not.toContain('secret-ish-text');
  });

  const profileProbes = () =>
    supabaseFetchMock.mock.calls.filter(([p]) => String(p).startsWith('/rest/v1/profiles?select=id')).length;

  it('treats a blank or non-numeric HEALTH_PROBE_CACHE_MS as unset (cache stays on)', async () => {
    for (const value of ['', '   ', 'abc']) {
      process.env.HEALTH_PROBE_CACHE_MS = value;
      supabaseFetchMock.mockClear();
      const request = makeHarness();
      await request('GET', '/healthz');
      await request('GET', '/healthz');
      expect(profileProbes(), `value "${value}"`).toBe(1);
    }
  });

  it('does not cache a failed probe: the next request probes again', async () => {
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('down'));
    const request = makeHarness();
    await request('GET', '/healthz');
    await request('GET', '/healthz');
    expect(profileProbes()).toBe(2);
    supabaseFetchMock.mockReset().mockResolvedValue(undefined);
    expect((await request('GET', '/healthz')).status).toBe(200);
  });

  it('shares one in-flight probe between concurrent calls even when it fails', async () => {
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('down'));
    const request = makeHarness();
    await Promise.all([request('GET', '/healthz'), request('GET', '/ready'), request('GET', '/healthz')]);
    expect(profileProbes()).toBe(1);
  });

  it('reports to Sentry once when the probe turns from ok to failed, not once per request or probe', async () => {
    process.env.HEALTH_PROBE_CACHE_MS = '0'; // so the ok answer is not reused and the failure is seen at once
    const request = makeHarness();
    await request('GET', '/healthz');
    expect(captureExceptionMock).not.toHaveBeenCalled();
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('connect ECONNREFUSED 10.0.0.5'));
    for (let i = 0; i < 5; i += 1) await request('GET', i % 2 ? '/ready' : '/healthz');
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    const [, hint] = captureExceptionMock.mock.calls[0] as [unknown, { extra?: Record<string, unknown> }];
    expect(JSON.stringify(hint?.extra)).toContain('ECONNREFUSED');
  });

  it('reports again after a recovery, and once more every 5 minutes while it stays failed', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('down'));
    const request = makeHarness();
    await request('GET', '/healthz');
    await request('GET', '/healthz');
    expect(captureExceptionMock).toHaveBeenCalledTimes(1);
    vi.setSystemTime(new Date('2026-12-22T10:05:01Z'));
    await request('GET', '/healthz');
    expect(captureExceptionMock).toHaveBeenCalledTimes(2);
    supabaseFetchMock.mockReset().mockResolvedValue(undefined);
    await request('GET', '/healthz');
    supabaseFetchMock.mockReset().mockRejectedValue(new Error('down again'));
    vi.setSystemTime(new Date('2026-12-22T10:05:10Z'));
    await request('GET', '/healthz');
    expect(captureExceptionMock).toHaveBeenCalledTimes(3);
  });

  it('/ready names no environment variables, process id or raw error text', async () => {
    delete process.env.SUPABASE_URL;
    const { status, body } = await makeHarness()('GET', '/ready');
    expect(status).toBe(503);
    const text = JSON.stringify(body);
    expect(text).not.toContain('SUPABASE_');
    expect(text).not.toContain('ADMIN_SECRET');
    expect(text).not.toContain('missing_required_env');
    expect(body).not.toHaveProperty('pid');
    expect((body.checks as Record<string, { ok: boolean }>).requiredEnv.ok).toBe(false);
  });

  it('keeps answering at a generous rate and then answers 429, with a separate budget per address', async () => {
    process.env.HEALTH_RATE_LIMIT_MAX = '120';
    const request = makeHarness();
    for (let i = 0; i < 120; i += 1) expect((await request('GET', '/ping', '10.0.0.1')).status).toBe(200);
    expect((await request('GET', '/healthz', '10.0.0.1')).status).toBe(429);
    expect((await request('GET', '/ping', '10.0.0.2')).status).toBe(200);
    expect((await request('GET', '/healthz', '10.0.0.2')).status).toBe(200);
  });
});
