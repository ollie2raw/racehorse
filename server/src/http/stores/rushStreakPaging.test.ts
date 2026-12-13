import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ supabaseFetch: vi.fn() }));
vi.mock('../../supabaseUtils', () => ({
  supabaseFetch: (...args: unknown[]) => mocks.supabaseFetch(...args),
}));

import {
  RUSH_SCAN_MAX_DAYS,
  homeRushScanIsSufficient,
  listCompletedPuzzleRushDatesForUser,
  scanCompletedRushRunsByDay,
} from './homeCompletionDates';
import { listPuzzleRushDayResultsForUser } from './puzzleStatsStore';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from '../../homeDailySummary';
import { buildPuzzleStatsSummary } from '../../puzzleRush/puzzleStatsSummary';
import { getPacificDateKey } from '../../dailyPuzzleLadderReadiness';

type Row = { id: number; run_date: string; total_score: number };

const DAY0 = Date.UTC(2026, 10, 30);
const key = (offset: number) => new Date(DAY0 - offset * 86400000).toISOString().slice(0, 10);
const TODAY = key(0);

let nextId = 1;
function rows(dayOffset: number, count: number, score = (i: number) => 100 + i): Row[] {
  return Array.from({ length: count }, (_, i) => ({ id: nextId++, run_date: key(dayOffset), total_score: score(i) }));
}

const requests: string[] = [];
/** Fake PostgREST: honors order=run_date.desc,id.desc, limit (max 1000) and offset. */
function install(table: Row[], hook?: (call: number) => void) {
  mocks.supabaseFetch.mockImplementation(async (path: string) => {
    requests.push(path);
    hook?.(requests.length);
    const q = new URLSearchParams(path.slice(path.indexOf('?') + 1));
    expect(q.get('order')).toBe('run_date.desc,id.desc');
    const offset = Number(q.get('offset'));
    const limit = Math.min(Number(q.get('limit')), 1000);
    return [...table]
      .sort((a, b) => (a.run_date === b.run_date ? b.id - a.id : a.run_date < b.run_date ? 1 : -1))
      .slice(offset, offset + limit)
      .map((r) => ({ run_date: r.run_date, total_score: r.total_score }));
  });
}

async function homeStreak(): Promise<number> {
  const dates = await listCompletedPuzzleRushDatesForUser('u1');
  return buildHomeDailySummary(TODAY, createHomeDailyCompletionMap([], dates), new Date(`${TODAY}T18:00:00Z`))
    .currentStreakCount;
}

