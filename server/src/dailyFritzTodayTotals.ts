import { isDailyFritzAttemptLeaderboardEligible, listDailyFritzAttemptsForDate, normalizeDailyFritzSetResult } from './http/stores/dailyFritzStore';
import type { DailyFritzAttemptRecord } from './http/stores/dailyFritzStore';
import { isDailyFritzNewcomerAttempt } from './dailyFritzNewcomerRamp';

/**
 * "Today in Daily Fritz": anonymous public totals for one run date. Integers and one rounded percent only; never an id, a name or a
 * per-player row.
 *
 * Rules (the PR description repeats them):
 * - Only completed, VERIFIED sets count (the same verification test the ranked board uses, minus its warm-up exclusion).
 * - `sets_finished` includes newcomer warm-up sets. `scored_sets`, `beat_fritz_percent` and `skunks` exclude them: warm-ups play
 *   Standard Fritz, so counting them would inflate the share of players who beat Fritz.
 * - `beat_fritz_percent` and `skunks` are null below DAILY_FRITZ_TODAY_TOTALS_MIN_SETS scored sets; a small sample would only show noise, and a single skunk on a tiny day could be attributed to one player.
 * - A skunk is a set in which the player skunked Fritz in any game, by the existing per-game `skunk`/`skunkBy` fields
 *   (loser under 30, see docs/daily-fritz-skunk-source-of-truth.md). A set counts once.
 */
export const DAILY_FRITZ_TODAY_TOTALS_MIN_SETS = 10;
const CACHE_TTL_MS = 60_000;

export type DailyFritzTodayTotals = {
  run_date: string;
  sets_finished: number;
  scored_sets: number;
  beat_fritz_percent: number | null;
  skunks: number | null;
};

export function isDailyFritzTodayTotalsEnabled(): boolean {
  return process.env.DAILY_FRITZ_TODAY_TOTALS_ENABLED !== 'false';
}

type TotalsAttempt = Pick<DailyFritzAttemptRecord, 'status' | 'result' | 'challengeId' | 'won'>;

export function computeDailyFritzTodayTotals(runDate: string, attempts: TotalsAttempt[]): DailyFritzTodayTotals {
  let setsFinished = 0;
  let scored = 0;
  let wins = 0;
  let skunks = 0;
  for (const attempt of attempts) {
    // challengeId null: skip only the ranked board's warm-up exclusion; every other eligibility rule stays.
    if (!isDailyFritzAttemptLeaderboardEligible({ status: attempt.status, result: attempt.result, challengeId: null })) continue;
    setsFinished += 1;
    if (isDailyFritzNewcomerAttempt({ challengeId: attempt.challengeId ?? null })) continue;
    scored += 1;
    if (attempt.won === true) wins += 1;
    const games = normalizeDailyFritzSetResult(attempt.result)?.games ?? [];
    if (games.some((game) => game.skunk === true && game.skunkBy === 'player')) skunks += 1;
  }
  return {
    run_date: runDate,
    sets_finished: setsFinished,
    scored_sets: scored,
    beat_fritz_percent: scored >= DAILY_FRITZ_TODAY_TOTALS_MIN_SETS ? Math.round((wins / scored) * 100) : null,
    // A lone skunk on a tiny day could be attributed to a known player: like the percent, hidden below the minimum.
    skunks: scored >= DAILY_FRITZ_TODAY_TOTALS_MIN_SETS ? skunks : null,
  };
}

const cache = new Map<string, { expiresAt: number; value: DailyFritzTodayTotals }>();
const inflight = new Map<string, Promise<DailyFritzTodayTotals>>();

export function resetDailyFritzTodayTotalsCacheForTests(): void {
  cache.clear();
  inflight.clear();
}

/** Cached 60 s per run date, one shared read for concurrent callers, failures never cached. The store read is capped (2,000 completed rows). */
export async function getDailyFritzTodayTotals(runDate: string, now: () => number = Date.now): Promise<DailyFritzTodayTotals> {
  const hit = cache.get(runDate);
  if (hit && hit.expiresAt > now()) return hit.value;
  const pending = inflight.get(runDate);
  if (pending) return pending;
  const read = (async () => {
    try {
      const value = computeDailyFritzTodayTotals(runDate, await listDailyFritzAttemptsForDate(runDate));
      for (const [key, entry] of cache) if (entry.expiresAt <= now()) cache.delete(key);
      cache.set(runDate, { expiresAt: now() + CACHE_TTL_MS, value });
      return value;
    } finally {
      inflight.delete(runDate);
    }
  })();
  inflight.set(runDate, read);
  return read;
}
