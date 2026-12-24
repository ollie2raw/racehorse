import * as Sentry from '@sentry/node';
import { childLogger } from '../../logger';
import type express from 'express';
import type { Server } from 'socket.io';

const log = childLogger('health');
import { isGracefulShutdownInProgress } from '../gracefulShutdown';
import { supabaseFetch } from '../../supabaseUtils';
import { resolveReleaseVersion } from './releaseVersion';
import { isReviewSweepEnabled } from '../../reviewCompletion/reviewSweepFlag';
import { isReviewBoundedExactEnabled } from '../../reviewCompletion/reviewBoundedExactFlag';
import { isReviewCutHonestyEnabled } from '../../reviewCompletion/reviewCutHonestyFlag';
import { getReviewYieldStatus } from '../../reviewCompletion/reviewLivePlayYield';
import { getLiveRoomWriterEpochStatus, isLiveSessionLogEntriesEnabled } from '../../multiplayer/roomLivePersistence';
import { getReviewSweepStatus } from '../../reviewCompletion/reviewSweepStatus';
import {
  assessDailyPuzzleGenerationHealth,
  type DailyPuzzleGenerationHealthSnapshot,
} from './dailyPuzzleGenerationHealth';
import { getLatestEventLoopLagMaxMs, getLatestEventLoopLagP99Ms } from './eventLoopLagMonitor';
import { gameCoreReadyReport } from '../gameCoreConsistency';

const READY_REQUIRED_ENV_VARS = ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY'] as const;
const READY_RECOMMENDED_ENV_VARS = [
  'ADMIN_SECRET',
  'CLIENT_URL',
  'CORS_ALLOWED_ORIGINS',
  'DAILY_PUZZLE_CRON_SECRET',
  'SERVER_URL',
] as const;

function allEnvPresent(names: readonly string[]): boolean {
  return names.every((name) => Boolean(process.env[name]?.trim()));
}

/** Public probes may be answered from one shared check for a few seconds (HEALTH_PROBE_CACHE, default on; exactly "false" turns it off). */
const DEFAULT_PROBE_CACHE_MS = 5_000;
function probeCacheMs(): number {
  if (process.env.HEALTH_PROBE_CACHE === 'false') return 0;
  const raw = process.env.HEALTH_PROBE_CACHE_MS?.trim();
  if (!raw) return DEFAULT_PROBE_CACHE_MS;
  const n = Number(raw);
  if (Number.isInteger(n) && n >= 0) return n;
  if (!warnedBadCacheMs) {
    warnedBadCacheMs = true;
    log.warn({ default: DEFAULT_PROBE_CACHE_MS }, 'HEALTH_PROBE_CACHE_MS is not a whole number of milliseconds; using the default');
  }
  return DEFAULT_PROBE_CACHE_MS;
}
let warnedBadCacheMs = false;

/** Per address, per minute, across all public health paths. Far above any monitor (one call every 30 to 60 s). */
const DEFAULT_RATE_LIMIT_MAX = 600;
const RATE_WINDOW_MS = 60_000;
const RATE_TRACKED_MAX = 5_000;
function rateLimitMax(): number {
  const n = Number(process.env.HEALTH_RATE_LIMIT_MAX);
  return Number.isInteger(n) && n >= 1 ? n : DEFAULT_RATE_LIMIT_MAX;
}

function createHealthRateLimiter() {
  let windowStart = Date.now();
  let counts = new Map<string, number>();
  return (ip: string | undefined): boolean => {
    const now = Date.now();
    if (now - windowStart >= RATE_WINDOW_MS || counts.size > RATE_TRACKED_MAX) {
      windowStart = now;
      counts = new Map();
    }
    const key = ip ?? 'unknown';
    const next = (counts.get(key) ?? 0) + 1;
    counts.set(key, next);
    return next <= rateLimitMax();
  };
}

function getProcessErrorLogPayload(error: unknown): { name?: string; message: string; stack?: string } {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
    };
  }
  return { message: typeof error === 'string' ? error : JSON.stringify(error) };
}

/**
 * Hard ceiling for the readiness probe. Render polls `/ready` frequently; a
 * Supabase that is slow rather than down must not let those requests pile up.
 * `supabaseFetch` aborts at `timeoutMs`, and `circuitBreakable` lets the shared
 * breaker fail this read fast (no socket at all) once Supabase has been failing
 * — so a sustained outage costs one timeout, not one per health check.
 */
const SUPABASE_READINESS_TIMEOUT_MS = 2_000;

