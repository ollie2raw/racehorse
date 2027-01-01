import { Component, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { isChunkLoadFailure, reloadApp } from '../debug/moduleImportRecovery';
import { retryableLazy, resetFailedLazyImports } from '../routes/retryableLazy';
import { Button } from '../components/primitives';
import { useAsyncData } from '../hooks/useAsyncData';
import { useAuth } from '../auth/useAuth';
import { fetchPuzzleRushToday, startPuzzleRush } from './api';
import { PuzzleRushHubView } from './PuzzleRushHubView';
import { getHomeDailySummary } from '../features/daily/homeDailySummaryApi';
import { resolveHubStreak } from './rushHubStreak';
import { isStaleResumedRun } from './rushStaleRun';
import { getLocalDateKey } from '../dailyPuzzle/date';
import type { AppMode } from '../types';
import { usePacificDayRollover } from '../hooks/usePacificDayRollover';
import { usePendingRushCompletion } from './usePendingRushCompletion';
import type { PuzzleRushStage, PuzzleRushStartResponse } from './types';
import './puzzleRush.css';
import { useGameplayPresentation } from '../presentation/gameplayPresentation';
import { usePageTitle } from '../utils/usePageTitle';
import { isGuestPlayEnabled } from '../config/guestPlayFeature';
import { isGuestUser } from '../auth/guestSession';
import { GUEST_PLAY_FUNNEL_ON } from '../config/guestPlayFunnelFeature';
import { GUEST_FUNNEL_COPY } from '../guestFunnel/guestFunnelCopy';

// The play loop and the leaderboard are only needed once a run starts or the
// board opens, so they stay off the hub's first load. The hub warms the run
// chunk in the background, so starting a run does not wait on the network.
const loadActiveRun = () => import('./PuzzleRushActiveRun').then((m) => ({ default: m.PuzzleRushActiveRun }));
const PuzzleRushActiveRun = retryableLazy(loadActiveRun);
const PuzzleRushLeaderboardScreen = retryableLazy(() =>
  import('./PuzzleRushLeaderboardScreen').then((m) => ({ default: m.PuzzleRushLeaderboardScreen })),
);

/**
 * A lazy chunk that fails to load (offline, stale deploy) must not strand the
 * player: offer a plain retry and a way back. A finished run's save record
 * lives in storage, independent of this UI.
 */
class ChunkLoadGuard extends Component<
  { children: ReactNode; onBack: () => void },
  { failed: boolean; error: unknown; retried: boolean }
> {
  state = { failed: false, error: null as unknown, retried: false };
  static getDerivedStateFromError(error: unknown) {
    return { failed: true, error };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    // Only a failed chunk load is ours to handle. A genuine render error must
    // reach the app's ErrorBoundary (Sentry, onError), not hide behind a retry.
    if (!isChunkLoadFailure(this.state.error)) throw this.state.error;
    const { retried } = this.state;
    return (
      <div className="screen puzzle-rush-results-screen">
        <div className="pr-results pr-results--pending" role="alert" data-ui="rush-chunk-failed">
          <span className="pr-results__eyebrow">This screen didn&apos;t load.</span>
          {retried ? (
            <p data-ui="rush-chunk-still-failing">
              Still not loading. Reload the app to fetch a fresh copy.
            </p>
          ) : null}
          {/* Some browsers cache a failed import(), so Try again may not recover; Reload app always does. */}
          <Button
            type="button"
            variant={retried ? 'secondary' : 'primary'}
            data-ui="rush-chunk-retry"
            onClick={() => {
              resetFailedLazyImports();
              this.setState({ failed: false, error: null, retried: true });
            }}
          >
            Try again
          </Button>
          <Button
            type="button"
            variant={retried ? 'primary' : 'secondary'}
            data-ui="rush-chunk-reload"
            onClick={() => reloadApp()}
          >
            Reload app
          </Button>
          <Button type="button" variant="ghost" data-ui="rush-chunk-back" onClick={this.props.onBack}>
            Back
          </Button>
        </div>
      </div>
    );
  }
}

const chunkFallback = <div className="screen puzzle-rush-results-screen" aria-busy="true" />;

type Phase = 'intro' | 'starting' | 'running' | 'error' | 'leaderboard';

export interface PuzzleRushScreenProps {
  onBack: () => void;
  onNavigate?: (mode: AppMode) => void;
  /** Opens the auth modal; the hub's primary CTA calls it when nobody is signed in. */
  onOpenAuth?: () => void;
  onSignOut?: () => void;
}

/**
 * Stage shape shown on the hub before a run exists. The server sends the real
 * plan with the run; this only has to describe the arc.
 */
const FALLBACK_STAGES: PuzzleRushStage[] = [
  { key: 'warm_up', label: 'Warm-Up', fromOrdinal: 1, toOrdinal: 3, maxPointsPerPuzzle: 100, puzzleCount: 3 },
  { key: 'building', label: 'Building', fromOrdinal: 4, toOrdinal: 8, maxPointsPerPuzzle: 250, puzzleCount: 5 },
  { key: 'master', label: 'Master', fromOrdinal: 9, toOrdinal: 15, maxPointsPerPuzzle: 500, puzzleCount: 7 },
];

export function PuzzleRushScreen({ onBack, onNavigate, onOpenAuth, onSignOut }: PuzzleRushScreenProps) {
  usePageTitle('Puzzle Rush');
  const { user, profile, loading: authLoading, ensureGuestSession } = useAuth();
  const signedOut = !authLoading && !user;
  const guestPlayAvailable = signedOut && isGuestPlayEnabled();
  const [guestError, setGuestError] = useState<string | null>(null);
  const [phase, setPhase] = useState<Phase>('intro');
  const [startResponse, setStartResponse] = useState<PuzzleRushStartResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  useGameplayPresentation(phase === 'running' && Boolean(startResponse));
  // Bumped when a run finishes, so returning to the hub re-reads /today and
  // the new personal best / streak show without a hard refresh.
  const [todayNonce, setTodayNonce] = useState(0);
  // Bumped by the Pacific-midnight rollover so the Home-summary streak refetches too.
  const [rolloverNonce, setRolloverNonce] = useState(0);

  // Soft fetch: a hub that cannot read its stats still has to let you play, so
  // an error is ignored and the last good `today` (if any) stays on screen.
  // `todayFetchOkRef` lets the midnight rollover hook learn whether its refetch
  // worked (useAsyncData swallows the error into `error`), so it can retry.
  const todayFetchOkRef = useRef<boolean | null>(null);
  // Only the newest fetch may write the ref: an older, superseded fetch that
  // settles late must not overwrite the newer one's verdict.
  const todayFetchSeqRef = useRef(0);
  const { data: today, refetch: refetchToday } = useAsyncData(
    async () => {
      const seq = ++todayFetchSeqRef.current;
      try {
        const result = await fetchPuzzleRushToday();
        if (seq === todayFetchSeqRef.current) todayFetchOkRef.current = true;
        return result;
      } catch (err) {
        if (seq === todayFetchSeqRef.current) todayFetchOkRef.current = false;
        throw err;
      }
    },
    // The signed-in user is a dependency: stats read while signed out are not the player's, so signing in re-reads them.
    [todayNonce, user?.id ?? null],
    { enabled: phase === 'intro' && !authLoading },
  );

  // A hub left open across Pacific midnight must re-read /today (new day: no
  // "played today", streak may lapse). Only the hub shows these stats.
  usePacificDayRollover(
    async () => {
      todayFetchOkRef.current = null;
      setRolloverNonce((n) => n + 1);
      await refetchToday();
      // null = superseded by a newer fetch that will report for itself.
      return todayFetchOkRef.current !== false;
    },
    { enabled: phase === 'intro' },
  );

  // The streak is Home's streak (Fritz or puzzle day), not a Rush-only count.
  // After a run (todayNonce > 0) the refetch bypasses the browser HTTP cache so the new streak shows.
  const { data: dailySummary, loading: dailySummaryLoading } = useAsyncData(
    () => getHomeDailySummary({ fresh: todayNonce > 0 || rolloverNonce > 0 || Boolean(user) }),
    [todayNonce, rolloverNonce, user?.id ?? null],
    { enabled: phase === 'intro' && !authLoading },
  );
  // A run left open earlier, too old to ever be scored: held back so the hub
  // can say so before the player spends a run's worth of time on it.
  const [staleRunHeld, setStaleRunHeld] = useState(false);

  // A finished run that never got a server answer (unmounted or reloaded) is
  // recovered here, from the hub, and the stats re-read once it lands.
  const { pendingSave, retryPendingSave, dismissPendingSave } = usePendingRushCompletion({
    userId: profile?.id,
    enabled: phase === 'intro',
    onSettled: () => setTodayNonce((n) => n + 1),
  });

  // Warm the run chunk while the hub is idle; a failure here is silent (the
  // real load on start retries and shows the retry panel).
  useEffect(() => {
    if (phase !== 'intro') return;
    const id = window.setTimeout(() => void loadActiveRun().catch(() => {}), 300);
    return () => window.clearTimeout(id);
  }, [phase]);

  const beginRun = useCallback(async () => {
    setPhase('starting');
    setError(null);
    try {
      // One request: the whole run and its stage plan. Nothing is fetched again
      // until the run ends.
      const response = await startPuzzleRush();
      setStartResponse(response);
      if (isStaleResumedRun(response, response.config)) {
        setStaleRunHeld(true);
        setPhase('intro');
        return;
      }
      setPhase('running');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Could not start Puzzle Rush.');
      setPhase('error');
    }
  }, []);

  // "Play as guest": make the session, then go straight into the run, so the visitor taps once.
  const beginGuestRun = useCallback(async () => {
    setGuestError(null);
    setPhase('starting');
    const { error: sessionError } = await ensureGuestSession();
    if (sessionError) {
      setGuestError(sessionError);
      setPhase('intro');
      return;
    }
    await beginRun();
  }, [beginRun, ensureGuestSession]);

  if (phase === 'leaderboard') {
    return (
      <ChunkLoadGuard onBack={() => setPhase('intro')}>
        <Suspense fallback={chunkFallback}>
          <PuzzleRushLeaderboardScreen
            onBack={() => setPhase('intro')}
            onNavigate={onNavigate}
            currentUsername={profile?.username ?? null}
          />
        </Suspense>
      </ChunkLoadGuard>
    );
  }

  if (phase === 'running' && startResponse) {
    const leaveRun = () => {
      // Returning to the hub after a run: refresh the stats it shows.
      setStartResponse(null);
      setTodayNonce((n) => n + 1);
      setPhase('intro');
    };
    return (
      <ChunkLoadGuard onBack={leaveRun}>
        <Suspense fallback={chunkFallback}>
          <PuzzleRushActiveRun
            key={startResponse.run.id}
            start={startResponse}
            userId={profile?.id}
            onBack={leaveRun}
            onPlayAgain={() => {
              setStartResponse(null);
              setTodayNonce((n) => n + 1);
              void beginRun();
            }}
          />
        </Suspense>
      </ChunkLoadGuard>
    );
  }

  return (
    <PuzzleRushHubView
      viewModel={{
        runDate: today?.runDate ?? getLocalDateKey(),
        personalBest: today?.personalBest ?? null,
        // While the summary is in flight (or failed) show /today's value rather than 0 or a pre-run value.
        streakDays: resolveHubStreak(dailySummaryLoading ? undefined : dailySummary, today?.streakDays),
        playedToday: today?.playedToday ?? false,
        officialInvalidated: today?.officialRunStatus === 'invalidated',
        stages: FALLBACK_STAGES,
        baseSeconds: 120,
        startPending: phase === 'starting',
        error,
        staleRunNotice: staleRunHeld,
        pendingSave,
        signedOut,
        guestFunnelNote: GUEST_PLAY_FUNNEL_ON && !guestPlayAvailable ? GUEST_FUNNEL_COPY.rushNote : null,
        guestPlayAvailable,
        guestError,
        isGuest: isGuestUser(user),
        latestGuestScore: isGuestPlayEnabled() ? today?.latestGuestRun?.totalScore ?? null : null,
      }}
      actions={{
        onBack,
        onStart: () => {
          if (staleRunHeld && startResponse) {
            setStaleRunHeld(false);
            setPhase('running');
            return;
          }
          void (guestPlayAvailable ? beginGuestRun() : beginRun());
        },
        onNavigate,
        onOpenAuth,
        onSignOut,
        onOpenLeaderboard: () => setPhase('leaderboard'),
        onRetryPendingSave: retryPendingSave,
        onDismissPendingSave: dismissPendingSave,
      }}
    />
  );
}

export default PuzzleRushScreen;
