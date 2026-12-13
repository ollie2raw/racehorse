import { describe, expect, it, vi } from 'vitest';

vi.mock('./supabaseUtils', () => ({ supabaseFetch: vi.fn() }));

import { supabaseFetch } from './supabaseUtils';
import { buildHomeDailySummary, createHomeDailyCompletionMap } from './homeDailySummary';
import { listDailyFritzHomeDatesForUser } from './http/stores/homeCompletionDates';
import { getDailyFritzStreak } from './http/stores/dailyFritzStore';
import { buildPuzzleStatsSummary } from './puzzleRush/puzzleStatsSummary';
import { shiftDateKey } from './shared/pacificDate';

const D5 = '2026-09-10';
const d = (n: number) => shiftDateKey(D5, n - 5); // d(1)..d(5)
const NOW = new Date(`${D5}T18:00:00Z`);

const fritz = (run_date: string, kind: 'ok' | 'rejected' | 'unverified' = 'ok') => ({
  run_date,
  status: 'completed',
  verification_status: kind === 'rejected' ? 'rejected' : 'verified',
  unverified_hands: kind === 'unverified' ? [{ game_number: 1, hand_index: 2 }] : null,
});

async function homeFor(fritzRows: ReturnType<typeof fritz>[], rushDays: string[], today = D5) {
  vi.mocked(supabaseFetch).mockResolvedValue(fritzRows);
  const f = await listDailyFritzHomeDatesForUser('u', today);
  return buildHomeDailySummary(today, createHomeDailyCompletionMap(f.played, rushDays, f.streakEligible), new Date(`${today}T18:00:00Z`));
}

describe('Home streak uses the shared rule with streak-eligible Fritz days', () => {
  it('fixture B: D3 ok, D4 rejected, D5 ok => streak 1 (was 3); strip still shows all three played', async () => {
    const s = await homeFor([fritz(d(3)), fritz(d(4), 'rejected'), fritz(d(5))], []);
    expect(s.currentStreakCount).toBe(1);
    const played = s.week.filter((w) => w.fritzCompleted).map((w) => w.dateKey);
    for (const k of [d(3), d(4), d(5)]) expect(played).toContain(k);
  });

  it('fixture A: D1 rush, D2 fritz rejected, D3 fritz ok, D4 rush, D5 open => streak 2 (was 4)', async () => {
    // Eligible days: D1, D3, D4. D5 open so anchor D4; D4 and D3 count, D2 is
    // not eligible so the run stops => 2. (Before: D2 counted, 4.)
    const s = await homeFor([fritz(d(2), 'rejected'), fritz(d(3))], [d(1), d(4)]);
    expect(s.currentStreakCount).toBe(2);
    expect(s.week.find((w) => w.dateKey === d(2))?.fritzCompleted).toBe(true);
    expect(s.todayComplete).toBe(false);
  });

  it('Fritz bridges a Rush gap', async () => {
    const s = await homeFor([fritz(d(3))], [d(1), d(2), d(4), d(5)]);
    expect(s.currentStreakCount).toBe(5);
  });

  it('a rejected run TODAY keeps yesterday-anchored streak alive', async () => {
    const s = await homeFor([fritz(d(5), 'rejected'), fritz(d(4)), fritz(d(3))], []);
    expect(s.currentStreakCount).toBe(2);
  });

  it('unverified_hands runs do not extend the streak either', async () => {
    const s = await homeFor([fritz(d(5)), fritz(d(4), 'unverified'), fritz(d(3))], []);
    expect(s.currentStreakCount).toBe(1);
  });

  it('a rush-only caller (no eligible arg) behaves as before', () => {
    const map = createHomeDailyCompletionMap([], [d(5), d(4)]);
    expect(buildHomeDailySummary(D5, map, NOW).currentStreakCount).toBe(2);
  });

  it('legacy two-arg Fritz input counts every played day (default = all eligible)', () => {
    const map = createHomeDailyCompletionMap([d(5), d(4)], []);
    expect(buildHomeDailySummary(D5, map, NOW).currentStreakCount).toBe(2);
  });

  it('invalidated Rush runs stay excluded (the Rush scan only feeds completed days)', () => {
    // Callers pass only status=completed Rush days; an invalidated day is simply absent.
    const map = createHomeDailyCompletionMap([], [d(5), d(3)]);
    expect(buildHomeDailySummary(D5, map, NOW).currentStreakCount).toBe(1);
  });
});

describe('100-day Fritz-only streak shows 100 on Home and the Fritz hub', () => {
  const rows = Array.from({ length: 100 }, (_, i) => fritz(shiftDateKey(D5, -i)));

  it('Home', async () => {
    expect((await homeFor(rows, [])).currentStreakCount).toBe(100);
    const path = String(vi.mocked(supabaseFetch).mock.calls.at(-1)![0]);
    expect(path).toContain('run_date=gte.2025-09-10');
    expect(path).not.toContain('limit=90');
  });
  it('Fritz hub', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue(rows);
    expect(await getDailyFritzStreak('u', D5)).toBe(100);
  });
});

