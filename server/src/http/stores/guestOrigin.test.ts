import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildDailyPuzzleRushLeaderboard, buildPuzzleRushLeaderboard, findPersonalBestRun } from '../../puzzleRush/leaderboard';
import { normalizeRushRun, type RushRunRow } from '../../puzzleRush/types';
import { supabaseFetch } from '../../supabaseUtils';
import {
  countCompletedDailyFritzSetsForUser,
  countVerifiedDailyFritzSetDaysForUser,
  getDailyFritzStreak,
  isDailyFritzAttemptLeaderboardEligible,
  isDailyFritzAttemptStreakEligible,
  listDailyFritzAttemptsForDate,
  listDailyFritzAttemptsForUser,
} from './dailyFritzStore';
import { listCompletedPuzzleRushDatesForUser, listDailyFritzHomeDatesForUser } from './homeCompletionDates';
import {
  fetchRankedRushLeaderboard,
  getLatestGuestRushRun,
  hasOfficialRushRunForDate,
  getOfficialRushRunStatusForDate,
  listCompletedRushRuns,
  listCompletedRushRunsForUser,
  listOfficialRushRunsForDate,
  resetRankedRushLeaderboardCooldown,
} from './puzzleRushStore';

vi.mock('../../supabaseUtils', () => ({ supabaseFetch: vi.fn() }));
const today = '2027-01-01';
const row = (id: string, user: string, guest: boolean) => ({
  id, user_id: user, guest_origin: guest, status: 'completed', run_date: today, total_score: guest ? 900 : 100,
  is_official: true, verification_status: 'verified', result: { verification_status: 'verified', verification_protocol_version: 2 },
});

// Simulate PostgREST filtering before pagination. A profile conversion changes the
// account, never the stored origin. Even an old official bit cannot promote it.
describe('guest-origin result isolation', () => {
  afterEach(() => { vi.unstubAllEnvs(); });

  beforeEach(() => {
    vi.stubEnv('DAILY_FRITZ_MEMORY_STORE', 'false');
    resetRankedRushLeaderboardCooldown();
    vi.mocked(supabaseFetch).mockReset();
  });

  it('keeps guest history private before and after conversion and admits new member runs', async () => {
    const rows = [row('trial', 'me', true)];
    vi.mocked(supabaseFetch).mockImplementation(async (path) => {
      const q = new URL(path, 'https://test.invalid').searchParams;
      return rows.filter((r) =>
        (!q.has('user_id') || q.get('user_id') === 'eq.' + r.user_id) &&
        (!q.has('guest_origin') || q.get('guest_origin') === 'eq.' + r.guest_origin),
      ).slice(0, Number(q.get('limit') ?? rows.length));
    });
    for (const member of [false, true]) {
      if (member) rows.push(row('member', 'me', false));
      const ids = member ? ['member'] : [];
      const days = member ? [today] : [];
      expect(await listDailyFritzAttemptsForUser('me')).toContainEqual(expect.objectContaining({ id: 'trial', guestOrigin: true }));
      expect(await getLatestGuestRushRun('me')).toEqual({ runDate: today, totalScore: 900 });
      expect(await getLatestGuestRushRun('other')).toBeNull();
      expect(await hasOfficialRushRunForDate('me', today)).toBe(member);
      expect(await getOfficialRushRunStatusForDate('me', today)).toBe(member ? 'completed' : 'none');
      expect((await listDailyFritzAttemptsForDate(today)).map(r => r.id)).toEqual(ids);
      expect(await getDailyFritzStreak('me', today)).toBe(days.length);
      expect((await listDailyFritzHomeDatesForUser('me', today)).streakEligible).toEqual(days);
      expect(await countCompletedDailyFritzSetsForUser('me')).toBe(days.length);
      expect(await countVerifiedDailyFritzSetDaysForUser('me')).toBe(days.length);
      expect(await listCompletedPuzzleRushDatesForUser('me')).toEqual(days);
      expect((await listCompletedRushRunsForUser('me', 1)).map(r => r.id)).toEqual(ids);
    }
  });

  it('also rejects private results fed directly to the ranking functions', () => {
    const guest = normalizeRushRun(row('guest', 'me', true) as RushRunRow);
    const member = normalizeRushRun(row('member', 'me', false) as RushRunRow);
    expect(guest.isOfficial).toBe(false);
    const runs = [{ ...guest, isOfficial: true }, member];
    expect(findPersonalBestRun(runs, 'me')?.id).toBe('member');
    expect(buildPuzzleRushLeaderboard(runs).map(r => r.runId)).toEqual(['member']);
    expect(buildDailyPuzzleRushLeaderboard(runs).map(r => r.runId)).toEqual(['member']);
    const attempt = { status: 'completed' as const, guestOrigin: true, result: row('trial', 'me', true).result };
    expect(isDailyFritzAttemptStreakEligible(attempt)).toBe(false);
    expect(isDailyFritzAttemptLeaderboardEligible(attempt)).toBe(false);
  });

  it('repeated guest sessions cannot crowd a member out of either board', async () => {
    const rows = Array.from({ length: 100 }, (_, i) => row('trial-' + i, 'guest-' + i, true));
    rows.push(row('real', 'account', false));
    vi.mocked(supabaseFetch).mockImplementation(async (path) => {
      const q = new URL(path, 'https://test.invalid').searchParams;
      return rows.filter(r => !q.has('guest_origin') || q.get('guest_origin') === 'eq.' + r.guest_origin)
        .slice(0, Number(q.get('limit') ?? rows.length));
    });
    expect((await listCompletedRushRuns(1, 1)).map(r => r.id)).toEqual(['real']);
    expect((await listOfficialRushRunsForDate(today, 1)).map(r => r.id)).toEqual(['real']);
    expect((await listDailyFritzAttemptsForDate(today)).map(r => r.id)).toEqual(['real']);
  });

  it('rejects old ranking functions that do not attest origin filtering', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue({ rows: [], totalPlayers: 100, self: null });
    expect(await fetchRankedRushLeaderboard({ userId: 'me', offset: 0, limit: 1 })).toBeNull();
  });
});
