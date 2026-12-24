import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const supabaseFetchMock = vi.hoisted(() => vi.fn());
vi.mock('../supabaseUtils', () => ({ supabaseFetch: supabaseFetchMock }));

import { recordUserMatch } from './recordUserMatch';
import { getAutoRivals } from '../social/rivalService';
import { invalidateWeeklyLeaderboard, respondLeaderboardWeekly } from '../social/socialLeaderboard';
import { competitiveMatchFilter, matchesTrustMode, sanitizeSelfReportedMetadata } from './matchTrust';

const AUTH_USER = '11111111-1111-4111-8111-111111111111';

function withMode(mode: string | undefined) {
  if (mode === undefined) delete process.env.MATCHES_TRUST_MODE;
  else process.env.MATCHES_TRUST_MODE = mode;
}

afterEach(() => withMode(undefined));
beforeEach(() => {
  supabaseFetchMock.mockReset();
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
      roomMatchId: 'x',
      trust_tier: 'server_authoritative',
      extra: { deep: true },
    });
    expect(clean).toEqual({ opponentType: 'guest', roomCode: 'ABC123', winnerSocketId: 'p1', loserSocketId: 'p2' });
    expect(stripped.sort()).toEqual(['extra', 'roomMatchId', 'trust_tier']);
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

describe('recordUserMatch: a self-report cannot carry server-reserved metadata', () => {
  function forgedInput() {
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
      metadata: { winnerSocketId: 'p1', loserSocketId: 'p2', roomMatchId: 'forged', trust_tier: 'server_authoritative', note: 'x' },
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
    const result = await recordUserMatch(forgedInput());
    expect(result.ok).toBe(true);
    const metadata = insertedMetadata();
    expect(metadata).not.toHaveProperty('roomMatchId');
    expect(metadata).not.toHaveProperty('trust_tier');
    expect(metadata).not.toHaveProperty('note');
    expect(metadata).toMatchObject({ opponentType: 'guest', winnerSocketId: 'p1', loserSocketId: 'p2' });
  });

  it('observe (the default): the row is unchanged, so the rollout can measure first', async () => {
    withMode('observe');
    supabaseFetchMock.mockResolvedValueOnce([]).mockResolvedValueOnce(undefined);
    await recordUserMatch(forgedInput());
    expect(insertedMetadata()).toHaveProperty('roomMatchId', 'forged');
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

describe('structural guard: every matches reader is trust-aware', () => {
  // Writers and idempotency probes in these files are deliberately unfiltered.
  const EXEMPT = new Set([
    'stats/recordUserMatch.ts',
    'stats/recordPublicMatch.ts',
    'stats/matchTrust.ts',
    'multiplayer/terminalCompletionTestKit.ts',
    'multiplayer/mpSideEffectStore.testkit.ts',
  ]);

  function walk(dir: string, out: string[] = []): string[] {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      if (statSync(full).isDirectory()) walk(full, out);
      else if (name.endsWith('.ts') && !/\.test\.ts$/.test(name)) out.push(full);
    }
    return out;
  }

  it('each server file that queries /rest/v1/matches applies competitiveMatchFilter', () => {
    const root = join(__dirname, '..');
    const offenders = walk(root)
      .map((f) => ({ rel: relative(root, f).replace(/\\/g, '/'), src: readFileSync(f, 'utf8') }))
      .filter(({ rel, src }) => !EXEMPT.has(rel) && src.includes('/rest/v1/matches'))
      .filter(({ src }) => !src.includes('competitiveMatchFilter('))
      .map(({ rel }) => rel);
    expect(offenders).toEqual([]);
  });
});