describe('parity across Home, Fritz hub and /stats', () => {
  const cases: Array<[string, number[]]> = [
    ['today done', [5, 4, 3]],
    ['today open, yesterday done', [4, 3]],
    ['yesterday missed', [3, 2]],
    ['gap', [5, 4, 2, 1]],
  ];
  for (const [name, offsets] of cases) {
    it(name, async () => {
      const days = offsets.map(d);
      const home = (await homeFor(days.map((k) => fritz(k)), [])).currentStreakCount;
      vi.mocked(supabaseFetch).mockResolvedValue(days.map((k) => fritz(k)));
      const hub = await getDailyFritzStreak('u', D5);
      const stats = buildPuzzleStatsSummary({
        todayDateKey: D5,
        rushDays: days.map((date) => ({ date, score: 1 })),
        legacyDays: [],
      }).currentStreak;
      expect(home).toBe(hub);
      expect(stats).toBe(hub);
    });
  }
});

describe('todayComplete / today strip follow the streak-counted rule', () => {
  const today = (s: Awaited<ReturnType<typeof homeFor>>) => s.week.find((w) => w.isToday)!;

  it('rejected-only today with an existing streak: open, streak stays', async () => {
    const s = await homeFor([fritz(d(5), 'rejected'), fritz(d(4)), fritz(d(3))], []);
    expect(s.todayComplete).toBe(false);
    expect(today(s).complete).toBe(false);
    expect(today(s).fritzCompleted).toBe(true); // played semantics kept
    expect(s.currentStreakCount).toBe(2);
    expect(s.weeklyCompletedCount).toBe(s.week.filter((w) => w.complete).length);
  });
  it('rejected-only today with no streak: open, streak 0', async () => {
    const s = await homeFor([fritz(d(5), 'rejected')], []);
    expect(s.todayComplete).toBe(false);
    expect(s.currentStreakCount).toBe(0);
    expect(s.weeklyCompletedCount).toBe(0);
  });
  it('a rejected PAST day: not lit (complete false), still played (fritzCompleted true), streak unchanged', async () => {
    const s = await homeFor([fritz(d(5)), fritz(d(4), 'rejected'), fritz(d(3))], []);
    const day = s.week.find((w) => w.dateKey === d(4))!;
    expect(day.complete).toBe(false);
    expect(day.fritzCompleted).toBe(true);
    expect(s.currentStreakCount).toBe(1);
    // D3 and D5 count; the rejected D4 does not.
    expect(s.weeklyCompletedCount).toBe(2);
  });
  it('legacy_unverified PAST day is lit and counts', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([
      { run_date: d(4), status: 'completed', verification_status: 'legacy_unverified', unverified_hands: null },
      fritz(d(5)),
    ]);
    const f = await listDailyFritzHomeDatesForUser('u', D5);
    const s = buildHomeDailySummary(D5, createHomeDailyCompletionMap(f.played, [], f.streakEligible), NOW);
    expect(s.week.find((w) => w.dateKey === d(4))?.complete).toBe(true);
    expect(s.currentStreakCount).toBe(2);
  });
  it('weeklyCompletedCount excludes unverified-hands days and counts puzzle days', async () => {
    const s = await homeFor([fritz(d(2), 'unverified'), fritz(d(3), 'rejected')], [d(4)]);
    expect(s.weeklyCompletedCount).toBe(1);
    expect(s.week.find((w) => w.dateKey === d(2))?.fritzCompleted).toBe(true);
  });
  it('legacy_unverified today counts', async () => {
    vi.mocked(supabaseFetch).mockResolvedValue([
      { run_date: D5, status: 'completed', verification_status: 'legacy_unverified', unverified_hands: null },
    ]);
    const f = await listDailyFritzHomeDatesForUser('u', D5);
    const s = buildHomeDailySummary(D5, createHomeDailyCompletionMap(f.played, [], f.streakEligible), NOW);
    expect(s.todayComplete).toBe(true);
    expect(s.currentStreakCount).toBe(1);
  });
  it('verified Fritz today counts', async () => {
    const s = await homeFor([fritz(d(5))], []);
    expect(s.todayComplete).toBe(true);
    expect(today(s).complete).toBe(true);
  });
  it('puzzle-only today counts', async () => {
    const s = await homeFor([], [d(5)]);
    expect(s.todayComplete).toBe(true);
    expect(s.currentStreakCount).toBe(1);
  });
  it('invalidated Rush today (absent from the completed-day feed) is open', async () => {
    const s = await homeFor([], []);
    expect(s.todayComplete).toBe(false);
  });
});