type ProbeResult = { ok: boolean; latencyMs: number; error?: string; detail?: string };

/** Short, sanitized text for Sentry only; never returned publicly. */
function probeErrorDetail(error: unknown): string {
  const raw = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  return raw.replace(/\s+/g, ' ').slice(0, 200);
}

async function probeSupabase(): Promise<ProbeResult> {
  const startedAt = Date.now();
  try {
    await supabaseFetch('/rest/v1/profiles?select=id&limit=1', {
      method: 'GET',
      timeoutMs: SUPABASE_READINESS_TIMEOUT_MS,
      circuitBreakable: true,
      headers: { Prefer: 'return=minimal' },
    });
    return { ok: true, latencyMs: Date.now() - startedAt };
  } catch (error) {
    log.error(getProcessErrorLogPayload(error), 'supabase readiness check failed');
    return {
      ok: false,
      latencyMs: Date.now() - startedAt,
      error: 'db_unavailable',
      detail: probeErrorDetail(error),
    };
  }
}

/** While a failure lasts, Sentry hears about it again at most this often. */
const SENTRY_REPEAT_MS = 5 * 60_000;

/**
 * One probe at a time. Only an OK answer is reused for a few seconds; a failure is probed again on the next request
 * (still sharing one in-flight probe), so restart and readiness polls are never held back by a stale failure.
 * Sentry is told when the probe changes from ok to failed, and again every 5 minutes while it stays failed.
 */
function createSharedReadinessProbe() {
  let inFlight: Promise<ProbeResult> | null = null;
  let lastOk: { at: number; value: ProbeResult } | null = null;
  let wasFailing = false;
  let lastReportedAt = 0;
  const record = (value: ProbeResult) => {
    const now = Date.now();
    if (value.ok) {
      wasFailing = false;
      lastOk = { at: now, value };
      return;
    }
    lastOk = null;
    if (!wasFailing || now - lastReportedAt >= SENTRY_REPEAT_MS) {
      lastReportedAt = now;
      Sentry.captureException(new Error('/healthz DB probe failed'), { extra: { detail: value.detail } });
    }
    wasFailing = true;
  };
  const strip = ({ detail: _detail, ...rest }: ProbeResult) => rest;
  return async (): Promise<{ ok: boolean; latencyMs: number; error?: string }> => {
    const ttl = probeCacheMs();
    if (ttl > 0 && lastOk && Date.now() - lastOk.at < ttl) return strip(lastOk.value);
    if (!inFlight) {
      inFlight = probeSupabase()
        .then((value) => { record(value); return value; })
        .finally(() => { inFlight = null; });
    }
    return strip(await inFlight);
  };
}

export type HealthRouteDeps = {
  app: express.Application;
  io: Server;
  getRoomRuntimeStats: () => { roomCount: number; gamesInProgress: number };
  getPacificDateKey: (date?: Date) => string;
  getFurthestPublishedDailyPuzzleDate: () => Promise<string | null>;
  getRoomMatchLogsPersistenceAvailability: () => boolean | null;
  probeRoomMatchLogsTable: () => Promise<boolean>;
  isRoomMatchLogsPersistenceAvailable: () => boolean;
  getDailyFritzEventsPersistenceAvailability: () => boolean | null;
  probeDailyFritzEventsPersistence: () => Promise<boolean>;
  isDailyFritzTransactionalAuthorityEnabled: () => boolean;
  getDailyFritzAuthoritySchemaAvailability: () => boolean | null;
  probeDailyFritzAuthoritySchema: () => Promise<boolean>;
};

