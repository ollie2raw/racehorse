import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const supabaseFetchMock = vi.hoisted(() => vi.fn());
const warnMock = vi.hoisted(() => vi.fn());
vi.mock('../supabaseUtils', () => ({ supabaseFetch: supabaseFetchMock }));
vi.mock('../logger', () => ({ childLogger: () => ({ warn: warnMock, info: vi.fn(), error: vi.fn(), debug: vi.fn() }) }));
vi.mock('../social/socialAuth', () => ({ requireAuth: vi.fn(async () => 'viewer'), getFriendIds: vi.fn(async () => []) }));
vi.mock('../http/stores/puzzleStatsStore', () => ({ listPuzzleRushDayResultsForUser: vi.fn(async () => []), listLegacyDailyPuzzleDayResultsForUser: vi.fn(async () => []) }));

import { recordUserMatch } from './recordUserMatch';
import { getAutoRivals } from '../social/rivalService';
import { invalidateWeeklyLeaderboard, respondLeaderboardWeekly } from '../social/socialLeaderboard';
import { competitiveMatchFilter, matchesTrustMode, noteStrippedMetadata, resetMatchTrustLogForTests, sanitizeSelfReportedMetadata } from './matchTrust';
import { recordPublicOnlineMatch } from './recordPublicMatch';
import { registerSocialProfileRoutes } from '../social/socialProfile';
import { socialRouter } from '../social/routes';
import { registerRankingRoutes, type RankingRouteDeps } from '../http/routes/ranking';

const AUTH_USER = '11111111-1111-4111-8111-111111111111';

function withMode(mode: string | undefined) {
  if (mode === undefined) delete process.env.MATCHES_TRUST_MODE;
  else process.env.MATCHES_TRUST_MODE = mode;
}

afterEach(() => withMode(undefined));
beforeEach(() => {
  supabaseFetchMock.mockReset();
  warnMock.mockReset();
  resetMatchTrustLogForTests();
  invalidateWeeklyLeaderboard();
});

function matchesPaths(): string[] {
  return supabaseFetchMock.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith('/rest/v1/matches'));
}

describe('MATCHES_TRUST_MODE', () => {
  it('defaults to observe and reads off / enforce exactly', () => {
    withMode(undefined);
    expect(matchesTrustMode()).toBe('observe');
    withMode('enforce');
    expect(matchesTrustMode()).toBe('enforce');
    withMode('off');
    expect(matchesTrustMode()).toBe('off');
    withMode('ENFORCE ');
    expect(matchesTrustMode()).toBe('observe');
  });

  it('adds a read filter only when enforcing', () => {
    withMode('observe');
    expect(competitiveMatchFilter()).toBe('');
    withMode('off');
    expect(competitiveMatchFilter()).toBe('');
    withMode('enforce');
    expect(competitiveMatchFilter()).toContain('metadata->>roomMatchId=not.is.null');
  });
});

describe('metadata allowlist', () => {
  it('keeps known keys and strips everything else, reporting what was stripped', () => {
    const { clean, stripped } = sanitizeSelfReportedMetadata({
      opponentType: 'guest',
      roomCode: 'ABC123',
      winnerSocketId: 'p1',
      loserSocketId: 'p2',
      tierField: 'x',
      trust_tier: 'server_authoritative',
      extra: { deep: true },
    });
    expect(clean).toEqual({ opponentType: 'guest', roomCode: 'ABC123', winnerSocketId: 'p1', loserSocketId: 'p2' });
    expect(stripped.sort()).toEqual(['extra', 'tierField', 'trust_tier']);
  });

  it('drops known keys of the wrong type or size', () => {
    const { clean, stripped } = sanitizeSelfReportedMetadata({
      roomCode: 42,
      winnerSocketId: 'x'.repeat(500),
      opponentType: 'admin',
    });
    expect(clean).toEqual({});
    expect(stripped.sort()).toEqual(['opponentType', 'roomCode', 'winnerSocketId']);
  });
});