describe('Rush paged scan (mocked PostgREST)', () => {
  beforeEach(() => {
    mocks.supabaseFetch.mockReset();
    requests.length = 0;
    nextId = 1;
  });

  it('requests a stable page: limit 1000, offset advancing by rows returned, deterministic order', async () => {
    install([...rows(0, 1200), ...rows(1, 1200)]);
    await listPuzzleRushDayResultsForUser('u1');
    expect(requests.length).toBeGreaterThanOrEqual(3);
    requests.forEach((r, i) => {
      const q = new URLSearchParams(r.slice(r.indexOf('?') + 1));
      expect(q.get('limit')).toBe('1000');
      expect(q.get('offset')).toBe(String(i * 1000));
      expect(q.get('status')).toBe('eq.completed');
    });
  });

  it.each([1000, 1001])('exactly %i rows on one day: no row lost, no day split', async (n) => {
    install([...rows(0, n), ...rows(1, 1)]);
    const days = await listPuzzleRushDayResultsForUser('u1');
    expect(days).toHaveLength(n + 1);
    expect(days.filter((d) => d.date === key(0))).toHaveLength(n);
  });

  it.each([90, 91])('exactly %i rows is one page and one request', async (n) => {
    install(rows(0, n));
    expect(await listCompletedPuzzleRushDatesForUser('u1')).toEqual([TODAY]);
    expect(requests).toHaveLength(1);
  });

  it('a day with more than 1000 rows spans pages and its best score on page 2 is kept', async () => {
    const table = [...rows(0, 2500, (i) => (i === 2400 ? 99999 : 10)), ...rows(1, 3)];
    install(table);
    const rushDays = await listPuzzleRushDayResultsForUser('u1');
    expect(rushDays).toHaveLength(2503);
    const summary = buildPuzzleStatsSummary({ todayDateKey: TODAY, rushDays, legacyDays: [] });
    expect(summary.currentStreak).toBe(2);
    expect(Math.max(...rushDays.filter((d) => d.date === TODAY).map((d) => d.score ?? 0))).toBe(99999);
  });

  it('a gap early-stop: gap inside page 1 needs 1 request; heavy days stop as soon as the gap page is read', async () => {
    install([...rows(0, 50), ...rows(1, 50), ...rows(9, 50), ...rows(10, 5000)]);
    expect(await homeStreak()).toBe(2);
    expect(requests).toHaveLength(1);
    requests.length = 0;
    // 1000-row days fill a page each; the gap (day 9) is first seen on page 3, so the
    // remaining 2+ pages of older history are never fetched.
    install([...rows(0, 1000), ...rows(1, 1000), ...rows(9, 1000), ...rows(10, 1000), ...rows(11, 1000)]);
    expect(await homeStreak()).toBe(2);
    expect(requests.length).toBeLessThanOrEqual(3);
  });

  it('missing mid-scan inserts shifting offsets only duplicate rows, never drop a day', async () => {
    const table = [...rows(0, 1000), ...rows(1, 1000), ...rows(2, 5)];
    // A new run lands for today between page 1 and page 2: every row shifts down by one.
    install(table, (call) => {
      if (call === 2) table.push(...rows(0, 1));
    });
    const dates = await listCompletedPuzzleRushDatesForUser('u1');
    expect(new Set(dates)).toEqual(new Set([key(0), key(1), key(2)]));
    expect(dates).toHaveLength(3); // the dates list is de-duplicated
    expect(await homeStreak()).toBe(3);
  });

  it('366-day cap: stops after 366 distinct days even though more exist', async () => {
    install(Array.from({ length: 500 }, (_, d) => rows(d, 1)[0]));
    const out = await scanCompletedRushRunsByDay<{ run_date: string }>('u1', 'run_date');
    expect(RUSH_SCAN_MAX_DAYS).toBe(366);
    expect(requests).toHaveLength(1); // one page already covers it; the cap is applied after the page
    expect(out.length).toBe(500); // a whole page is kept, never a torn day
  });

  it('page cap (60) bounds round trips on a pathological single-day account', async () => {
    install(rows(0, 70000));
    const out = await scanCompletedRushRunsByDay<{ run_date: string }>('u1', 'run_date');
    expect(requests).toHaveLength(60);
    expect(out).toHaveLength(60000);
    // All kept rows share one day, so truncation cannot change which days exist: no false streak.
    expect(new Set(out.map((r) => r.run_date)).size).toBe(1);
  });

  it('anchors on the Pacific calendar day at the UTC/Pacific midnight edge', () => {
    // 2026-11-30T07:59Z is still 2026-11-29 23:59 Pacific; 08:00Z is 2026-11-30 00:00 Pacific.
    expect(getPacificDateKey(new Date('2026-11-30T07:59:59Z'))).toBe('2026-11-29');
    expect(getPacificDateKey(new Date('2026-11-30T08:00:00Z'))).toBe('2026-11-30');
    const dates = [key(1), key(2)]; // yesterday + day before relative to 11-30
    const justBefore = buildHomeDailySummary('2026-11-29', createHomeDailyCompletionMap([], dates), new Date('2026-11-30T07:59:59Z'));
    const justAfter = buildHomeDailySummary('2026-11-30', createHomeDailyCompletionMap([], dates), new Date('2026-11-30T08:00:00Z'));
    expect(justBefore.currentStreakCount).toBe(2); // 11-29 and 11-28 anchored on "today"
    expect(justAfter.currentStreakCount).toBe(2); // yesterday anchor keeps it alive
  });

  it('missing rush_runs relation on the first page degrades to []', async () => {
    mocks.supabaseFetch.mockRejectedValue(new Error('relation "public.rush_runs" does not exist'));
    expect(await listCompletedPuzzleRushDatesForUser('u1')).toEqual([]);
    expect(await listPuzzleRushDayResultsForUser('u1')).toEqual([]);
  });

  it('an error on page 2 propagates instead of returning partial data as a short streak', async () => {
    let calls = 0;
    mocks.supabaseFetch.mockImplementation(async () => {
      calls += 1;
      if (calls === 1) return rows(0, 1000).map((r) => ({ run_date: r.run_date, total_score: 1 }));
      throw new Error('upstream timed out');
    });
    await expect(listCompletedPuzzleRushDatesForUser('u1')).rejects.toThrow('timed out');
    calls = 0;
    await expect(listPuzzleRushDayResultsForUser('u1')).rejects.toThrow('timed out');
  });

  it('homeRushScanIsSufficient: needs a gap and 7 days of reach', () => {
    expect(homeRushScanIsSufficient([])).toBe(false);
    expect(homeRushScanIsSufficient([key(0), key(1), key(2)])).toBe(false);
    expect(homeRushScanIsSufficient([key(0), key(1), key(9)])).toBe(true);
    expect(homeRushScanIsSufficient([key(0), key(1), key(2), key(3), key(4), key(5), key(6), key(7), key(8)])).toBe(false);
  });
});
