import { apiGetOrThrow } from '../../api/client';

export interface HomeDailySummaryWeekDay {
  dateKey: string;
  label: string;
  fritzCompleted: boolean;
  puzzleCompleted: boolean;
  complete: boolean;
  isToday: boolean;
  isFuture: boolean;
}

export interface HomeDailySummaryResponse {
  ok: true;
  today: string;
  week: HomeDailySummaryWeekDay[];
  weeklyCompletedCount: number;
  currentStreakCount: number;
  todayComplete: boolean;
  /** Today's official Puzzle Rush score for the signed-in player. Absent on older servers, null when there is none. */
  puzzleScoreToday?: number | null;
  /** Set when the server could not read completion history (e.g. 'completion_history_unavailable'); the streak is then not trustworthy. */
  warning?: string;
}

/** `fresh` bypasses the browser HTTP cache (the server sends private max-age=60), e.g. right after finishing a run. */
export async function getHomeDailySummary(options?: { fresh?: boolean }): Promise<HomeDailySummaryResponse> {
  return apiGetOrThrow<HomeDailySummaryResponse>(
    '/api/home/daily-summary',
    options?.fresh ? { cache: 'no-store' } : undefined,
  );
}
