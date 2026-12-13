import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePacificDayRollover } from '../hooks/usePacificDayRollover';
import { useAuth } from '../auth/useAuth';
import type { AppRoutesTournamentProps } from '../appRouteTypes';
import {
  loadDailyFritz,
  loadDailySummary,
  loadJourney,
  loadRanking,
  loadTournament,
} from './homeDataLoaders';
import { deriveDailyPuzzleFromSummary } from './homeNormalization';
import { calculateHomeMomentum } from './homeMomentum';
import { calculateWelcomeBack } from './homeWelcomeBack';
import { calculateHomePersonalization } from './homePersonalization';
import { buildHomeActivityTimeline } from './homeActivityTimeline';
import type {
  HomeCommandCenterModel,
  HomeIdentity,
  HomeSourceKey,
  HomeSourceState,
} from './homeTypes';

type TournamentHookState = AppRoutesTournamentProps['tournament'];

const ASYNC_KEYS: HomeSourceKey[] = [
  'dailySummary',
  'dailyFritz',
  'socialPresence',
  'socialActivity',
  'socialRivals',
  'ranking',
];

function emptySource<T>(status: HomeSourceState<T>['status']): HomeSourceState<T> {
  return { data: null, status, stale: false, error: null, fetchedAt: null };
}

function sourceStatus(model: HomeCommandCenterModel): Record<HomeSourceKey, HomeSourceState<unknown>['status']> {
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

function withDaily<K extends 'summary' | 'fritz' | 'puzzle'>(
  current: HomeCommandCenterModel,
  key: K,
  state: HomeCommandCenterModel['daily'][K],
  freshness?: HomeCommandCenterModel['freshness'],
): HomeCommandCenterModel {
  const updated = { ...current, daily: { ...current.daily, [key]: state }, ...(freshness ? { freshness } : {}) } as HomeCommandCenterModel;
  updated.sourceStatus = sourceStatus(updated);
  return updated;
}

function createInitialModel(identity: HomeIdentity, tournament: TournamentHookState): HomeCommandCenterModel {
  const guest = identity.kind === 'guest';
  const dailyStatus = 'loading';
  // Home renders no friends/feed/rivals, so they are never fetched here (they load on the
  // screens that show them). 'unavailable', not 'loading', so settle-gates can open.
  const socialStatus = 'unavailable';
  const rankingStatus = guest ? 'unavailable' : 'loading';
  const tournamentStatus = tournament.error ? 'error' : tournament.isLoading && !tournament.hasLoaded ? 'loading' : 'ready';
  const journeyStatus = 'loading';
  const model: HomeCommandCenterModel = {
    identity,
    daily: {
      summary: emptySource(dailyStatus),
      fritz: emptySource(guest ? 'unavailable' : dailyStatus),
      // Daily Puzzle Ladder retired (Puzzle Rush is the Daily Puzzle). No request of its own:
      // today's Rush state is derived from the daily summary, and only for signed-in players.
      puzzle: emptySource(guest ? 'unavailable' : dailyStatus),
    },
    social: {
      presence: emptySource(socialStatus),
      activity: emptySource(socialStatus),
      rivals: emptySource(socialStatus),
    },
    tournament: { ...emptySource(tournamentStatus), data: null },
    journey: emptySource(journeyStatus),
    stats: emptySource(rankingStatus),
    runtime: { data: { activeMatch: null, source: 'app-runtime-not-exposed' }, status: 'unavailable', stale: false, error: null, fetchedAt: null },
    continueItems: [],
    momentum: null,
    welcomeBack: null,
    activityTimeline: null,
    personalization: null,
    freshness: { generatedAt: Date.now(), stale: false },
    sourceStatus: {} as HomeCommandCenterModel['sourceStatus'],
  };
  model.sourceStatus = sourceStatus(model);
  return model;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useHomeCommandCenter(tournament: TournamentHookState): HomeCommandCenterModel {
  const { user, profile, loading: authLoading } = useAuth();
  const identity = useMemo<HomeIdentity>(() => ({
    kind: user ? 'authenticated' : 'guest',
    userId: user?.id ?? null,
    displayName: profile?.username ?? null,
  }), [profile?.username, user]);
  const [model, setModel] = useState(() => createInitialModel(identity, tournament));

  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    const controller = new AbortController();
    const startedAt = Date.now();

    // Carry previously loaded data over as `stale` so a refresh doesn't flash the
    // whole screen back to skeletons. Only ever for the *same* identity: on a
    // logout or a user switch the old data belongs to someone else and must go.
    // eslint-disable-next-line react-hooks/set-state-in-effect -- stale-data carry-over on refresh, keyed on identity; a functional update that must read current
    setModel((current) => {
      const next = createInitialModel(identity, tournament);
      const sameIdentity =
        current.identity.userId === identity.userId && current.identity.kind === identity.kind;
      if (!sameIdentity) return next;
      return {
        ...next,
        daily: {
          summary: current.daily.summary.data ? { ...current.daily.summary, stale: true } : next.daily.summary,
          fritz: current.daily.fritz.data ? { ...current.daily.fritz, stale: true } : next.daily.fritz,
          puzzle: current.daily.puzzle.data ? { ...current.daily.puzzle, stale: true } : next.daily.puzzle,
        },
        social: {
          presence: current.social.presence.data ? { ...current.social.presence, stale: true } : next.social.presence,
          activity: current.social.activity.data ? { ...current.social.activity, stale: true } : next.social.activity,
          rivals: current.social.rivals.data ? { ...current.social.rivals, stale: true } : next.social.rivals,
        },
        journey: current.journey.data ? { ...current.journey, stale: true } : next.journey,
        stats: current.stats.data ? { ...current.stats, stale: true } : next.stats,
      };
    });

    const commit = <T,>(section: keyof Pick<HomeCommandCenterModel, 'journey' | 'stats'>, data: T) => {
      if (cancelled || controller.signal.aborted) return;
      setModel((current) => {
        const updated = {
          ...current,
          [section]: { data, status: 'ready' as const, stale: false, error: null, fetchedAt: Date.now() },
          freshness: { generatedAt: startedAt, stale: false },
        } as HomeCommandCenterModel;
        updated.sourceStatus = sourceStatus(updated);
        return updated;
      });
    };
    const fail = (section: keyof Pick<HomeCommandCenterModel, 'journey' | 'stats'>, error: unknown) => {
      if (cancelled || controller.signal.aborted) return;
      setModel((current) => {
        const previous = current[section];
        const updated = {
          ...current,
          [section]: { ...previous, status: 'error' as const, stale: Boolean(previous.data), error: errorMessage(error) },
        } as HomeCommandCenterModel;
        updated.sourceStatus = sourceStatus(updated);
        return updated;
      });
    };
    const commitDaily = <T extends 'summary' | 'fritz' | 'puzzle'>(key: T, data: HomeCommandCenterModel['daily'][T]['data']) => {
      if (cancelled || controller.signal.aborted) return;
      setModel((current) => withDaily(current, key, { data, status: 'ready' as const, stale: false, error: null, fetchedAt: Date.now() } as HomeCommandCenterModel['daily'][T], { generatedAt: startedAt, stale: false }));
    };
    const failDaily = (key: 'summary' | 'fritz' | 'puzzle', error: unknown) => {
      if (cancelled || controller.signal.aborted) return;
      setModel((current) => withDaily(current, key, { ...current.daily[key], status: 'error' as const, stale: Boolean(current.daily[key].data), error: errorMessage(error) } as HomeCommandCenterModel['daily'][typeof key]));
    };

    // Puzzle Rush completion rides on the summary response (no extra request). Signed-out
    // players keep the `unavailable` puzzle source created above.
    const commitPuzzleFromSummary = (summary: Parameters<typeof deriveDailyPuzzleFromSummary>[0]) => {
      if (!identity.userId) return;
      const puzzle = deriveDailyPuzzleFromSummary(summary);
      if (puzzle) commitDaily('puzzle', puzzle);
      else failDaily('puzzle', new Error('Daily Puzzle status unavailable'));
    };

    // These calls have no data dependency and are intentionally started together.
    void Promise.allSettled([
      loadDailySummary()
        .then((data) => {
          commitDaily('summary', data);
          commitPuzzleFromSummary(data);
        })
        .catch((error) => {
          failDaily('summary', error);
          if (identity.userId) failDaily('puzzle', error);
        }),
      ...(identity.userId
        ? [loadDailyFritz(true).then((data) => commitDaily('fritz', data)).catch((error) => failDaily('fritz', error))]
        : []),
      ...(identity.userId
        ? [
            loadRanking(identity.userId).then((data) => commit('stats', data)).catch((error) => fail('stats', error)),
          ]
        : []),
      loadJourney().then((data) => commit('journey', data)).catch((error) => fail('journey', error)),
    ]);

    return () => {
      cancelled = true;
      controller.abort();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps -- identity/tournament are captured in the functional setState; the effect keys on the refresh trigger
  }, [
    authLoading,
    identity.kind,
    identity.userId,
  ]);

  // Daily sources, on demand (Retry) and at the Pacific day rollover. Previously loaded data is kept as `stale`
  // while the request runs and when it fails, so a card can keep a same-day answer; the Fritz card itself
  // discards data whose run date is not today. One in-flight request per source; they are independent.
  const inFlight = useRef<{ fritz: Promise<boolean> | null; summary: Promise<boolean> | null }>({ fritz: null, summary: null });
  const userId = identity.userId;
  const updateDaily = useCallback(<K extends 'summary' | 'fritz' | 'puzzle'>(
    key: K,
    patch: (previous: HomeCommandCenterModel['daily'][K]) => HomeCommandCenterModel['daily'][K],
  ) => {
    setModel((current) => (current.identity.userId === userId ? withDaily(current, key, patch(current.daily[key] as never) as never) : current));
  }, [userId]);
  const startRefresh = useCallback((key: 'fritz' | 'summary', work: () => Promise<boolean>): Promise<boolean> => {
    if (!userId) return Promise.resolve(true);
    const existing = inFlight.current[key];
    if (existing) return existing;
    const run = work().finally(() => { inFlight.current[key] = null; });
    inFlight.current[key] = run;
    return run;
  }, [userId]);
  // A retry from 'error' is a refresh in flight: carried data goes back to 'ready'+stale (old-day data then reads as loading).
  const beginRefresh = <T,>(previous: HomeSourceState<T>): HomeSourceState<T> => ({
    ...previous,
    stale: Boolean(previous.data),
    status: previous.data ? (previous.status === 'error' ? 'ready' : previous.status) : 'loading',
    error: null,
  });
  const refreshDailyFritz = useCallback((): Promise<boolean> => startRefresh('fritz', () => {
    updateDaily('fritz', beginRefresh);
    return loadDailyFritz(true).then(
      (data) => { updateDaily('fritz', () => ({ data, status: 'ready', stale: false, error: null, fetchedAt: Date.now() })); return true; },
      (error) => { updateDaily('fritz', (previous) => ({ ...previous, status: 'error', stale: Boolean(previous.data), error: errorMessage(error) })); return false; },
    );
  }), [startRefresh, updateDaily]);
  // The summary also carries today's Puzzle Rush state, so one request refreshes both (as on first load).
  const refreshDailySummary = useCallback((): Promise<boolean> => startRefresh('summary', () => {
    updateDaily('summary', beginRefresh);
    return loadDailySummary().then(
      (data) => {
        updateDaily('summary', () => ({ data, status: 'ready', stale: false, error: null, fetchedAt: Date.now() }));
        const puzzle = deriveDailyPuzzleFromSummary(data);
        updateDaily('puzzle', (previous) => (puzzle
          ? { data: puzzle, status: 'ready', stale: false, error: null, fetchedAt: Date.now() }
          : { ...previous, status: 'error', stale: Boolean(previous.data), error: 'Daily Puzzle status unavailable' }));
        return true;
      },
      (error) => {
        updateDaily('summary', (previous) => ({ ...previous, status: 'error', stale: Boolean(previous.data), error: errorMessage(error) }));
        updateDaily('puzzle', (previous) => ({ ...previous, status: 'error', stale: Boolean(previous.data), error: errorMessage(error) }));
        return false;
      },
    );
  }), [startRefresh, updateDaily]);

  usePacificDayRollover(
    async () => {
      const results = await Promise.all([refreshDailyFritz(), refreshDailySummary()]);
      return results.every(Boolean);
    },
    { enabled: !authLoading && Boolean(identity.userId) },
  );

  // Synchronize tournament properties when they update, without triggering network refetches.
  useEffect(() => {
    let cancelled = false;
    const tournamentStatus = tournament.error
      ? 'error'
      : tournament.isLoading && !tournament.hasLoaded
      ? 'loading'
      : 'ready';

    if (tournamentStatus === 'ready') {
      loadTournament({
        upcoming: tournament.upcoming,
        registrations: tournament.registrations,
        activeTournamentId: tournament.activeTournamentId,
        tournamentPhase: tournament.tournamentPhase,
        recoveryMatch: tournament.recoveryMatch
          ? {
              matchId: tournament.recoveryMatch.matchId,
              tournamentId: tournament.recoveryMatch.tournamentId,
              round: tournament.recoveryMatch.round,
              opponentId: tournament.recoveryMatch.opponentId,
              opponentUsername: tournament.recoveryMatch.opponentUsername,
              matchStatus: tournament.recoveryMatch.matchStatus,
              readyDeadlineAt: tournament.recoveryMatch.readyDeadlineAt,
            }
          : null,
      })
        .then((data) => {
          if (cancelled) return;
          setModel((current) => {
            const updated = {
              ...current,
              tournament: { data, status: 'ready' as const, stale: false, error: null, fetchedAt: Date.now() },
            } as HomeCommandCenterModel;
            updated.sourceStatus = sourceStatus(updated);
            return updated;
          });
        })
        .catch((error) => {
          if (cancelled) return;
          setModel((current) => {
            const updated = {
              ...current,
              tournament: { ...current.tournament, status: 'error' as const, error: errorMessage(error) },
            } as HomeCommandCenterModel;
            updated.sourceStatus = sourceStatus(updated);
            return updated;
          });
        });
    } else {
      // Mirrors the tournament status straight from props; there is nothing to
      // await, so the update is intentionally synchronous.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setModel((current) => {
        const updated = {
          ...current,
          tournament: {
            ...current.tournament,
            status: tournamentStatus as 'error' | 'loading',
            error: tournament.error ? errorMessage(tournament.error) : null,
          },
        } as HomeCommandCenterModel;
        updated.sourceStatus = sourceStatus(updated);
        return updated;
      });
    }

    return () => {
      cancelled = true;
    };
  }, [
    tournament.activeTournamentId,
    tournament.error,
    tournament.hasLoaded,
    tournament.isLoading,
    tournament.recoveryMatch,
    tournament.registrations,
    tournament.tournamentPhase,
    tournament.upcoming,
  ]);

  const result = model.identity.userId === (identity.userId ?? null) && model.identity.kind === identity.kind
    ? model
    : createInitialModel(identity, tournament);
  return useMemo(
    () => {
      // eslint-disable-next-line react-hooks/purity -- Date.now() stamps when this model snapshot was generated; consumed by the async load, not rendered
      const generatedAt = Date.now();
      const activityTimeline = buildHomeActivityTimeline(result, generatedAt);
      const modelWithTimeline = { ...result, activityTimeline };
      const personalization = calculateHomePersonalization(modelWithTimeline, generatedAt);
      return {
        ...modelWithTimeline,
        refreshDailyFritz,
        personalization,
        momentum: calculateHomeMomentum(modelWithTimeline, generatedAt),
        welcomeBack: calculateWelcomeBack({ model: modelWithTimeline, lastVisitAt: null }, generatedAt),
      };
    },
    [result, refreshDailyFritz],
  );
}

export { ASYNC_KEYS };
