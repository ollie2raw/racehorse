import type { HomeDailySummaryResponse } from '../features/daily/homeDailySummaryApi';

/**
 * The streak the Rush hub shows.
 *
 * Home's streak comes from `/api/home/daily-summary`: a day counts when Daily
 * Fritz **or** the Daily Puzzle (Rush, plus frozen Ladder history) was done,
 * anchored on today if complete, otherwise yesterday. `/api/puzzle-rush/today`
 * walks the same anchoring but only over Rush days, so a Fritz-only day broke
 * its streak and the two screens disagreed.
 *
 * There is one streak. The hub reuses Home's number rather than calculating a
 * second one; the Rush-only `/today` value is a fallback for when the summary
 * could not be read (the hub must still render offline-ish).
 */
export function resolveHubStreak(
  summary: Pick<HomeDailySummaryResponse, 'currentStreakCount' | 'warning'> | undefined,
  rushTodayStreakDays: number | undefined,
): number {
  // A summary the server flagged as unable to read history reports a streak of 0 that is not real.
  const usable = summary && !summary.warning && Number.isFinite(summary.currentStreakCount);
  if (usable) return summary.currentStreakCount;
  return rushTodayStreakDays ?? 0;
}
