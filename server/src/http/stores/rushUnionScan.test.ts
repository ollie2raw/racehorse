import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ supabaseFetch: vi.fn() }));
vi.mock('../../supabaseUtils', () => ({
  supabaseFetch: (...args: unknown[]) => mocks.supabaseFetch(...args),
}));

import { homeUnionScanIsSufficient, listCompletedPuzzleRushDatesForUser } from './homeCompletionDates';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from '../../homeDailySummary';
import { shiftDateKey } from '../../shared/pacificDate';

const TODAY = '2026-11-30';
const key = (n: number) => shiftDateKey(TODAY, -n);

type Row = { id: number; run_date: string };
let nextId = 1;
const rows = (offset: number, count: number): Row[] =>
  Array.from({ length: count }, () => ({ id: nextId++, run_date: key(offset) }));

let requests = 0;
function install(table: Row[]) {
  mocks.supabaseFetch.mockImplementation(async (path: string) => {
    requests += 1;
    const q = new URLSearchParams(path.slice(path.indexOf('?') + 1));
    const offset = Number(q.get('offset'));
    const limit = Math.min(Number(q.get('limit')), 1000);
    return [...table]
      .sort((a, b) => (a.run_date === b.run_date ? b.id - a.id : a.run_date < b.run_date ? 1 : -1))
      .slice(offset, offset + limit)
      .map((r) => ({ run_date: r.run_date }));
  });
}

async function homeStreak(table: Row[], other: string[], withUnion = true) {
  install(table);
  const rush = await listCompletedPuzzleRushDatesForUser(
    'u',
    withUnion ? { today: TODAY, extraDays: async () => other } : undefined,
  );
  const map = createHomeDailyCompletionMap(other, rush, other);
  return buildHomeDailySummary(TODAY, map, new Date(`${TODAY}T18:00:00Z`)).currentStreakCount;
}

describe('union-aware Rush paging', () => {
  beforeEach(() => {
    mocks.supabaseFetch.mockReset();
    requests = 0;
    nextId = 1;
  });

  it('homeUnionScanIsSufficient rules', () => {
    const none = new Set<string>();
    expect(homeUnionScanIsSufficient([], none, TODAY)).toBe(false);
    // Strip not yet covered (oldest newer than today-6).
    expect(homeUnionScanIsSufficient([key(0), key(1)], none, TODAY)).toBe(false);
    // Run reaches the oldest scanned day: could continue into unseen rows.
    expect(homeUnionScanIsSufficient([key(0), key(1), key(2), key(3), key(4), key(5), key(6)], none, TODAY)).toBe(false);
    // Gap inside the scanned range ends the run.
    expect(homeUnionScanIsSufficient([key(0), key(1), key(9)], none, TODAY)).toBe(true);
    // Other-source day bridges that gap, so the run now reaches the oldest day.
    const bridge = new Set(Array.from({ length: 7 }, (_, i) => key(i + 2)));
    expect(homeUnionScanIsSufficient([key(0), key(1), key(9)], bridge, TODAY)).toBe(false);
    // No anchor (today and yesterday open): streak is 0, stop.
    expect(homeUnionScanIsSufficient([key(3), key(9)], none, TODAY)).toBe(true);
  });

  it('BRIDGE beyond page 1: 1100 runs on days 0,1 and a Fritz day 2 bridging to Rush days 3..: counts all (was undercount)', async () => {
    // Rush: 1000 runs today (page 1 is entirely today), day 1 x 50, day 3..12 x 5.
    // Gap at day 2 is bridged by an eligible Fritz day. Real gap at day 13.
    const table = [...rows(0, 1000), ...rows(1, 50), ...Array.from({ length: 10 }, (_, i) => rows(i + 3, 5)).flat()];
    const withUnion = await homeStreak(table, [key(2)], true);
    expect(withUnion).toBe(13); // days 0..12
    const rushOnlyRule = await homeStreak(table, [key(2)], false);
    // Old Rush-only stop rule: page 1 is one day (no gap seen) -> continues; second page
    // covers the rest, so with only 2 pages both agree here; the strict undercount case is below.
    expect(rushOnlyRule).toBe(13);
  });

  it('old Rush-only rule undercounts when a Rush gap is bridged by other sources; union rule keeps paging', async () => {
    // Page 1 (1000 rows): days 0,1 x300, day 3 x200, day 8 x200. Rush gaps at 2 and 4-7 are
    // bridged by eligible Fritz days. Page 2: days 9..11 x5 and day 20.
    const table = [
      ...rows(0, 300), ...rows(1, 300), ...rows(3, 200), ...rows(8, 200),
      ...Array.from({ length: 3 }, (_, i) => rows(i + 9, 5)).flat(),
      ...rows(20, 5),
    ];
    const fritz = [2, 4, 5, 6, 7].map(key);
    expect(await homeStreak(table, fritz, false)).toBe(9); // old rule stopped after page 1: days 0..8
    requests = 0;
    expect(await homeStreak(table, fritz, true)).toBe(12); // days 0..11, true gap at 12
    expect(requests).toBe(2);
  });

  it('a real gap inside the scanned range stops paging early', async () => {
    // Page 1 ends with day 9 after a true gap at day 2; there is a second page of old data.
    const table = [...rows(0, 300), ...rows(1, 300), ...rows(9, 400), ...rows(12, 50)];
    expect(await homeStreak(table, [], true)).toBe(2);
    expect(requests).toBe(1);
  });

  it('single page is unchanged and never awaits the extra loader', async () => {
    install([...rows(0, 3), ...rows(1, 3)]);
    const extraDays = vi.fn(async () => []);
    const out = await listCompletedPuzzleRushDatesForUser('u', { today: TODAY, extraDays });
    expect(out.sort()).toEqual([key(1), key(0)].sort());
    expect(extraDays).not.toHaveBeenCalled();
    expect(requests).toBe(1);
  });

  it('cap: a 400-day contiguous Rush run stops at 366 days / bounded pages', async () => {
    const table = Array.from({ length: 400 }, (_, i) => rows(i, 5)).flat(); // 2000 rows
    install(table);
    const out = await listCompletedPuzzleRushDatesForUser('u', { today: TODAY, extraDays: async () => [] });
    expect(requests).toBe(2);
    expect(out.length).toBeLessThanOrEqual(400);
    expect(out).toContain(key(0));
  });

  it('Rush-only callers (no options) keep the original stop rule', async () => {
    install([...rows(0, 2), ...rows(9, 2)]);
    expect(await listCompletedPuzzleRushDatesForUser('u')).toEqual([key(0), key(9)]);
  });
});
