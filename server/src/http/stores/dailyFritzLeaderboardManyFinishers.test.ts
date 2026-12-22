/**
 * A busy day through the leaderboard builder: 400 completed attempts. Profile lookups for the names must stay under a safe URL length,
 * and every row must come back with its real name.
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

import { buildDailyFritzLeaderboardWithVersion, invalidateDailyFritzLeaderboard } from './dailyFritzStore';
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


const N = 400;
const uid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

beforeEach(() => {
  resetCircuitBreaker();
  mockFetch.mockReset();
  invalidateDailyFritzLeaderboard(RUN_DATE);
});

describe('buildDailyFritzLeaderboardWithVersion with many finishers', () => {
  it('keeps every profile request URL short and names all 400 rows', async () => {
    const rows = Array.from({ length: N }, (_, i) => {
      const r = row(String(i), [game(1, 60, 30), game(2, 61, 20)], true, 2, 0, 2);
      return { ...r, user_id: uid(i + 1) };
    });
    const profileUrls: string[] = [];
    mockFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      let out: unknown;
      if (u.includes('/rest/v1/daily_fritz_attempts')) out = rows;
      else if (u.includes('/rest/v1/profiles')) {
        profileUrls.push(u);
        const ids = (/in\.\((.*?)\)(?:&|$)/.exec(decodeURIComponent(u))?.[1] ?? '').split(',').map((s) => s.replace(/"/g, ''));
        out = u.includes('is_guest=eq.true') ? [] : ids.map((id) => ({ id, username: `name_${id.slice(-4)}` }));
      } else out = [];
      return { ok: true, status: 200, text: async () => JSON.stringify(out), json: async () => out } as unknown as Response;
    });

    const { rows: board } = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);

    expect(board).toHaveLength(N);
    for (const entry of board) expect(entry.username).toBe(`name_${entry.userId.slice(-4)}`);
    expect(profileUrls.length).toBeGreaterThan(0);
    for (const url of profileUrls) expect(url.length).toBeLessThan(8_000);
  });
});
