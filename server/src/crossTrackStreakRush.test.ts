import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Cross-track integration fixture (Rush invalidated-run recovery x shared
 * streak rule x Home Fritz eligibility). A tiny in-memory PostgREST fake sits
 * behind supabaseFetch and honours the `status=eq.` / `run_date=` filters the
 * real store queries send, so the REAL store functions decide what counts.
 */
vi.mock('./supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

import { supabaseFetch } from './supabaseUtils';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from './homeDailySummary';
import {
  listCompletedPuzzleRushDatesForUser,
  listDailyFritzHomeDatesForUser,
} from './http/stores/homeCompletionDates';
import { getDailyFritzStreak } from './http/stores/dailyFritzStore';
import { listPuzzleRushDayResultsForUser } from './http/stores/puzzleStatsStore';
import { getOfficialRushRunStatusForDate } from './http/stores/puzzleRushStore';
import { buildPuzzleStatsSummary } from './puzzleRush/puzzleStatsSummary';
import { shiftDateKey } from './shared/pacificDate';

const TODAY = '2026-09-10';
const d = (n: number) => shiftDateKey(TODAY, n - 5); // d(5) === TODAY
const NOW = new Date(`${TODAY}T18:00:00Z`);

type RushRow = { run_date: string; status: 'completed' | 'invalidated' | 'in_progress'; is_official: boolean; total_score: number };
type FritzRow = { run_date: string; status: string; verification_status: string; unverified_hands: unknown };

let rush: RushRow[] = [];
let fritzRows: FritzRow[] = [];

const rushRun = (n: number, status: RushRow['status'], is_official: boolean): RushRow => ({
  run_date: d(n),
  status,
  is_official,
  total_score: 5,
});
const fritz = (n: number, verification_status = 'verified'): FritzRow => ({
  run_date: d(n),
  status: 'completed',
  verification_status,
  unverified_hands: null,
});

function param(path: string, key: string): string | null {
  const m = new RegExp(`[?&]${key}=([^&]*)`).exec(path);
  return m ? decodeURIComponent(m[1]) : null;
}

beforeEach(() => {
  rush = [];
  fritzRows = [];
  vi.mocked(supabaseFetch).mockReset();
  vi.mocked(supabaseFetch).mockImplementation((async (path: string) => {
    if (path.includes('/rush_runs?')) {
      let rows = rush.slice();
      const st = param(path, 'status');
      if (st?.startsWith('eq.')) rows = rows.filter((r) => r.status === st.slice(3));
      const off = param(path, 'is_official');
      if (off === 'is.true') rows = rows.filter((r) => r.is_official);
      const rd = param(path, 'run_date');
      if (rd?.startsWith('eq.')) rows = rows.filter((r) => r.run_date === rd.slice(3));
      rows.sort((a, b) => (a.run_date < b.run_date ? 1 : -1));
      const offset = Number(param(path, 'offset') ?? 0);
      const limit = Number(param(path, 'limit') ?? 1000);
      return rows.slice(offset, offset + limit);
    }
    if (path.includes('/daily_fritz_attempts?')) {
      let rows = fritzRows.slice();
      const st = param(path, 'status');
      if (st?.startsWith('eq.')) rows = rows.filter((r) => r.status === st.slice(3));
      const gte = param(path, 'run_date');
      if (gte?.startsWith('gte.')) rows = rows.filter((r) => r.run_date >= gte.slice(4));
      return rows;
    }
    return [];
  }) as unknown as typeof supabaseFetch);
});

async function surfaces() {
  const f = await listDailyFritzHomeDatesForUser('u', TODAY);
  // Same wiring as the Home route: Rush paging is told about the other sources' streak-counted days.
  const rushDays = await listCompletedPuzzleRushDatesForUser('u', { today: TODAY, extraDays: async () => f.streakEligible });
  const home = buildHomeDailySummary(TODAY, createHomeDailyCompletionMap(f.played, rushDays, f.streakEligible), NOW);
  const hub = await getDailyFritzStreak('u', TODAY);
  const stats = buildPuzzleStatsSummary({
    todayDateKey: TODAY,
    rushDays: await listPuzzleRushDayResultsForUser('u'),
    legacyDays: [],
  });
  return { home, hub, stats };
}

describe('single-mode parity (Home vs Fritz hub vs /stats)', () => {
  const cases: Array<[string, number[]]> = [
    ['today done', [5, 4, 3]],
    ['today open, yesterday done', [4, 3, 2]],
    ['yesterday missed', [3, 2]],
    ['gap', [5, 4, 2, 1]],
  ];
  for (const [name, days] of cases) {
    it(`Fritz-only: ${name}`, async () => {
      fritzRows = days.map((n) => fritz(n));
      const { home, hub } = await surfaces();
      expect(home.currentStreakCount).toBe(hub);
    });
    it(`Rush-only: ${name}`, async () => {
      rush = days.map((n) => rushRun(n, 'completed', true));
      const { home, stats } = await surfaces();
      expect(home.currentStreakCount).toBe(stats.currentStreak);
    });
  }
});

describe('invalidated official Rush run', () => {
  it('contributes nothing on its own day to Home or /stats', async () => {
    rush = [rushRun(5, 'invalidated', true), rushRun(4, 'completed', true), rushRun(3, 'completed', true)];
    const { home, stats } = await surfaces();
    expect(home.currentStreakCount).toBe(2); // anchors on yesterday; today open
    expect(stats.currentStreak).toBe(2);
    expect(home.todayComplete).toBe(false);
    expect(await getOfficialRushRunStatusForDate('u', TODAY)).toBe('invalidated');
  });

  it('a mid-streak invalidated-only day breaks the streak everywhere', async () => {
    rush = [rushRun(5, 'completed', true), rushRun(4, 'invalidated', true), rushRun(3, 'completed', true)];
    const { home, stats } = await surfaces();
    expect(home.currentStreakCount).toBe(1);
    expect(stats.currentStreak).toBe(1);
  });

  it('a later COMPLETED unofficial run the same day counts (streak counts any completed run, is_official is leaderboard-only)', async () => {
    rush = [
      rushRun(5, 'invalidated', true),
      rushRun(5, 'completed', false),
      rushRun(4, 'completed', true),
    ];
    const { home, stats } = await surfaces();
    expect(home.currentStreakCount).toBe(2);
    expect(home.todayComplete).toBe(true);
    expect(stats.currentStreak).toBe(2);
    // the official slot is still burned for today
    expect(await getOfficialRushRunStatusForDate('u', TODAY)).toBe('invalidated');
  });

  it('an invalidated Rush day does not interfere with a verified Fritz day (Fritz alone keeps the streak)', async () => {
    rush = [rushRun(5, 'invalidated', true)];
    fritzRows = [fritz(5), fritz(4)];
    const { home, hub } = await surfaces();
    expect(home.currentStreakCount).toBe(2);
    expect(hub).toBe(2);
  });
});

describe('rejected Fritz run today', () => {
  it('preserves yesterday-anchored streak on Home and the Fritz hub, and keeps today open', async () => {
    fritzRows = [fritz(5, 'rejected'), fritz(4), fritz(3)];
    const { home, hub } = await surfaces();
    expect(hub).toBe(2);
    expect(home.currentStreakCount).toBe(2);
    expect(home.todayComplete).toBe(false);
    const today = home.week.find((w) => w.isToday)!;
    expect(today.fritzCompleted).toBe(true); // played semantics preserved in the strip
    expect(today.complete).toBe(false);
  });

  it('a Rush completion today still lights today when Fritz is rejected', async () => {
    fritzRows = [fritz(5, 'rejected'), fritz(4)];
    rush = [rushRun(5, 'completed', true)];
    const { home, hub, stats } = await surfaces();
    expect(home.todayComplete).toBe(true);
    expect(home.currentStreakCount).toBe(2); // Rush today + Fritz yesterday
    expect(hub).toBe(1); // Fritz-only hub: rejected today ignored, yesterday anchors
    expect(stats.currentStreak).toBe(1); // Rush-only
  });
});

describe('week[].complete = COUNTED toward the streak, on every day (final owner decision)', () => {
  it('a rejected PAST Fritz day is played (fritzCompleted) but not complete; verified days are complete', async () => {
    fritzRows = [fritz(5), fritz(4, 'rejected'), fritz(3)];
    const { home } = await surfaces();
    const day = (n: number) => home.week.find((w) => w.dateKey === d(n))!;
    expect(day(4).fritzCompleted).toBe(true);
    expect(day(4).complete).toBe(false);
    expect(day(3).complete).toBe(true);
    expect(day(5).complete).toBe(true);
    expect(home.currentStreakCount).toBe(1);
    expect(home.weeklyCompletedCount).toBe(home.week.filter((w) => w.complete).length);
  });

  it('unverified-hands Fritz day: played, not counted', async () => {
    fritzRows = [{ ...fritz(4), unverified_hands: [{ game_number: 1, hand_index: 2 }] }, fritz(3)];
    const { home } = await surfaces();
    const day = home.week.find((w) => w.dateKey === d(4))!;
    expect(day.fritzCompleted).toBe(true);
    expect(day.complete).toBe(false);
    expect(home.currentStreakCount).toBe(0);
  });

  it('legacy_unverified counts', async () => {
    fritzRows = [fritz(5, 'legacy_unverified'), fritz(4, 'legacy_unverified')];
    const { home, hub } = await surfaces();
    expect(home.week.find((w) => w.dateKey === d(4))!.complete).toBe(true);
    expect(home.todayComplete).toBe(true);
    expect(home.currentStreakCount).toBe(2);
    expect(hub).toBe(2);
  });

  it('a Rush day is complete even when a rejected Fritz run shares the day', async () => {
    fritzRows = [fritz(4, 'rejected')];
    rush = [rushRun(4, 'completed', true)];
    const { home } = await surfaces();
    const day = home.week.find((w) => w.dateKey === d(4))!;
    expect(day.fritzCompleted).toBe(true);
    expect(day.puzzleCompleted).toBe(true);
    expect(day.complete).toBe(true);
  });
});

describe('Home Rush paging past the 1000-row page (the undercount fix, at Home level)', () => {
  // Rush: key0..2 and key5..12 heavy (250 runs/day, ~2750 rows = 3 pages). Fritz (verified) bridges key3, key4.
  // True union streak = 13 days. Stopping at the first Rush gap/7-day cover (Rush-only rule) undercounts.
  const heavy = (n: number) => Array.from({ length: 250 }, () => rushRun(n, 'completed', false));
  it('counts the whole union streak when Rush spans several pages and Fritz bridges a gap', async () => {
    rush = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((k) => heavy(5 - k));
    fritzRows = [fritz(5 - 3), fritz(5 - 4)];
    const { home } = await surfaces();
    expect(home.currentStreakCount).toBe(13);
    const rushRequests = vi.mocked(supabaseFetch).mock.calls.filter((c) => String(c[0]).includes('/rush_runs?')).length;
    expect(rushRequests).toBeGreaterThanOrEqual(3);
  });

  it('the Rush-only stop rule (no extraDays) would have undercounted this account', async () => {
    rush = [0, 1, 2, 5, 6, 7, 8, 9, 10, 11, 12].flatMap((k) => heavy(5 - k));
    fritzRows = [fritz(5 - 3), fritz(5 - 4)];
    const f = await listDailyFritzHomeDatesForUser('u', TODAY);
    const rushOnly = await listCompletedPuzzleRushDatesForUser('u');
    const home = buildHomeDailySummary(TODAY, createHomeDailyCompletionMap(f.played, rushOnly, f.streakEligible), NOW);
    expect(home.currentStreakCount).toBeLessThan(13);
  });
});

describe('fixture shared with client/src/home/homeCrossTrack.test.tsx', () => {
  // Keep this in lockstep with FIXTURE_WEEK in the client test: the client renders exactly what this server rule produces.
  it('rejected Fritz 3 days ago, verified 2 and 1 days ago, rejected Fritz + completed Rush today', async () => {
    fritzRows = [fritz(2, 'rejected'), fritz(3), fritz(4), fritz(5, 'rejected')];
    rush = [rushRun(5, 'completed', true)];
    const { home } = await surfaces();
    expect(home.currentStreakCount).toBe(3);
    const shape = [2, 3, 4, 5].map((n) => {
      const w = home.week.find((x) => x.dateKey === d(n))!;
      return [w.fritzCompleted, w.puzzleCompleted, w.complete];
    });
    expect(shape).toEqual([
      [true, false, false], // played, not counted -> hollow dot on Home
      [true, false, true],
      [true, false, true],
      [true, true, true],
    ]);
  });
});
