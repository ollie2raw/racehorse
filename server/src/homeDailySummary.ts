import { shiftDateKey } from './shared/pacificDate';
import { computeStreak } from './dailyStreak';

export const HOME_WEEK_LABELS = ['MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT', 'SUN'] as const;

export interface HomeDailyCompletionEntry {
  fritz: boolean;
  puzzle: boolean;
  complete: boolean;
  /**
   * Whether the Fritz run that day counts toward the streak (a rejected or
   * unverified run is "played" for the strip but does not extend a streak, the
   * same rule the Daily Fritz hub applies). Absent means "same as `fritz`".
   */
  fritzStreak?: boolean;
}

export type HomeDailyCompletionMap = Record<string, HomeDailyCompletionEntry>;

export interface HomeDailySummaryWeekDay {
  dateKey: string;
  label: string;
  fritzCompleted: boolean;
  puzzleCompleted: boolean;
  complete: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface HomeDailySummaryPayload {
  today: string;
  week: HomeDailySummaryWeekDay[];
  weeklyCompletedCount: number;
  currentStreakCount: number;
  todayComplete: boolean;
}

export function createHomeDailyCompletionMap(
  fritzDates: string[],
  puzzleDates: string[],
  /** Subset of `fritzDates` that is streak-eligible; defaults to all of them. */
  streakEligibleFritzDates: string[] = fritzDates,
): HomeDailyCompletionMap {
  const map: HomeDailyCompletionMap = {};
  const eligible = new Set(streakEligibleFritzDates);

  for (const dateKey of fritzDates) {
    if (!map[dateKey]) map[dateKey] = { fritz: false, puzzle: false, complete: false };
    map[dateKey].fritz = true;
    map[dateKey].fritzStreak = eligible.has(dateKey);
    map[dateKey].complete = map[dateKey].fritz || map[dateKey].puzzle;
  }

  for (const dateKey of puzzleDates) {
    if (!map[dateKey]) map[dateKey] = { fritz: false, puzzle: false, complete: false };
    map[dateKey].puzzle = true;
    map[dateKey].complete = map[dateKey].fritz || map[dateKey].puzzle;
  }

  return map;
}

function getWeekdayIndexForPacificDate(date: Date): number {
  const weekday = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Los_Angeles',
    weekday: 'short',
  }).format(date).toUpperCase();
  const label = weekday.slice(0, 3) as (typeof HOME_WEEK_LABELS)[number];
  const index = HOME_WEEK_LABELS.indexOf(label);
  return index >= 0 ? index : 0;
}

/** A day counts toward the streak: puzzle, or a streak-eligible Fritz run. */
function entryCountsTowardStreak(entry: HomeDailyCompletionEntry | undefined): boolean {
  return Boolean(entry && (entry.puzzle || (entry.fritzStreak ?? entry.fritz)));
}

export function buildHomeDailySummary(
  todayDateKey: string,
  completionMap: HomeDailyCompletionMap,
  now: Date = new Date(),
): HomeDailySummaryPayload {
  const todayWeekIndex = getWeekdayIndexForPacificDate(now);
  const weekStart = shiftDateKey(todayDateKey, -todayWeekIndex);
  const week = HOME_WEEK_LABELS.map((label, index) => {
    const dateKey = shiftDateKey(weekStart, index);
    const entry = completionMap[dateKey] ?? { fritz: false, puzzle: false, complete: false };
    const isFuture = dateKey > todayDateKey;
    // `complete` = COUNTED toward the streak (puzzle, or a streak-eligible Fritz
    // run) on every day, so a rejected/unverified Fritz day is never lit and
    // never extends the streak. `fritzCompleted` / `puzzleCompleted` stay
    // "played" (any completed run, eligible or not).
    const complete = isFuture ? false : entryCountsTowardStreak(entry);
    return {
      dateKey,
      label,
      fritzCompleted: isFuture ? false : entry.fritz,
      puzzleCompleted: isFuture ? false : entry.puzzle,
      complete,
      isToday: dateKey === todayDateKey,
      isFuture,
    };
  });

  const weeklyCompletedCount = week.filter((day) => day.complete).length;
  const todayComplete = entryCountsTowardStreak(completionMap[todayDateKey]);
  // Streak: either mode counts, but a Fritz run only counts when it is
  // streak-eligible (see isDailyFritzAttemptStreakEligible). The strip above
  // keeps showing every day the player played. A rejected run today simply
  // leaves today "open", so the streak anchors on yesterday.
  const streakDays = Object.keys(completionMap).filter((dateKey) =>
    entryCountsTowardStreak(completionMap[dateKey]),
  );
  const currentStreakCount = computeStreak(streakDays, todayDateKey).current;

  return {
    today: todayDateKey,
    week,
    weeklyCompletedCount,
    currentStreakCount,
    todayComplete,
  };
}
