import { excludeGuestOrigin, guestOriginColumn, guestOriginFetch } from '../../guests/guestOrigin';
import { supabaseFetch } from '../../supabaseUtils';
import { streakWindowStartKey } from '../../dailyStreak';
import { getPacificDateKey } from '../../shared/pacificDate';
import { DAILY_FRITZ_STREAK_SELECT, isDailyFritzAttemptStreakEligible } from './dailyFritzStore';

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
 * Union-aware stop rule. `daysDesc` are the Rush days scanned so far (newest
 * first; everything older than the last one is unseen); `otherDays` are
 * streak-counted days from every other source (fully known). Paging may stop
 * once the home strip is covered (oldest scanned <= today-6) and the streak run
 * from its anchor (today, else yesterday) has ended at a day that lies strictly
 * inside the scanned range (a gap in the union that older Rush rows cannot
 * fill), or there is no anchor at all (streak 0). A run that reaches the oldest
 * scanned day may continue into unscanned Rush rows, so paging continues.
 */
export function homeUnionScanIsSufficient(
  daysDesc: string[],
  otherDays: ReadonlySet<string>,
  today: string,
): boolean {
  if (daysDesc.length === 0) return false;
  const oldest = daysDesc[daysDesc.length - 1];
  if (oldest > shiftDayKey(today, -6)) return false;
  const known = new Set<string>([...daysDesc, ...otherDays]);
  const yesterday = shiftDayKey(today, -1);
  const anchor = known.has(today) ? today : known.has(yesterday) ? yesterday : null;
  if (!anchor) return true;
  let cursor = anchor;
  while (known.has(cursor)) cursor = shiftDayKey(cursor, -1);
  return cursor > oldest;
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
  isDone: (daysDesc: string[]) => boolean | Promise<boolean> = () => false,
): Promise<T[]> {
  const out: T[] = [];
  const days: string[] = [];
  let offset = 0;
  for (let page = 0; page < RUSH_SCAN_MAX_PAGES; page += 1) {
    const rows: T[] = await guestOriginFetch<T[]>(
      () => `/rest/v1/rush_runs?select=${select}&user_id=eq.${encodeURIComponent(userId)}` +
        `${excludeGuestOrigin()}&status=eq.completed&run_date=not.is.null` +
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
    if (days.length >= RUSH_SCAN_MAX_DAYS || (await isDone(days))) break;
    offset += rows.length;
  }
  return out;
}

export function isMissingRelationError(error: unknown, relationName: string): boolean {
  const message = error instanceof Error ? error.message.toLowerCase() : String(error).toLowerCase();
  return message.includes(relationName.toLowerCase()) && (message.includes('does not exist') || message.includes('could not find'));
}

/** PostgREST `max-rows` guard for the Fritz date window (one row per day in practice). */
const FRITZ_WINDOW_ROW_LIMIT = 1000;

type FritzHomeRow = {
  guest_origin?: boolean;
  run_date: string | null;
  status: string;
  verification_status?: unknown;
  unverified_hands?: unknown;
};

/**
 * Days with a completed Daily Fritz run over the shared streak lookback window
 * (the same depth the puzzle side and the Fritz hub use), split into every day
 * the player played (`played`, for the weekly strip) and the days whose run is
 * streak-eligible (`streakEligible`, the Fritz hub's predicate). One query.
 */
export async function listDailyFritzHomeDatesForUser(
  userId: string,
  today: string = getPacificDateKey(),
): Promise<{ played: string[]; streakEligible: string[] }> {
  const rows = await guestOriginFetch<FritzHomeRow[]>(
      () => `/rest/v1/daily_fritz_attempts?select=${DAILY_FRITZ_STREAK_SELECT}${guestOriginColumn()}&user_id=eq.${encodeURIComponent(userId)}` +
      `&status=eq.completed&run_date=gte.${streakWindowStartKey(today)}&order=run_date.desc&limit=${FRITZ_WINDOW_ROW_LIMIT}`,
    { method: 'GET' },
  );
  const played = new Set<string>();
  const streakEligible = new Set<string>();
  for (const row of rows) {
    const date = row.run_date;
    if (typeof date !== 'string' || !DAY_KEY.test(date)) continue;
    played.add(date);
    if (
      isDailyFritzAttemptStreakEligible({
        guestOrigin: row.guest_origin,
        status: row.status as Parameters<typeof isDailyFritzAttemptStreakEligible>[0]['status'],
        result: { verification_status: row.verification_status, unverified_hands: row.unverified_hands },
      })
    ) {
      streakEligible.add(date);
    }
  }
  return { played: Array.from(played), streakEligible: Array.from(streakEligible) };
}

export async function listCompletedDailyFritzDatesForUser(userId: string): Promise<string[]> {
  return (await listDailyFritzHomeDatesForUser(userId)).played;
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
 * Deliberately **not** filtered on `is_official`: the streak counts any member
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
export async function listCompletedPuzzleRushDatesForUser(
  userId: string,
  opts: {
    /**
     * Streak-counted days from the other sources (eligible Fritz, ladder,
     * legacy). Read lazily, only if a second page is needed, so the common
     * single-page read never waits on them. Without it the stop rule is
     * Rush-only (correct when Rush is the only source, e.g. the /today fallback).
     */
    extraDays?: () => Promise<Iterable<string>>;
    today?: string;
    /**
     * Called with the score of today's completed official run, if there is one: the day's result on the hub and the daily board.
     * Read from the same rows as the days, so it costs no extra query. Needs `today`.
     */
    onTodayOfficialScore?: (score: number) => void;
  } = {},
): Promise<string[]> {
  try {
    const { extraDays } = opts;
    let other: Set<string> | null = null;
    const isDone = extraDays
      ? async (daysDesc: string[]) => {
          other ??= new Set(await extraDays());
          return homeUnionScanIsSufficient(daysDesc, other, opts.today ?? getPacificDateKey());
        }
      : homeRushScanIsSufficient;
    const rows = await scanCompletedRushRunsByDay<{ run_date: string | null; total_score?: number | null; is_official?: boolean | null }>(
      userId,
      'run_date,total_score,is_official',
      isDone,
    );
    // The scan already leaves out guest-origin runs and anything not completed.
    const official = rows.find((row) => row.run_date === opts.today && row.is_official === true);
    if (typeof official?.total_score === 'number') opts.onTodayOfficialScore?.(official.total_score);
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
