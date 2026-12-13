import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ supabaseFetch: vi.fn() }));
vi.mock('../../supabaseUtils', () => ({
  supabaseFetch: (...args: unknown[]) => mocks.supabaseFetch(...args),
}));

import { listCompletedPuzzleRushDatesForUser } from './homeCompletionDates';
import { listPuzzleRushDayResultsForUser } from './puzzleStatsStore';
import { createHomeDailyCompletionMap, buildHomeDailySummary } from '../../homeDailySummary';
import { buildPuzzleStatsSummary } from '../../puzzleRush/puzzleStatsSummary';

type Row = { run_date: string | null; status: string; total_score: number };

const DAY0 = Date.UTC(2026, 10, 30); // "today" for these tests
const key = (offset: number) => new Date(DAY0 - offset * 86400000).toISOString().slice(0, 10);
const TODAY = key(0);

/** Emulates the PostgREST filters the store uses: status, run_date lt, order desc, limit (max 1000). */
function installFakeTable(table: Row[]) {
  mocks.supabaseFetch.mockImplementation(async (path: string) => { 
    const query = new URLSearchParams(path.slice(path.indexOf('?') + 1));
    const lt = query.getAll('run_date').find((p) => p.startsWith('lt.'))?.slice(3);
    const offset = Number(query.get('offset') ?? 0);
    const limit = Math.min(Number(query.get('limit')), 1000);
    expect(query.get('status')).toBe('eq.completed');
    return table
      .filter((r) => r.status === 'completed' && r.run_date !== null && (!lt || r.run_date < lt))
      .sort((a, b) => (a.run_date! < b.run_date! ? 1 : a.run_date! > b.run_date! ? -1 : 0))
      .slice(offset, offset + limit)
      .map((r) => ({ run_date: r.run_date, total_score: r.total_score }));
  });
}

function runs(offset: number, count: number, status = 'completed'): Row[] {
  return Array.from({ length: count }, (_, i) => ({ run_date: key(offset), status, total_score: 100 + i }));
}

async function homeStreak(): Promise<number> {
  const dates = await listCompletedPuzzleRushDatesForUser('u1');
  const summary = buildHomeDailySummary(TODAY, createHomeDailyCompletionMap([], dates), new Date(`${TODAY}T18:00:00Z`));
  return summary.currentStreakCount;
}

describe('Puzzle Rush streak scan is bounded by days, not rows', () => {
  beforeEach(() => {
    mocks.supabaseFetch.mockReset();
  });

  it('REGRESSION: 200 runs across 5 days keeps all 5 days (old 90-row cap saw only 2)', async () => {
    installFakeTable([0, 1, 2, 3, 4].flatMap((d) => runs(d, 40)));
    expect(await homeStreak()).toBe(5);
  });

  it('a heavy replayer on today and yesterday does not hide a 3-day-old streak tail', async () => {
    installFakeTable([...runs(0, 95), ...runs(1, 95), ...runs(2, 1), ...runs(3, 1)]);
    expect(await homeStreak()).toBe(4);
  });

  it('boundary: exactly 90 and 91 completed rows on one day, then more days behind', async () => {
    for (const n of [90, 91]) {
      installFakeTable([...runs(0, n), ...runs(1, 1), ...runs(2, 1)]);
      expect(await homeStreak()).toBe(3);
    }
  });

  it('a 100-day streak with one run a day is fully counted (old cap truncated at 90)', async () => {
    installFakeTable(Array.from({ length: 100 }, (_, d) => runs(d, 1)[0]));
    expect(await homeStreak()).toBe(100);
  });

  it('a 100-day streak with 12 runs a day crosses page boundaries', async () => {
    installFakeTable(Array.from({ length: 100 }, (_, d) => runs(d, 12)).flat());
    expect(await homeStreak()).toBe(100);
    expect(mocks.supabaseFetch.mock.calls.length).toBeGreaterThan(1);
  });

  it('multi-page keyset: 2500 rows in a day-spanning streak', async () => {
    installFakeTable(Array.from({ length: 25 }, (_, d) => runs(d, 100)).flat());
    expect(await homeStreak()).toBe(25);
  });

  it('in-progress and abandoned rows interleaved around completed ones never count', async () => {
    installFakeTable([
      ...runs(0, 120, 'in_progress'),
      ...runs(1, 150, 'completed'),
      ...runs(1, 50, 'abandoned'),
      ...runs(2, 120, 'in_progress'),
      ...runs(3, 5, 'completed'),
    ]);
    // today is not complete (only in-progress); anchored on yesterday; day 2 is a gap.
    expect(await homeStreak()).toBe(1);
  });

  it('a gap ends the streak and the scan stops paging once it is past the strip window', async () => {
    const table = [...runs(0, 30), ...runs(1, 30), ...runs(5, 30), ...runs(6, 30), ...runs(7, 30), ...runs(8, 30), ...runs(9, 30)];
    // 100 more completed days far in the past, which must not be needed.
    for (let d = 40; d < 140; d += 1) table.push(...runs(d, 20));
    installFakeTable(table);
    expect(await homeStreak()).toBe(2);
    // Two completed days of 1000 rows each are available in the far past; stopping early means
    // we did not walk all ~2900 rows.
    expect(mocks.supabaseFetch.mock.calls.length).toBeLessThanOrEqual(2);
  });

  it('yesterday anchor: nothing today, long replays yesterday, streak continues', async () => {
    installFakeTable([...runs(1, 200), ...runs(2, 200), ...runs(3, 1)]);
    expect(await homeStreak()).toBe(3);
  });

  it('a stale newest day (older than yesterday) gives streak 0 regardless of volume', async () => {
    installFakeTable([...runs(3, 200), ...runs(4, 200)]);
    expect(await homeStreak()).toBe(0);
  });

  it('stats day results see every day of a heavy replayer, so best streak and completions are exact', async () => {
    installFakeTable(Array.from({ length: 100 }, (_, d) => runs(d, 8)).flat());
    const rushDays = await listPuzzleRushDayResultsForUser('u1');
    const summary = buildPuzzleStatsSummary({ todayDateKey: TODAY, rushDays, legacyDays: [] });
    expect(summary.currentStreak).toBe(100);
    expect(summary.bestStreak).toBe(100);
    expect(summary.completions).toBe(100);
  });

  it('a day straddling a page boundary keeps its best score (no rows skipped between pages)', async () => {
    // 1000 rows today+yesterday fill page 1 mid-day; the day's best score sits past the boundary.
    const table = [...runs(0, 400), ...runs(1, 700), ...runs(2, 5)];
    table.push({ run_date: key(1), status: 'completed', total_score: 99999 });
    installFakeTable(table);
    const days = await listPuzzleRushDayResultsForUser('u1');
    expect(days.filter((d) => d.date === key(1)).map((d) => d.score)).toContain(99999);
    expect(days).toHaveLength(table.length);
  });

  it('returns no days for a user with no completed runs', async () => {
    installFakeTable([]);
    expect(await listCompletedPuzzleRushDatesForUser('u1')).toEqual([]);
  });
});