describe('recordUserMatch: self-reported metadata is restricted to the allowlist', () => {
  function selfReportInput() {
    return {
      authenticatedUserId: AUTH_USER,
      mode: 'online' as const,
      opponentType: 'guest' as const,
      winnerUserId: AUTH_USER,
      loserUserId: null,
      winnerScore: 66,
      loserScore: 19,
      moveCount: null,
      roomCode: 'ABC123',
      metadata: { winnerSocketId: 'p1', loserSocketId: 'p2', unlistedKey: 'v', trust_tier: 'server_authoritative', note: 'x' },
    };
  }

  function insertedMetadata(): Record<string, unknown> {
    const call = supabaseFetchMock.mock.calls.find(([path]) => String(path) === '/rest/v1/matches');
    expect(call).toBeTruthy();
    return (JSON.parse(String((call![1] as { body: string }).body)) as { metadata: Record<string, unknown> }).metadata;
  }

  it('enforce: reserved and unknown keys are stripped before the insert', async () => {
    withMode('enforce');
    supabaseFetchMock.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
    const result = await recordUserMatch(selfReportInput());
    expect(result.ok).toBe(true);
    const metadata = insertedMetadata();
    expect(metadata).not.toHaveProperty('unlistedKey');
    expect(metadata).not.toHaveProperty('trust_tier');
    expect(metadata).not.toHaveProperty('note');
    expect(metadata).toMatchObject({ opponentType: 'guest', winnerSocketId: 'p1', loserSocketId: 'p2' });
  });

  it('observe (the default): the row is unchanged, so the rollout can measure first', async () => {
    withMode('observe');
    supabaseFetchMock.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
    await recordUserMatch(selfReportInput());
    expect(insertedMetadata()).toHaveProperty('unlistedKey', 'v');
  });
});

describe('competitive surfaces exclude self-reported rows when enforcing', () => {
  it('weekly leaderboard asks only for server-authoritative rows', async () => {
    withMode('enforce');
    supabaseFetchMock.mockResolvedValueOnce([]);
    await respondLeaderboardWeekly('me', { json: () => undefined, status: () => ({ json: () => undefined }) } as never);
    const [path] = matchesPaths();
    expect(path).toContain('metadata->>roomMatchId=not.is.null');
  });

  it('rivals ask only for server-authoritative rows', async () => {
    withMode('enforce');
    supabaseFetchMock.mockResolvedValueOnce([]);
    await getAutoRivals('u1');
    expect(matchesPaths()[0]).toContain('metadata->>roomMatchId=not.is.null');
  });

  it('the filter is absent in observe mode', async () => {
    withMode('observe');
    supabaseFetchMock.mockResolvedValueOnce([]);
    await getAutoRivals('u1');
    expect(matchesPaths()[0]).not.toContain('roomMatchId');
  });
});

describe('the validated opponentType is the server\'s value', () => {
  it('metadata cannot override it, in observe or enforce', async () => {
    for (const mode of ['observe', 'enforce']) {
      withMode(mode);
      supabaseFetchMock.mockReset();
      supabaseFetchMock.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
      await recordUserMatch({
        authenticatedUserId: AUTH_USER, mode: 'online', opponentType: 'guest', winnerUserId: AUTH_USER, loserUserId: null,
        winnerScore: 1, loserScore: 0, moveCount: null, roomCode: 'ABC123',
        metadata: { opponentType: 'online', winnerSocketId: 'p1', loserSocketId: 'p2' },
      });
      const call = supabaseFetchMock.mock.calls.find(([path]) => String(path) === '/rest/v1/matches');
      const stored = (JSON.parse(String((call![1] as { body: string }).body)) as { metadata: Record<string, unknown> }).metadata;
      expect(stored.opponentType).toBe('guest');
    }
  });
});

