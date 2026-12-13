import { shiftDateKey } from './shared/pacificDate';

/**
 * The one streak rule shared by Home, the Daily Fritz hub, and `/stats`.
 *
 * Days are Pacific calendar-day keys (`YYYY-MM-DD`). The anchor is today if
 * today is done, else yesterday (today is still open, so it cannot break a live
 * streak); if neither is done the current streak is 0. The walk is pure
 * calendar-key arithmetic (`shiftDateKey`), so it is DST-safe and carries no
 * fixed UTC offset.
 */

/**
 * How many calendar days of history a streak read looks back, today included.
 * Fritz (date-window query) and Rush (paged scan) both use this depth.
 */
export const STREAK_LOOKBACK_DAYS = 366;

/** Oldest `YYYY-MM-DD` a streak read needs, for a `run_date=gte.` window. */
export function streakWindowStartKey(today: string): string {
  return shiftDateKey(today, -(STREAK_LOOKBACK_DAYS - 1));
}

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

export function computeStreak(days: Iterable<string>, today: string): { current: number; best: number } {
  const set = new Set<string>();
  for (const day of days) if (typeof day === 'string' && DAY_KEY.test(day)) set.add(day);

  let current = 0;
  const yesterday = shiftDateKey(today, -1);
  const anchor = set.has(today) ? today : set.has(yesterday) ? yesterday : null;
  if (anchor) {
    let cursor = anchor;
    while (set.has(cursor)) {
      current += 1;
      cursor = shiftDateKey(cursor, -1);
    }
  }

  let best = 0;
  let run = 0;
  let prev: string | null = null;
  for (const day of [...set].sort()) {
    run = prev !== null && shiftDateKey(prev, 1) === day ? run + 1 : 1;
    if (run > best) best = run;
    prev = day;
  }

  return { current, best };
}
