/**
 * The leaderboard builder, end to end through the (mocked) database: a day is ranked with the ranking version its attempts pinned.
 * The same three sets (2026-12-20's board) come out nonniee, hafnerjan, oliver on a version 1 day and oliver, nonniee, hafnerjan on a version 2 day;
 * rows with no pinned version (older rows) keep version 1.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);
vi.mock('../../config', () => ({
  config: { supabaseUrl: 'https://test.supabase.co', supabasePoolerUrl: null, supabaseServiceKey: 'test-key' },
}));
vi.mock('@sentry/node', () => ({
  startSpan: vi.fn((_o: unknown, fn: () => unknown) => fn()),
  withScope: vi.fn((fn: (scope: unknown) => void) => fn({ setTag: vi.fn(), setContext: vi.fn() })),
  captureException: vi.fn(),
}));

import { buildDailyFritzLeaderboardWithVersion, invalidateDailyFritzLeaderboard } from '../stores/dailyFritzStore';
import { resetCircuitBreaker } from '../../supabaseUtils';

const RUN_DATE = '2026-12-20';
const at = '2026-12-20T18:00:00.000Z';
const game = (n: number, p: number, f: number) => ({ gameNumber: n, seed: `s${n}`, playerWon: p > f, playerScore: p, fritzScore: f, pointDiff: p - f, completedAt: at });

function row(
  id: string,
  games: ReturnType<typeof game>[],
  won: boolean,
  finalScore: number,
  opponentScore: number,
  rankingVersion: number | null,
  skunkGameNumber?: number,
) {
  const total = games.reduce((sum, g) => sum + g.pointDiff, 0);
  return {
    id, run_date: RUN_DATE, user_id: `user-${id}`, status: 'completed', current_hand_index: 6, current_game_number: 1, revision: 4,
    challenge_id: 'challenge-1', challenge_contract_version: 1, generation_version: 1, game_rules_version: 1, transcript_protocol_version: 2,
    fritz_policy_version: 1, ranking_version: rankingVersion, authority_schema_version: 1, started_at: at, completed_at: at,
    verified_match_id: `match-${id}`, completion_hash: 'hash',
    result: {
      verification_status: 'verified', verification_protocol_version: 2, version: 2, format: 'best_of_3', games,
      playerGamesWon: finalScore, fritzGamesWon: opponentScore, setWinner: won ? 'player' : 'fritz',
      ...(skunkGameNumber ? { hasSkunk: true, skunkBy: 'player', skunkGameNumber, instantSkunk: false } : {}),
    },
    final_score: finalScore, opponent_score: opponentScore, point_diff: total, won, moves_used: 30, hands_played: 6,
  };
}

function serve(rankingVersion: number | null) {
  const rows = [
    row('oliver', [game(1, 75, 32), game(2, 61, 35)], true, 2, 0, rankingVersion),
    row('hafnerjan', [game(1, 60, 40), game(2, 32, 60), game(3, 60, 1)], true, 2, 1, rankingVersion, 3),
    row('nonniee', [game(1, 19, 60), game(2, 60, 2)], true, 1, 1, rankingVersion, 2),
  ];
  mockFetch.mockImplementation(async (url: string) => {
    const body = String(url).includes('/rest/v1/daily_fritz_attempts')
      ? rows
      : String(url).includes('is_guest=eq.true')
        ? []
        : rows.map((r) => ({ id: r.user_id, username: r.user_id.replace('user-', '') }));
    return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body } as unknown as Response;
  });
}

beforeEach(() => {
  resetCircuitBreaker();
  mockFetch.mockReset();
  invalidateDailyFritzLeaderboard(RUN_DATE);
});

describe('the non-transactional path (rows carry no ranking_version column at all)', () => {
  const LATER_DATE = '2026-12-23';

  function serveWithoutColumn(runDate: string) {
    const rows = [
      row('oliver', [game(1, 75, 32), game(2, 61, 35)], true, 2, 0, null),
      row('hafnerjan', [game(1, 60, 40), game(2, 32, 60), game(3, 60, 1)], true, 2, 1, null, 3),
      row('nonniee', [game(1, 19, 60), game(2, 60, 2)], true, 1, 1, null, 2),
    ].map((r) => {
      const { ranking_version: _dropped, ...rest } = r;
      return { ...rest, run_date: runDate };
    });
    mockFetch.mockImplementation(async (url: string) => {
      const body = String(url).includes('/rest/v1/daily_fritz_attempts')
        ? rows
        : String(url).includes('is_guest=eq.true') ? [] : rows.map((r) => ({ id: r.user_id, username: r.user_id.replace('user-', '') }));
      return { ok: true, status: 200, text: async () => JSON.stringify(body), json: async () => body } as unknown as Response;
    });
  }

  it('a day on or after the first v2 run date is ranked with version 2 even though nothing was pinned', async () => {
    invalidateDailyFritzLeaderboard(LATER_DATE);
    serveWithoutColumn(LATER_DATE);
    const { rows, rankingVersion } = await buildDailyFritzLeaderboardWithVersion(LATER_DATE);
    expect(rankingVersion).toBe(2);
    expect(rows.map((r) => r.username)).toEqual(['oliver', 'nonniee', 'hafnerjan']);
  });

  it('an earlier unpinned day keeps version 1', async () => {
    invalidateDailyFritzLeaderboard('2026-12-21');
    serveWithoutColumn('2026-12-21');
    const { rows, rankingVersion } = await buildDailyFritzLeaderboardWithVersion('2026-12-21');
    expect(rankingVersion).toBe(1);
    expect(rows.map((r) => r.username)).toEqual(['nonniee', 'hafnerjan', 'oliver']);
  });
});

describe('buildDailyFritzLeaderboardWithVersion', () => {
  it('a day whose attempts pinned version 2 is ranked fewest games lost first', async () => {
    serve(2);
    const { rows, rankingVersion } = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    expect(rankingVersion).toBe(2);
    expect(rows.map((r) => r.username)).toEqual(['oliver', 'nonniee', 'hafnerjan']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3]);
  });

  it('a day whose attempts pinned version 1 keeps the skunk-first order', async () => {
    serve(1);
    const { rows, rankingVersion } = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    expect(rankingVersion).toBe(1);
    expect(rows.map((r) => r.username)).toEqual(['nonniee', 'hafnerjan', 'oliver']);
  });

  it('older rows with no pinned version keep version 1', async () => {
    serve(null);
    const { rows, rankingVersion } = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    expect(rankingVersion).toBe(1);
    expect(rows.map((r) => r.username)).toEqual(['nonniee', 'hafnerjan', 'oliver']);
  });

  it('the cached board keeps its version', async () => {
    serve(2);
    await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    const calls = mockFetch.mock.calls.length;
    const again = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    expect(mockFetch.mock.calls.length).toBe(calls);
    expect(again.rankingVersion).toBe(2);
    expect(again.rows[0].username).toBe('oliver');
  });
});