describe('observe log is aggregated, never one line per request', () => {
  it('emits at most one summary per window however many self-reports are counted', () => {
    const t0 = 1_000_000;
    for (let i = 0; i < 500; i++) noteStrippedMetadata(['k1', 'k2'], t0 + i);
    expect(warnMock).not.toHaveBeenCalled();
    noteStrippedMetadata(['k3'], t0 + 5 * 60_000 + 1);
    expect(warnMock).toHaveBeenCalledTimes(1);
    const [fields] = warnMock.mock.calls[0] as [{ events: number; keys: number; keyNames: string[] }];
    expect(fields.events).toBe(501);
    expect(fields.keys).toBe(1001);
    expect(fields.keyNames.sort()).toEqual(['k1', 'k2', 'k3']);
  });

  it('a self-report with nothing outside the allowlist counts nothing', () => {
    noteStrippedMetadata([], 5);
    noteStrippedMetadata([], 5 + 10 * 60_000);
    expect(warnMock).not.toHaveBeenCalled();
  });

  it('validating the same input twice does not count twice (the log is the caller\'s, not the validator\'s)', async () => {
    withMode('observe');
    const { validateRecordUserMatchInput } = await import('./recordUserMatch');
    const input = {
      authenticatedUserId: AUTH_USER, mode: 'online' as const, opponentType: 'guest' as const,
      winnerUserId: AUTH_USER, loserUserId: null, winnerScore: 1, loserScore: 0, moveCount: null, roomCode: 'ABC123',
      metadata: { unlistedKey: 'v' },
    };
    validateRecordUserMatchInput(input);
    validateRecordUserMatchInput(input);
    noteStrippedMetadata([], 0);
    expect(warnMock).not.toHaveBeenCalled();
  });
});

describe('contract with other server writers (for example rated Fritz/Ghost authority)', () => {
  it('rows written by the game-over path carry the field the competitive filter requires', async () => {
    supabaseFetchMock.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
    await recordPublicOnlineMatch({ roomCode: 'ROOM1', roomMatchId: 'm-1', winnerUserId: 'w', loserUserId: 'l', winnerScore: 61, loserScore: 30 });
    const insert = supabaseFetchMock.mock.calls.find(([path]) => String(path) === '/rest/v1/matches');
    const metadata = (JSON.parse(String((insert![1] as { body: string }).body)) as { metadata: Record<string, unknown> }).metadata;
    withMode('enforce');
    const field = /metadata->>(\w+)=not\.is\.null/.exec(competitiveMatchFilter())?.[1];
    expect(field).toBeTruthy();
    expect(metadata[field!]).toBeTruthy();
  });
});

describe('every competitive surface applies the filter when enforcing', () => {
  const MARKER = 'metadata->>roomMatchId=not.is.null';

  it('per-mode leaderboard', async () => {
    withMode('enforce');
    supabaseFetchMock.mockResolvedValueOnce([]);
    const layer = (socialRouter as unknown as { stack: Array<{ route?: { path: string; stack: Array<{ handle: (req: unknown, res: unknown) => Promise<void> }> } }> }).stack
      .find((l) => l.route?.path === '/leaderboard/mode/:mode')!;
    const json = vi.fn();
    await layer.route!.stack[0]!.handle({ params: { mode: 'bot' }, headers: {}, query: {} }, { status: () => ({ json }), json });
    expect(matchesPaths()[0]).toContain(MARKER);
  });

  it('public profile: record and recent games', async () => {
    withMode('enforce');
    supabaseFetchMock.mockImplementation(async (path: string) => {
      if (path.startsWith('/rest/v1/profiles?username=')) return [{ id: 'target', username: 'target', ranked_games_played: 0 }];
      return [];
    });
    let handler!: (req: unknown, res: unknown) => Promise<void>;
    registerSocialProfileRoutes({ get: (_p: string, cb: typeof handler) => { handler = cb; } } as never);
    await handler({ params: { username: 'target' } }, { status: () => ({ json: vi.fn() }), json: vi.fn() });
    const paths = matchesPaths();
    expect(paths.length).toBe(2);
    for (const path of paths) expect(path).toContain(MARKER);
  });

  it('streak beside the rating', async () => {
    withMode('enforce');
    const routes = new Map<string, (req: unknown, res: unknown) => Promise<void>>();
    const fetchMock = vi.fn(async (path: string) => (path.startsWith('/rest/v1/profiles?id=') ? [{ id: AUTH_USER }] : []));
    registerRankingRoutes(
      { get: (p: string, h: never) => routes.set(p, h), post: () => undefined } as never,
      {
        supabaseFetch: fetchMock as unknown as RankingRouteDeps['supabaseFetch'],
        getAuthenticatedUserId: vi.fn(), isAdminSecret: () => false, getLeaderboard: async () => [], processRatingPeriod: async () => null,
        computeOnlineCurrentWinStreak: () => 0, isFritzId: () => false, DEFAULT_RATING: 1500, DEFAULT_RD: 350,
      } as RankingRouteDeps,
    );
    const res = { status: () => res, json: vi.fn(), setHeader: () => res, set: () => res };
    await routes.get('/api/ranking/profile/:userId')!({ headers: {}, params: { userId: AUTH_USER }, query: {} }, res);
    const matchesCalls = fetchMock.mock.calls.map((c) => String(c[0])).filter((p) => p.startsWith('/rest/v1/matches'));
    expect(matchesCalls.length).toBe(1);
    expect(matchesCalls[0]).toContain(MARKER);
  });
});

