import { useEffect, useMemo, useState } from 'react';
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
import { createDailyRefresher, sourceStatus, summaryContradictsFritz, withDaily } from './homeDailyRefresh';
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
      // Puzzle Rush Ladder retired (Puzzle Rush replaced it). No request of its own:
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

const errorStatus = (error: unknown): number | null => {
  const status = (error as { status?: unknown } | null)?.status;
  return typeof status === 'number' ? status : null;
};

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
      setModel((current) => withDaily(current, key, { ...current.daily[key], status: 'error' as const, stale: Boolean(current.daily[key].data), error: errorMessage(error), errorStatus: errorStatus(error) } as HomeCommandCenterModel['daily'][typeof key]));
    };

    // Puzzle Rush completion rides on the summary response (no extra request). Signed-out
    // players keep the `unavailable` puzzle source created above.
    const commitPuzzleFromSummary = (summary: Parameters<typeof deriveDailyPuzzleFromSummary>[0]) => {
      if (!identity.userId) return;
      const puzzle = deriveDailyPuzzleFromSummary(summary);
      if (puzzle) commitDaily('puzzle', puzzle);
      else failDaily('puzzle', new Error('Puzzle Rush status unavailable'));
    };

    // These calls have no data dependency and are intentionally started together.
    const summaryRequest = loadDailySummary();
    const fritzRequest = identity.userId ? loadDailyFritz(true) : null;
    void Promise.allSettled([
      summaryRequest
        .then((data) => {
          commitDaily('summary', data);
          commitPuzzleFromSummary(data);
        })
        .catch((error) => {
          failDaily('summary', error);
          if (identity.userId) failDaily('puzzle', error);
        }),
      ...(fritzRequest
        ? [
            fritzRequest.then((data) => commitDaily('fritz', data)).catch((error) => failDaily('fritz', error)),
            // A summary that contradicts Daily Fritz (withDaily hides it) is asked for once more, past the browser cache.
            Promise.all([summaryRequest, fritzRequest]).then(async ([summary, fritz]) => {
              if (cancelled || !summaryContradictsFritz(summary, fritz)) return;
              const again = await loadDailySummary({ fresh: true }).catch(() => summary);
              commitDaily('summary', again);
              commitPuzzleFromSummary(summaryContradictsFritz(again, fritz) ? { ...again, historyUnavailable: true } : again);
            }),
          ]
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

  // Daily sources, on demand (Retry) and at the Pacific day rollover; see homeDailyRefresh.ts.
  const userId = identity.userId;
  const refresher = useMemo(() => createDailyRefresher(setModel, userId), [userId]);
  const refreshDailyFritz = refresher.fritz;
  const refreshDaily = refresher.all;

  usePacificDayRollover(refresher.all, { enabled: !authLoading && Boolean(userId) });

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
  // momentum / welcomeBack / activityTimeline / personalization stay null: nothing on Home reads them, and computing
  // them every render cost ~13 kB in the Home chunk. The pure calculators remain (and are tested) for when a surface needs them.
  return useMemo(() => ({ ...result, authLoading, refreshDailyFritz, refreshDaily }), [result, authLoading, refreshDailyFritz, refreshDaily]);
}

export { ASYNC_KEYS };
