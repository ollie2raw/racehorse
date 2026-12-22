/** Warm-up (newcomer ramp) sets count as completed sets but never appear on the ranked board. */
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

import {
  buildDailyFritzLeaderboardWithVersion,
  invalidateDailyFritzLeaderboard,
  isDailyFritzAttemptLeaderboardEligible,
} from './dailyFritzStore';
import { resetCircuitBreaker } from '../../supabaseUtils';

const RUN_DATE = '2026-12-22';
const at = '2026-12-22T18:00:00.000Z';
const game = (n: number, p: number, f: number) => ({ gameNumber: n, seed: `s${n}`, playerWon: p > f, playerScore: p, fritzScore: f, pointDiff: p - f, completedAt: at });
const uid = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

function row(i: number, challengeId: string) {
  const games = [game(1, 60, 30), game(2, 61, 20)];
  return {
    id: `a${i}`, run_date: RUN_DATE, user_id: uid(i), status: 'completed', current_hand_index: 6, current_game_number: 1, revision: 4,
    challenge_id: challengeId, challenge_contract_version: 1, generation_version: 1, game_rules_version: 1, transcript_protocol_version: 2,
    fritz_policy_version: 1, ranking_version: 2, authority_schema_version: 1, started_at: at, completed_at: at,
    verified_match_id: `m${i}`, completion_hash: 'h',
    result: { verification_status: 'verified', verification_protocol_version: 2, version: 2, format: 'best_of_3', games,
      playerGamesWon: 2, fritzGamesWon: 0, setWinner: 'player' },
    final_score: 2, opponent_score: 0, point_diff: 71, won: true, moves_used: 30, hands_played: 6,
  };
}

beforeEach(() => {
  resetCircuitBreaker();
  mockFetch.mockReset();
  invalidateDailyFritzLeaderboard(RUN_DATE);
});

describe('Daily Fritz leaderboard and the newcomer warm-up set', () => {
  it('excludes newcomer-variant attempts from the ranked board and ranks the rest as before', async () => {
    const rows = [
      row(1, 'daily-fritz:2026-12-22:r2:s1'),
      row(2, 'daily-fritz:2026-12-22:r2:s1:newcomer'),
      row(3, 'daily-fritz:2026-12-22:r2:s1'),
    ];
    mockFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      let out: unknown = [];
      if (u.includes('/rest/v1/daily_fritz_attempts')) out = rows;
      else if (u.includes('/rest/v1/profiles') && !u.includes('is_guest=eq.true')) out = rows.map((r) => ({ id: r.user_id, username: `n${r.id}` }));
      return { ok: true, status: 200, text: async () => JSON.stringify(out), json: async () => out } as unknown as Response;
    });
    const { rows: board } = await buildDailyFritzLeaderboardWithVersion(RUN_DATE);
    expect(board.map((entry) => entry.userId).sort()).toEqual([uid(1), uid(3)]);
    expect(board.map((entry) => entry.rank).sort()).toEqual([1, 2]);
  });

  it('keeps the eligibility predicate unchanged for ordinary attempts and rejects only the newcomer variant', () => {
    const base = { status: 'completed' as const, result: { verification_protocol_version: 2, verification_status: 'verified', authority: { version: 1, hands: [], games: [] } } };
    expect(isDailyFritzAttemptLeaderboardEligible({ ...base, challengeId: 'daily-fritz:2026-12-22:r2:s1' })).toBe(true);
    expect(isDailyFritzAttemptLeaderboardEligible({ ...base, challengeId: null })).toBe(true);
    expect(isDailyFritzAttemptLeaderboardEligible({ ...base, challengeId: 'daily-fritz:2026-12-22:r2:s1:newcomer' })).toBe(false);
  });
});