describe('structural guard: every reader of matches is trust-aware', () => {
  const serverRoot = join(__dirname, '..', '..');
  const repoRoot = join(serverRoot, '..');

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      if (name === 'node_modules' || name === 'dist' || name === '.build') continue;
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (/\.(ts|tsx|mjs|js|sh)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(full);
    }
    return out;
  }

  /** Lines (1-based) that name the matches REST path, outside comments. */
  function matchesQueryLines(lines: string[]): number[] {
    return lines.flatMap((line, i) => (line.includes('/rest/v1/matches') && !/^\s*(\/\/|\*|\/\*)/.test(line) ? [i] : []));
  }

  // Line-anchored: each query line needs the filter within its statement (the next 6 lines) or an exemption comment in the 3 lines
  // above it (or on it). A file-level mention does not count.
  it('every matches query in server code and server scripts applies the filter or carries its own exemption', () => {
    const offenders: string[] = [];
    for (const dir of [join(serverRoot, 'src'), join(serverRoot, 'scripts')]) {
      for (const f of walk(dir)) {
        const lines = readFileSync(f, 'utf8').split('\n');
        for (const i of matchesQueryLines(lines)) {
          const filtered = lines.slice(i, i + 7).some((l) => l.includes('competitiveMatchFilter()'));
          const exempt = lines.slice(Math.max(0, i - 3), i + 1).some((l) => l.includes('matches-trust-exempt'));
          if (!filtered && !exempt) offenders.push(`${relative(serverRoot, f)}:${i + 1}`);
        }
      }
    }
    expect(offenders).toEqual([]);
  });

  it('per file, queries do not outnumber filter applications plus exemptions', () => {
    const offenders = [...walk(join(serverRoot, 'src')), ...walk(join(serverRoot, 'scripts'))]
      .map((f) => ({ rel: relative(serverRoot, f), lines: readFileSync(f, 'utf8').split('\n') }))
      .filter(({ lines }) => matchesQueryLines(lines).length > 0)
      .filter(({ lines }) => {
        const n = matchesQueryLines(lines).length;
        const covered = lines.filter((l) => l.includes('competitiveMatchFilter()') || l.includes('matches-trust-exempt')).length;
        return n > covered;
      })
      .map(({ rel }) => rel);
    expect(offenders).toEqual([]);
  });

  it('browser and script access to matches is limited to the known own-history read', () => {
    const roots = [join(repoRoot, 'client', 'src'), join(repoRoot, 'scripts')];
    const hits = roots
      .flatMap((r) => walk(r))
      .filter((f) => /from\(\s*['"]matches['"]\s*\)|rest\/v1\/matches/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(repoRoot, f).replace(/\\/g, '/'));
    expect(hits).toEqual(['client/src/stats/statsApi.ts']);
  });
});
