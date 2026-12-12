import { supabaseFetch } from '../../supabaseUtils';

/**
 * The home summary renders a seven-day strip plus a streak, and a streak ends at
 * the first gap. Only recent days can contribute, so these reads are bounded
 * well below the 365 rows they previously fetched from each of four tables on
 * every home page load.
 */
const COMPLETION_SCAN_LIMIT = 90;

const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;

/** PostgREST's default `max-rows` is 1000, so a larger page would be silently clipped. */
const RUSH_SCAN_PAGE_SIZE = 1000;
/** A year plus a day; the same depth `/stats` has always allowed. */
export const RUSH_SCAN_MAX_DAYS = 366;
/** Hard stop on round trips (about 60k rows) so a pathological account cannot loop the server. */
const RUSH_SCAN_MAX_PAGES = 60;

function shiftDayKey(key: string, deltaDays: number): string {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10);
}

/**
 * Home needs the seven-day strip and the current streak. Scanning newest-first,
 * that is fully determined once the contiguous run from the newest day has
 * ended in a gap AND the scan reaches back seven days from that newest day
 * (the strip floor is today - 6 and today >= newest). Older days cannot matter.
 */
export function homeRushScanIsSufficient(daysDesc: string[]): boolean {
  if (daysDesc.length === 0) return false;
  const newest = daysDesc[0];
  const oldest = daysDesc[daysDesc.length - 1];
  if (oldest > shiftDayKey(newest, -7)) return false;
  for (let i = 1; i < daysDesc.length; i += 1) {
    if (shiftDayKey(daysDesc[i - 1], -1) !== daysDesc[i]) return true;
  }
  return false;
}

/**
 * Completed `rush_runs` rows for a user, newest day first, read by *day* rather
 * than by row count. A player can finish many runs a day, so a fixed row limit
 * (this used to be 90) is exhausted by a few days of replays and silently
 * truncates the streak. Pages use a stable (run_date, id) order with OFFSET, so a day
 * that straddles a page boundary is never split or skipped (a `run_date=lt.` keyset would drop
 * the rest of that day, losing its best score). Stops when `isDone`
 * is satisfied by the distinct days seen so far, at RUSH_SCAN_MAX_DAYS days,
 * or when the rows run out.
 */
export async function scanCompletedRushRunsByDay<T extends { run_date: string | null }>(
  userId: string,
  select: string,
  isDone: (daysDesc: string[]) => boolean = () => false,
): Promise<T[]> {
  const out: T[] = [];
  const days: string[] = [];
  let offset = 0;
  for (let page = 0; page < RUSH_SCAN_MAX_PAGES; page += 1) {
    const rows: T[] = await supabaseFetch<T[]>(
      `/rest/v1/rush_runs?select=${select}&user_id=eq.${encodeURIComponent(userId)}` +
        `&status=eq.completed&run_date=not.is.null` +
        `&order=run_date.desc,id.desc&limit=${RUSH_SCAN_PAGE_SIZE}&offset=${offset}`,
      { method: 'GET' },
    );
    for (const row of rows) {
      const date = row.run_date;
      if (typeof date !== 'string' || !DAY_KEY.test(date)) continue;
      out.push(row);
      if (days[days.length - 1] !== date) days.push(date);
    }
    if (rows.length < RUSH_SCAN_PAGE_SIZE || days.length === 0) break;
    if (days.length >= RUSH_SCAN_MAX_DAYS || isDone(days)) break;
    offset += rows.length;
  }
  return out;
}

export function isMissingRelationError(error: unknown, relationName: string): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes(relationName.toLowerCase()) && (message.includes('does not exist') || message.includes('could not find'));
}

export async function listCompletedDailyFritzDatesForUser(userId: string): Promise<string[]> {
  const rows = await supabaseFetch<Array<{ run_date: string | null }>>(
    `/rest/v1/daily_fritz_attempts?select=run_date&user_id=eq.${encodeURIComponent(userId)}&status=eq.completed&order=run_date.desc&limit=${COMPLETION_SCAN_LIMIT}`,
    { method: 'GET' },
  );
  return Array.from(
    new Set(
      rows
        .map((row) => row.run_date)
        .filter((value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)),
    ),
  );
}

export async function listCompletedDailyPuzzleLadderDatesForUser(userId: string): Promise<string[]> {
  const rows = await supabaseFetch<Array<{ puzzle_date: string | null }>>(
    `/rest/v1/daily_puzzle_attempts?select=puzzle_date&user_id=eq.${encodeURIComponent(userId)}&puzzles_completed=gte.1&order=puzzle_date.desc&limit=${COMPLETION_SCAN_LIMIT}`,
    { method: 'GET' },
  );
  return Array.from(
    new Set(
      rows
        .map((row) => row.puzzle_date)
        .filter((value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)),
    ),
  );
}

/**
 * Days this user completed a Puzzle Rush run.
 *
 * Deliberately **not** filtered on `is_official`: the streak counts *any*
 * completed run that day, so abandoning a first attempt and finishing a later
 * one the same day still keeps a streak alive. `is_official` governs the daily
 * leaderboard, not the streak.
 *
 * This is the third source unioned into the puzzle streak. The other two
 * (`daily_puzzle_attempts`, `daily_puzzle_completions`) are frozen history and
 * are never written again — a player's existing streak carries forward
 * untouched, and new days arrive here. Tolerates a missing relation the same
 * way the legacy source does, so a server running ahead of the migration
 * degrades to "no rush days yet" instead of failing the whole summary.
 */
export async function listCompletedPuzzleRushDatesForUser(userId: string): Promise<string[]> {
  try {
    const rows = await scanCompletedRushRunsByDay<{ run_date: string | null }>(
      userId,
      'run_date',
      homeRushScanIsSufficient,
    );
    return Array.from(
      new Set(
        rows
          .map((row) => row.run_date)
          .filter((value): value is string => typeof value === 'string' && DAY_KEY.test(value)),
      ),
    );
  } catch (error) {
    if (isMissingRelationError(error, 'rush_runs')) return [];
    throw error;
  }
}

export async function listCompletedLegacyDailyPuzzleDatesForUser(userId: string): Promise<string[]> {
  try {
    const rows = await supabaseFetch<Array<{ puzzle_date: string | null }>>(
      `/rest/v1/daily_puzzle_completions?select=puzzle_date&user_id=eq.${encodeURIComponent(userId)}&order=puzzle_date.desc&limit=${COMPLETION_SCAN_LIMIT}`,
      { method: 'GET' },
    );
    return Array.from(
      new Set(
        rows
          .map((row) => row.puzzle_date)
          .filter((value): value is string => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)),
      ),
    );
  } catch (error) {
    if (isMissingRelationError(error, 'daily_puzzle_completions')) return [];
    throw error;
  }
}