export function registerHealthRoutes(deps: HealthRouteDeps): void {
  const {
    app,
    io,
    getRoomRuntimeStats,
    getPacificDateKey,
    getFurthestPublishedDailyPuzzleDate,
    getRoomMatchLogsPersistenceAvailability,
    probeRoomMatchLogsTable,
    isRoomMatchLogsPersistenceAvailable,
    getDailyFritzEventsPersistenceAvailability,
    probeDailyFritzEventsPersistence,
    isDailyFritzTransactionalAuthorityEnabled,
    getDailyFritzAuthoritySchemaAvailability,
    probeDailyFritzAuthoritySchema,
  } = deps;

  const getSupabaseReadiness = createSharedReadinessProbe();
  const allow = createHealthRateLimiter();
  /** Answers 429 and returns false when this address is over the (generous) limit. */
  const admit = (req: { ip?: string }, res: express.Response): boolean => {
    if (allow(req.ip)) return true;
    res.setHeader('Retry-After', '60');
    res.status(429).json({ status: 'rate_limited' });
    return false;
  };

  const getRuntimeStatusPayload = () => {
    const { roomCount, gamesInProgress } = getRoomRuntimeStats();
    return {
      ok: true,
      release: resolveReleaseVersion(),
      nodeEnv: process.env.NODE_ENV ?? 'development',
      uptimeSeconds: Math.round(process.uptime()),
      connectedSockets: io.sockets.sockets.size,
      roomCount,
      gamesInProgress,
    };
  };

  /** Counts and sizes only (no ids, addresses or room codes), all O(1) reads, so a soak can be followed with GET requests. */
  const getProcessCounts = () => {
    const mem = process.memoryUsage();
    const toMb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;
    const lagMs = getLatestEventLoopLagMaxMs();
    const lagP99Ms = getLatestEventLoopLagP99Ms();
    return {
      rssMb: toMb(mem.rss),
      heapUsedMb: toMb(mem.heapUsed),
      ...(lagMs === null ? {} : { eventLoopLagMs: Math.round(lagMs) }),
      ...(lagP99Ms === null ? {} : { eventLoopLagP99Ms: Math.round(lagP99Ms) }),
    };
  };

  let warnedCountsFailure = false;
  /** The soak fields must never be able to fail /health: on any error the key is left out and the first failure is logged. */
  const safely = <T,>(build: () => T): T | undefined => {
    try {
      return build();
    } catch (error) {
      if (!warnedCountsFailure) {
        warnedCountsFailure = true;
        log.warn(getProcessErrorLogPayload(error), '/health process and socket counts unavailable');
      }
      return undefined;
    }
  };

  app.get('/health', (req, res) => {
    if (!admit(req, res)) return;
    res.json({
      ok: true,
      release: resolveReleaseVersion(),
      nodeEnv: process.env.NODE_ENV ?? 'development',
      uptimeSeconds: Math.round(process.uptime()),
      // Post-game review only runs while this is on; off shows players "Review unavailable".
      reviewSweep: isReviewSweepEnabled(),
      // The bounded exact review path (REVIEW_BOUNDED_EXACT_ENABLED); off by default.
      reviewBoundedExact: isReviewBoundedExactEnabled(),
      // Honest labelling of a review verdict cut short (REVIEW_CUT_HONESTY_ENABLED); off by default.
      reviewCutHonesty: isReviewCutHonestyEnabled(),
      // Incremental live-session log writes (LIVE_SESSION_LOG_ENTRIES, S1); off by default, and needs the persist_room_live_session migration before it is turned on.
      liveSessionLogEntries: isLiveSessionLogEntriesEnabled(),
      // Last tick, last claimed job, last error as a short code, and which database functions the review sweep is missing (empty when none): one request to see why a review is stuck.
      reviewSweepStatus: getReviewSweepStatus(),
      // Whether review is paused for live play right now, why, and the counters (claims deferred, decisions held, starvation slices).
      reviewYield: getReviewYieldStatus(),
      process: safely(getProcessCounts),
      sockets: safely(() => ({ connected: io.sockets.sockets.size })),
    });
  });

  app.get('/ping', (req, res) => {
    if (!admit(req, res)) return;
    res.json({ status: 'ok', release: resolveReleaseVersion() });
  });

  app.get('/healthz', async (req, res) => {
    if (!admit(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');
    const db = await getSupabaseReadiness();
    if (!db.ok) {
      res.status(503).json({ status: 'degraded', db: 'error', code: 'db_unavailable' });
      return;
    }
    res.status(200).json({
      status: 'ok',
      db: 'ok',
      release: resolveReleaseVersion(),
      uptimeSeconds: Math.floor(process.uptime()),
    });
  });

  app.get('/ready', async (req, res) => {
    if (!admit(req, res)) return;
    res.setHeader('Cache-Control', 'no-store');

    // Only whether the settings are present: the names stay out of a public answer.
    const requiredEnvOk = allEnvPresent(READY_REQUIRED_ENV_VARS);
    const requiredEnv = { ok: requiredEnvOk };
    const recommendedEnv = { ok: allEnvPresent(READY_RECOMMENDED_ENV_VARS) };
    const supabase = requiredEnvOk
      ? await getSupabaseReadiness()
      : { ok: false, latencyMs: 0, error: 'not_configured' };
    const roomMatchLogs =
      requiredEnvOk && supabase.ok
        ? await (async () => {
            if (getRoomMatchLogsPersistenceAvailability() !== true) {
              await probeRoomMatchLogsTable();
            }
            const available = isRoomMatchLogsPersistenceAvailable();
            return { ok: available, available };
          })()
        : { ok: false, available: false };
    const dailyFritzEvents =
      requiredEnvOk && supabase.ok
        ? await (async () => {
            if (getDailyFritzEventsPersistenceAvailability() !== true) {
              await probeDailyFritzEventsPersistence();
            }
            const available = getDailyFritzEventsPersistenceAvailability() === true;
            return { ok: available, available };
          })()
        : { ok: false, available: false };
    const dailyFritzAuthority =
      requiredEnvOk && supabase.ok
        ? await (async () => {
            const enabled = isDailyFritzTransactionalAuthorityEnabled();
            if (enabled && getDailyFritzAuthoritySchemaAvailability() !== true) {
              await probeDailyFritzAuthoritySchema();
            }
            const available = !enabled || getDailyFritzAuthoritySchemaAvailability() === true;
            return { ok: available, available, enabled };
          })()
        : { ok: false, available: false, enabled: isDailyFritzTransactionalAuthorityEnabled() };

    const todayPt = getPacificDateKey();
    let dailyPuzzleGeneration: DailyPuzzleGenerationHealthSnapshot;
    try {
      const furthestPublishedDate = requiredEnvOk ? await getFurthestPublishedDailyPuzzleDate() : null;
      dailyPuzzleGeneration = assessDailyPuzzleGenerationHealth(todayPt, furthestPublishedDate);
      if (dailyPuzzleGeneration.shouldAlert && requiredEnvOk) {
        log.error({
          todayPt,
          furthestPublishedDate: dailyPuzzleGeneration.furthestPublishedDate,
          requiredThroughDate: dailyPuzzleGeneration.requiredThroughDate,
          lookaheadDays: dailyPuzzleGeneration.lookaheadDays,
        }, 'daily-puzzle generation pipeline is behind');
        // The trace (§CQ9.1.6.4) found the old log.error-only alert was effectively
        // unwatched — nothing scrapes /ready logs. Surface it where it will be seen.
        Sentry.captureException(
          new Error(dailyPuzzleGeneration.alertReason ?? 'daily-puzzle generation pipeline is behind'),
        );
      }
    } catch (error) {
      dailyPuzzleGeneration = {
        ok: false,
        furthestPublishedDate: null,
        requiredThroughDate: '',
        lookaheadDays: null,
        shouldAlert: true,
        alertReason: 'probe_failed',
      };
      log.error(getProcessErrorLogPayload(error), 'daily-puzzle generation health probe failed');
    }

    // A process that is still allocating its writer epoch has no identity yet, and one that gave up is a legacy epoch-0 writer
    // the database fence refuses for every room a real epoch has touched: neither should take traffic (a deploy keeps the old
    // instance serving and replaces this one). A database without the fence migration is legacy by design and stays ready.
    const epochStatus = getLiveRoomWriterEpochStatus();
    // The raw error text can name a setting, so it stays in the logs and out of this public answer.
    const { lastError: _lastError, ...epochPublic } = epochStatus;
    const writerEpochCheck = { ok: epochStatus.state !== 'pending' && epochStatus.state !== 'failed', ...epochPublic };

    const shuttingDown = isGracefulShutdownInProgress();
    // `dailyPuzzleGeneration` is intentionally NOT in this gate (§CQ9.1.6.4): it
    // tracks a background content pipeline for a mode that reads a separate table
    // (`puzzle_pool`), not this server's ability to serve traffic. A stalled cron
    // must not 503 /ready. It stays in `checks` below for visibility + alerting.
    const ok = !shuttingDown && requiredEnvOk && supabase.ok
      && dailyFritzEvents.ok && dailyFritzAuthority.ok && writerEpochCheck.ok;

    res.status(ok ? 200 : 503).json({
      ...getRuntimeStatusPayload(),
      ok,
      shuttingDown,
      checks: {
        requiredEnv,
        recommendedEnv,
        supabase: { ok: supabase.ok, latencyMs: supabase.latencyMs, ...(supabase.ok ? {} : { code: supabase.error }) },
        roomMatchLogs,
        dailyFritzEvents,
        dailyFritzAuthority,
        dailyPuzzleGeneration,
        writerEpoch: writerEpochCheck,
      },
      gameCore: gameCoreReadyReport(),
    });
  });
}
