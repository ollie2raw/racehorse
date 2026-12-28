import type { Dispatch, SetStateAction } from 'react';
import { loadDailyFritz, loadDailySummary } from './homeDataLoaders';
import { deriveDailyPuzzleFromSummary } from './homeNormalization';
import type { DailyFritzModel, DailySummaryBaseModel, HomeCommandCenterModel, HomeSourceKey, HomeSourceState } from './homeTypes';

type DailyKey = 'summary' | 'fritz' | 'puzzle';
type Daily<K extends DailyKey> = HomeCommandCenterModel['daily'][K];

export function sourceStatus(model: HomeCommandCenterModel): Record<HomeSourceKey, HomeSourceState<unknown>['status']> {
  return {
    dailySummary: model.daily.summary.status,
    dailyFritz: model.daily.fritz.status,
    dailyPuzzle: model.daily.puzzle.status,
    socialPresence: model.social.presence.status,
    socialActivity: model.social.activity.status,
    socialRivals: model.social.rivals.status,
    tournament: model.tournament.status,
    journey: model.journey.status,
    ranking: model.stats.status,
    runtime: model.runtime.status,
  };
}

/**
 * The strip's streak and the Fritz streak share one server rule, and the strip counts every Fritz day plus Puzzle Rush days. So for one day the
 * strip's streak is never honestly below the Fritz streak: if it is, the summary is stale or was answered as signed out, and must not be shown.
 */
export function isBelowFritzStreak(
  summary: Pick<DailySummaryBaseModel, 'dateKey' | 'currentStreakCount'>,
  fritz: Pick<DailyFritzModel, 'runDate' | 'streak'>,
): boolean {
  return summary.dateKey !== null && summary.dateKey === fritz.runDate
    && fritz.streak !== null && summary.currentStreakCount !== null && summary.currentStreakCount < fritz.streak;
}

export function withDaily<K extends DailyKey>(
  current: HomeCommandCenterModel,
  key: K,
  state: Daily<K>,
  freshness?: HomeCommandCenterModel['freshness'],
): HomeCommandCenterModel {
  const updated = { ...current, daily: { ...current.daily, [key]: state }, ...(freshness ? { freshness } : {}) } as HomeCommandCenterModel;
  const { summary, fritz } = updated.daily;
  // Only a same-day comparison may set or clear the flag: at midnight the new Fritz day must not un-hide yesterday's wrong number.
  if (summary.data && fritz.data && summary.data.dateKey === fritz.data.runDate && (summary.data.belowFritzStreak || !summary.data.historyUnavailable)) {
    const { belowFritzStreak: _was, historyUnavailable: _hidden, ...data } = summary.data;
    updated.daily = {
      ...updated.daily,
      summary: { ...summary, data: isBelowFritzStreak(data, fritz.data) ? { ...data, belowFritzStreak: true, historyUnavailable: true } : data },
    };
  }
  updated.sourceStatus = sourceStatus(updated);
  return updated;
}

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
const ready = <T,>(data: T): HomeSourceState<T> => ({ data, status: 'ready', stale: false, error: null, fetchedAt: Date.now() });
const failed = <T,>(previous: HomeSourceState<T>, error: unknown): HomeSourceState<T> =>
  ({ ...previous, status: 'error', stale: Boolean(previous.data), error: typeof error === 'string' ? error : message(error) });
// A retry from 'error' is a refresh in flight: carried data goes back to 'ready'+stale (old-day data then reads as loading).
const refreshing = <T,>(previous: HomeSourceState<T>): HomeSourceState<T> => ({
  ...previous,
  stale: Boolean(previous.data),
  status: previous.data ? (previous.status === 'error' ? 'ready' : previous.status) : 'loading',
  error: null,
});

/**
 * Daily sources refreshed on demand (Retry) and at the Pacific day rollover. Previously loaded data is kept as
 * `stale` while the request runs and when it fails, so a card can keep a same-day answer. One in-flight request
 * per source; the sources are independent. Plain functions (not a hook) so they stay out of the React Compiler's
 * memoisation overhead and the Home chunk.
 */
export function createDailyRefresher(setModel: Dispatch<SetStateAction<HomeCommandCenterModel>>, userId: string | null) {
  const inFlight: { fritz: Promise<boolean> | null; summary: Promise<boolean> | null } = { fritz: null, summary: null };
  const update = <K extends DailyKey>(key: K, patch: (previous: Daily<K>) => Daily<K>) =>
    setModel((current) => (current.identity.userId === userId ? withDaily(current, key, patch(current.daily[key])) : current));
  const start = (key: 'fritz' | 'summary', work: () => Promise<boolean>): Promise<boolean> => {
    if (!userId) return Promise.resolve(true);
    inFlight[key] ??= work().finally(() => { inFlight[key] = null; });
    return inFlight[key]!;
  };

  const fritz = () => start('fritz', () => {
    update('fritz', refreshing);
    return loadDailyFritz(true).then(
      (data) => { update('fritz', () => ready(data)); return true; },
      (error) => { update('fritz', (previous) => failed(previous, error)); return false; },
    );
  });
  // The summary also carries today's Puzzle Rush state, so one request refreshes both (as on first load).
  const summary = () => start('summary', () => {
    update('summary', refreshing);
    return loadDailySummary({ fresh: true }).then(
      (data) => {
        update('summary', () => ready(data));
        // Read back from the model: a summary that withDaily hid cannot answer for Puzzle Rush either.
        setModel((current) => {
          if (current.identity.userId !== userId) return current;
          const puzzle = deriveDailyPuzzleFromSummary(current.daily.summary.data ?? data);
          return withDaily(current, 'puzzle', puzzle ? ready(puzzle) : failed(current.daily.puzzle, 'Puzzle Rush status unavailable'));
        });
        return true;
      },
      (error) => {
        update('summary', (previous) => failed(previous, error));
        update('puzzle', (previous) => failed(previous, error));
        return false;
      },
    );
  });

  return { fritz, summary, all: async () => (await Promise.all([fritz(), summary()])).every(Boolean) };
}
