import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { prefersReducedMotion } from '../ui/motion';
import { useTournamentClockRecovery } from '../tournament/tournamentMatchClock';
import { clearTournamentGameContext } from '../tournament/tournamentAnalytics';
import {
  isMultiplayerPostGameReviewLocallyEligible,
  isPositionalCoachingProseEnabled,
  isPostGameReviewAudience,
} from '../training/pivotalReview/postGameReviewPolicy';
const GameReviewer = retryableLazy(() => (REVIEW_CODE_BUILT ? import('../analyzer/GameReviewer') : notBuilt('analyzer/GameReviewer')));
import type { BoardHandle } from '../components';
import type { GameAnalysis } from '../analyzer/moveAnalyzer';
import type { ReviewCoachingFacts } from '../analyzer/reviewCoachingFacts';
import type { ReviewPositionSnapshotV2 } from '@racehorse/game-core/review';
import {
  type MoveEntry,
  snapshotBoardState,
  cloneBoardState,
  toTileTuple,
} from '../game/moveLogger';
import {
  assertDisplayedOpenCountMatchesCanonical,
  computeOpenEndsSum,
} from '../game/openEndsGeometry';
import { isRenderableMultiplayerSnapshot } from './boardSnapshotGuards';
import { useRoomSocketSync } from './useRoomSocketSync';
import { useMultiplayerPresentation } from './useMultiplayerPresentation';
import { useLiveMatchSession } from '../match/session/useLiveMatchSession';
import { compactSingleRowLimit } from '../match/compactLandscape';
import { isNativeShell, measureRack, resolveLandscapeRackHalfWidth } from '../match/rackTileSizing';
import {
  findPlacedTile,
  getBoardEnds,
  getBoardTileCount,
} from '../match/boardSessionUtils';
import { normalizeRoomPlayers } from './protocol';
import type {
  MultiplayerLiveMatchRecoveryRuntime,
  MultiplayerRoomRecoverySetters,
} from './runtime/recoveryRuntime';
import type { MultiplayerLiveMatchRoomRuntime } from './runtime/roomRuntime';
import type { MultiplayerSessionRefsRuntime } from './runtime/gameplayRuntime';
import { useRenderProfiler } from '../debug/renderProfiler';
import {
  playMatchLoseSound,
  playMatchWinSound,
  playDrawSound,
} from '../utils/sound';
import { playHaptic } from '../utils/haptics';
import {
  publishGameSnapshot,
  resetGameSnapshot,
  type MultiplayerGameRouteProps,
  type MultiplayerGameSnapshot,
} from './multiplayerGameSnapshot';
import type {
  MultiplayerShellDelegates,
  MultiplayerGameShellProps,
} from './multiplayerGameShellTypes';
import { reportOptionalChunkFailure } from '../utils/optionalChunk';
import { useReviewWorkerBatch } from '../modules/review/useReviewWorkerBatch';
import { DEFAULT_REVIEW_COVERAGE_THRESHOLD, COMPLETION_REVIEW_DISPATCH_BUDGET } from '../modules/review/reviewEngineConfig';
import { createReviewCoachingFactsStore } from '../modules/review/reviewCoachingFactsStore';
import { usePostGameReviewAccess } from '../training/pivotalReview/usePostGameReviewAccess';
import { persistMultiplayerReview } from '../modules/review/multiplayerReviewPersistence';
import { retryableLazy } from '../routes/retryableLazy';
import { REVIEW_CODE_BUILT, notBuilt } from '../config/buildSurface';

function MultiplayerGameShellComponent({
  socket,
  joinedRoom,
  you,
  players,
  isConnected,
  showToast,
  connectionRecovery,
  setError,
  setPlayers,
  setFriendInvite,
  isMutedRef,
  trayCenterRef,
  authUser,
  authProfile,
  refreshAuthProfile,
  authProfileRef,
  supabaseEnabled,
  tournamentMatch,
  tournamentOpponentLabel,
  rejoinInFlightRef,
  sessionRuntime,
  schedulePlayerReadyRef,
  trySchedulePlayerReadyRef,
  maxSequenceRef,
  roomPlayersRef,
  resyncInFlightRef,
  resyncBufferedUpdateRef,
  resyncFlushRef,
  fetchGameState,
  applyRoomEventMeta,
  shellDelegatesRef,
  sharedGameplayRefs,
  setAbandonedMatchNotice,
  joinedRoomResponseRef,
}: MultiplayerGameShellProps) {
  const { roomRecoveryState, isRecoveringConnection, setRoomRecoveryState, setRoomRecoveryMessage } =
    connectionRecovery;

  const [scoreToast, setScoreToast] = useState<MultiplayerGameRouteProps['scoreToast']>(null);
  const [scoreTrackOpen, setScoreTrackOpen] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [multiplayerMoveLog, setMultiplayerMoveLog] = useState<MoveEntry[]>([]);
  const multiplayerMoveCounterRef = useRef(1);
  const multiplayerHandNumberRef = useRef(1);
  const previousStateForAnalysisRef = useRef<import('../types').GameState | null>(null);
  const [analyzerOpen, setAnalyzerOpen] = useState(false);
  const [currentAnalysis, setCurrentAnalysis] = useState<GameAnalysis | null>(null);
  const multiplayerReviewSnapshots = useMemo(
    () => multiplayerMoveLog.flatMap((entry) => (entry.reviewSnapshot ? [entry.reviewSnapshot] : [])),
    [multiplayerMoveLog],
  );
  const multiplayerReviewWorkerBatch = useReviewWorkerBatch(
    multiplayerReviewSnapshots,
    COMPLETION_REVIEW_DISPATCH_BUDGET,
    DEFAULT_REVIEW_COVERAGE_THRESHOLD,
  );
  const multiplayerDecisionIdByMoveNumber = useMemo(() => {
    const result = new Map<number, string>();
    for (const entry of multiplayerMoveLog) {
      if (entry.reviewSnapshot) result.set(entry.moveNumber, entry.reviewSnapshot.identifiers.decisionId);
    }
    return result;
  }, [multiplayerMoveLog]);
  const multiplayerSnapshotsByDecisionId = useMemo(() => {
    const map = new Map<string, ReviewPositionSnapshotV2>();
    for (const snapshot of multiplayerReviewSnapshots) {
      map.set(snapshot.identifiers.decisionId, snapshot);
    }
    return map;
  }, [multiplayerReviewSnapshots]);
  const multiplayerCoachingFactsStore = useMemo(() => {
    if (multiplayerReviewSnapshots.length === 0) return null;
    const decisionKey = multiplayerReviewSnapshots.map((s) => s.identifiers.decisionId).join(',');
    return createReviewCoachingFactsStore<ReviewCoachingFacts>(`mp:${decisionKey}`);
  }, [multiplayerReviewSnapshots]);
  const [handTileSize, setHandTileSize] = useState(44);
  const prevOppCountRef = useRef<number | null>(null);
  const [hudScorePulse, setHudScorePulse] = useState<Record<string, boolean>>({});
  const prevHudScoresRef = useRef<Record<string, number>>({});
  // MP-JIT-2 makes a scoring play two `state` transitions (optimistic, then the
  // authoritative echo ~45ms later). Returning clearTimeout as the effect's
  // cleanup let the second transition cancel the pulse reset, and that run sees
  // no score change so it armed no replacement — the pulse stuck on forever.
  // Hold the timer in a ref that only unmount clears. Same fix as 869e0712.
  const hudScorePulseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // The post-game rating refresh runs a ~13s retry ladder guarded for re-entry
  // by multiplayerRatingRefreshKeyRef. Cancelling it from the effect cleanup
  // killed it on any post-game `state` echo, and the key guard then made the
  // re-run early-return without starting a replacement — so `pending` never
  // cleared. Invalidate by run id instead: only a genuinely new key, or
  // unmount, retires an in-flight ladder.
  const multiplayerRatingRunIdRef = useRef(0);
  const prevMyHandLenRef = useRef(0);
  const boardRef = useRef<BoardHandle>(null);
  const confettiCanvasRef = useRef<HTMLCanvasElement>(null);
  const matchRecordKeyRef = useRef('');
  const prevGameOverRef = useRef(false);
  const scoreToastHideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scoreToastClearTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [multiplayerRatingBaseline, setMultiplayerRatingBaseline] = useState<number | null>(null);
  const [multiplayerRatingPending, setMultiplayerRatingPending] = useState(false);
  const multiplayerRatingRefreshKeyRef = useRef('');
  const previousMultiplayerGameOverRef = useRef(false);
  const multiplayerReviewPersistedKeyRef = useRef('');
  const multiplayerReviewCohortEnabled = usePostGameReviewAccess(
    isPostGameReviewAudience(authUser?.email) ? authUser?.id : null,
  );

  const appendMultiplayerMove = useCallback((entry: Omit<MoveEntry, 'moveNumber' | 'handNumber'>) => {
    const moveNumber =
      entry.player === 'you'
        ? multiplayerMoveCounterRef.current++
        : multiplayerMoveCounterRef.current;
    const handNumber = multiplayerHandNumberRef.current;
    setMultiplayerMoveLog((prev) => [...prev, { ...entry, moveNumber, handNumber }]);
  }, []);

  const liveMatchRoomRuntime = useMemo(
    (): MultiplayerLiveMatchRoomRuntime => ({
      maxSequenceRef,
      roomPlayersRef,
    }),
    [maxSequenceRef, roomPlayersRef],
  );

  const liveMatchRecoverySetters = useMemo(
    (): MultiplayerRoomRecoverySetters => ({
      setRoomRecoveryState,
      setRoomRecoveryMessage,
    }),
    [setRoomRecoveryMessage, setRoomRecoveryState],
  );

  const liveMatchSessionRefsRuntime = useMemo(
    (): MultiplayerSessionRefsRuntime => ({
      sessionRef: sessionRuntime.sessionRef,
      dispatchSession: sessionRuntime.dispatchSession as MultiplayerSessionRefsRuntime['dispatchSession'],
      schedulePlayerReadyRef,
      trySchedulePlayerReadyRef,
      isMutedRef,
    }),
    [isMutedRef, schedulePlayerReadyRef, sessionRuntime, trySchedulePlayerReadyRef],
  );

  const resetShellClientGameSessionRef = useRef<() => void>(() => {});

  const liveMatchRecoveryRuntime = useMemo(
    (): MultiplayerLiveMatchRecoveryRuntime => ({
      resyncInFlightRef,
      resyncBufferedUpdateRef,
      resyncFlushRef,
      fetchGameState,
      resetClientGameSession: () => {
        resetShellClientGameSessionRef.current();
      },
    }),
    [fetchGameState, resyncBufferedUpdateRef, resyncFlushRef, resyncInFlightRef],
  );

  const liveMatch = useLiveMatchSession({
    socket,
    joinedRoom,
    you,
    isConnected,
    showToast,
    setError,
    roomRecoveryState,
    isRecoveringConnection,
    rejoinInFlightRef,
    normalizeRoomPlayers,
    applyRoomEventMeta,
    setFriendInvite,
    roomRuntime: liveMatchRoomRuntime,
    recoveryRuntime: liveMatchRecoveryRuntime,
    recoverySetters: liveMatchRecoverySetters,
    sessionRefsRuntime: liveMatchSessionRefsRuntime,
    setPlayers,
    playDrawSound,
    onGameStart: () => {
      setMultiplayerMoveLog([]);
      multiplayerMoveCounterRef.current = 1;
      previousStateForAnalysisRef.current = null;
    },
    appendMultiplayerMove,
  });

  const {
    state,
    setState,
    legalMoves,
    setLegalMoves,
    canDraw,
    setCanDraw,
    selectedTile,
    setSelectedTile,
    pendingUiAction,
    setPendingUiAction,
    actionError,
    setActionError,
    handReveal,
    setHandReveal,
    rematchRequested,
    setRematchRequested,
    rematchReadyIds,
    setRematchReadyIds,
    flyingTiles,
    setFlyingTiles,
    drawSequenceActive,
    opponentDragging,
    setOpponentDragging,
    opponentDisconnected,
    setOpponentDisconnectMessage,
    opponentDisconnectMessage,
    lastPlayedTile,
    boneyardDisplayCount,
    setBoneyardDisplayCount,
    drawPulseIndex,
    setDrawPulseIndex,
    handRevealAutoProgress,
    inGame,
    isMyTurn,
    myHand,
    opponentTileCount,
    boneyardCount,
    boardForDisplay,
    boardLegalMoves,
    boardSelectedTile,
    boardShowOpenEndGlow,
    handSelectedTile,
    stateRef,
    draggingStateRef,
    handRevealShownRef,
    handRevealTimerRef,
    rematchAwaitingStateRef,
    drawSequenceTimeoutRef,
    mpAutoDrawSuppressUntilSequenceRef,
    autoTurnActionKeyRef,
    frozenHandOverBoardRef,
    pendingForcedHandRevealRef: _pendingForcedHandRevealRef,
    boneyardRef,
    handAreaRef,
    opponentPillRef,
    youRef,
    clearTransientRoomUi,
    play,
    startGame,
    requestRematch,
    handleTileTap,
    setDrawSequenceActiveBoth,
    flashLastPlayed,
    applyJoinResponseGameState,
    roomSocketSyncParams,
    setDrawStepMyHand,
    setDrawStepOpponentHandCount,
    preGameDraw,
    onPregameTileTap,
    recentAutoPasses,
  } = liveMatch;

  const extendedSocketSyncParams = React.useMemo(() => ({
    ...roomSocketSyncParams,
    authUserId: authUser?.id ?? null,
    setAbandonedMatchNotice,
  }), [roomSocketSyncParams, authUser?.id, setAbandonedMatchNotice]);

  useRoomSocketSync(extendedSocketSyncParams);



  useRenderProfiler(inGame ? 'MultiplayerGameShell' : 'MultiplayerGameShellLobby');

  const resetShellClientGameSession = useCallback(() => {
    autoTurnActionKeyRef.current = '';
    mpAutoDrawSuppressUntilSequenceRef.current = null;
    frozenHandOverBoardRef.current = null;
    sessionRuntime.dispatchSession({ type: 'SESSION_RESET_GAME' });
    rematchAwaitingStateRef.current = false;
    resyncBufferedUpdateRef.current = null;
    setOpponentDragging(false);
    setOpponentDisconnectMessage('');
    setBoneyardDisplayCount(null);
    clearTransientRoomUi();
  }, [
    autoTurnActionKeyRef,
    clearTransientRoomUi,
    frozenHandOverBoardRef,
    mpAutoDrawSuppressUntilSequenceRef,
    rematchAwaitingStateRef,
    sessionRuntime,
    resyncBufferedUpdateRef,
    setBoneyardDisplayCount,
    setOpponentDisconnectMessage,
    setOpponentDragging,
  ]);

  // eslint-disable-next-line react-hooks/refs -- keeps a ref synced to the latest render value for async consumers; moving the write to an effect would defer it past paint
  resetShellClientGameSessionRef.current = resetShellClientGameSession;

  useEffect(() => {
    return () => {
      if (scoreToastHideTimerRef.current) clearTimeout(scoreToastHideTimerRef.current);
      if (scoreToastClearTimerRef.current) clearTimeout(scoreToastClearTimerRef.current);
    };
  }, []);

  const showScoreLikeToast = useCallback((message: string, tone: 'you' | 'opp') => {
    if (scoreToastHideTimerRef.current) clearTimeout(scoreToastHideTimerRef.current);
    if (scoreToastClearTimerRef.current) clearTimeout(scoreToastClearTimerRef.current);
    setScoreToast({
      message,
      tone,
      visible: true,
    });
    scoreToastHideTimerRef.current = setTimeout(() => {
      setScoreToast((prev) => (prev ? { ...prev, visible: false } : prev));
    }, 2800);
    scoreToastClearTimerRef.current = setTimeout(() => setScoreToast(null), 3200);
  }, []);

  const showScoreToast = useCallback(
    (player: 'you' | 'opp', points: number, label?: string) => {
      const currentScore =
        player === 'you'
          ? (stateRef.current?.players[you]?.score ?? 0)
          : (stateRef.current?.players[stateRef.current?.playerIds.find((p) => p !== you) ?? '']?.score ??
            0);
      showScoreLikeToast(
        `${label ?? (player === 'you' ? 'You' : 'Opponent')} scored +${points} · ${currentScore} pts`,
        player,
      );
    },
    [showScoreLikeToast, stateRef, you],
  );

  useEffect(() => {
    if (state) return;
    if (drawSequenceTimeoutRef.current) {
      clearTimeout(drawSequenceTimeoutRef.current);
      drawSequenceTimeoutRef.current = null;
    }
    setDrawSequenceActiveBoth(false);
    setDrawStepMyHand(null);
    setDrawStepOpponentHandCount(null);
    setBoneyardDisplayCount(null);
  }, [state, setBoneyardDisplayCount, setDrawSequenceActiveBoth, setDrawStepMyHand, setDrawStepOpponentHandCount, drawSequenceTimeoutRef]);

  useEffect(() => {
    if (!joinedRoom) return;
    if (!state) return;
    if (!isRenderableMultiplayerSnapshot(state)) {
      void fetchGameState('runtime_state_projection_guard');
    }
  }, [joinedRoom, state, fetchGameState]);

  useEffect(() => {
    setRematchRequested(false);
    setRematchReadyIds([]);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- new-match lifecycle reset (rematch, move log, rating baseline) keyed on the room/session
    setMultiplayerMoveLog([]);
    setScoreTrackOpen(false);
    multiplayerMoveCounterRef.current = 1;
    previousStateForAnalysisRef.current = null;
    setOpponentDragging(false);
    draggingStateRef.current = false;
    setMultiplayerRatingBaseline(
      authProfile?.glicko_rating != null ? Number(authProfile.glicko_rating) : null,
    );
    setMultiplayerRatingPending(false);
    multiplayerRatingRefreshKeyRef.current = '';
    previousMultiplayerGameOverRef.current = false;
  }, [joinedRoom, authProfile?.glicko_rating, draggingStateRef, setOpponentDragging, setRematchReadyIds, setRematchRequested]);

  useEffect(() => {
    if (!joinedRoom || state?.gameOver) return;
    if (multiplayerRatingBaseline != null) return;
    if (authProfile?.glicko_rating == null) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- latches the rating baseline once per room, when the profile rating first becomes available
    setMultiplayerRatingBaseline(Number(authProfile.glicko_rating));
  }, [authProfile?.glicko_rating, joinedRoom, multiplayerRatingBaseline, state?.gameOver]);

  useEffect(() => {
    const wasGameOver = previousMultiplayerGameOverRef.current;
    const isGameOver = Boolean(state?.gameOver);
    if (wasGameOver && !isGameOver) {
      setMultiplayerRatingBaseline(
        authProfile?.glicko_rating != null ? Number(authProfile.glicko_rating) : null,
      );
      setMultiplayerRatingPending(false);
      multiplayerRatingRefreshKeyRef.current = '';
    }
    previousMultiplayerGameOverRef.current = isGameOver;
  }, [authProfile?.glicko_rating, state?.gameOver]);

  const isSpectatingMatch = Boolean(
    joinedRoom && state && !state.playerIds.includes(you)
  );
  const isTournamentMatch = Boolean(tournamentMatch?.isTournament);

  useEffect(() => {
    if (state?.handNumber != null) {
      multiplayerHandNumberRef.current = state.handNumber;
    }
  }, [state?.handNumber]);

  useEffect(() => {
    if (!state?.gameOver || !joinedRoom || !authUser || isSpectatingMatch || isTournamentMatch) return;
    const ratingEligible = players.length === 2 && players.every((p) => Boolean(p.userId));
    if (!ratingEligible) return;
    const key = `${joinedRoom}:${state.handNumber}:${state.players[you]?.score ?? 0}:${state.winnerId ?? ''}`;
    if (multiplayerRatingRefreshKeyRef.current === key) return;
    multiplayerRatingRefreshKeyRef.current = key;
    setMultiplayerRatingPending(true);
    const runId = multiplayerRatingRunIdRef.current + 1;
    multiplayerRatingRunIdRef.current = runId;
    const isStale = () => multiplayerRatingRunIdRef.current !== runId;
    const baselineRating = multiplayerRatingBaseline;
    const retryDelaysMs = [0, 700, 1400, 2400, 3600, 5200];

    void (async () => {
      try {
        for (let i = 0; i < retryDelaysMs.length; i += 1) {
          const delayMs = retryDelaysMs[i];
          if (delayMs > 0) {
            await new Promise((resolve) => window.setTimeout(resolve, delayMs));
          }
          if (isStale()) return;

          try {
            await Promise.resolve(refreshAuthProfile());
          } catch (err) {
            console.warn('[Multiplayer Rating] profile refresh failed:', err);
          }

          if (isStale()) return;
          const latestRating = authProfileRef.current?.glicko_rating;
          if (
            latestRating != null &&
            (baselineRating == null ||
              Number(latestRating) !== baselineRating ||
              i === retryDelaysMs.length - 1)
          ) {
            return;
          }
        }
      } finally {
        if (!isStale()) {
          setMultiplayerRatingPending(false);
        }
      }
    })();
  }, [
    authProfileRef,
    authUser,
    isSpectatingMatch,
    isTournamentMatch,
    joinedRoom,
    multiplayerRatingBaseline,
    players,
    refreshAuthProfile,
    state,
    you,
  ]);

  useEffect(() => {
    const updateHandTileSize = () => {
      const tileCount = Math.max(1, myHand.length);
      const isLandscape = window.innerWidth > window.innerHeight;
      if (isLandscape) {
        // Landscape: size from the real tray, gap and zoom (see rackTileSizing.ts), not a fixed cap.
        const isShortLandscape = window.matchMedia?.('(orientation: landscape) and (max-height: 430px)').matches ?? false;
        setHandTileSize(
          resolveLandscapeRackHalfWidth({
            tileCount,
            rowLimit: compactSingleRowLimit(window.innerWidth, isShortLandscape) ?? 8,
            innerWidth: window.innerWidth,
            isNative: isNativeShell(),
            ...measureRack(trayCenterRef.current, window.innerWidth - 56),
            caps: { few: 68, many: 50 },
          }),
        );
        return;
      }
      const isMobileWidth = window.innerWidth <= 900;
      const forceTwoRows = tileCount > 9;
      const maxTileSize = isLandscape && isMobileWidth ? 42 : tileCount > 9 ? 50 : 68;
      const containerWidth = trayCenterRef.current?.offsetWidth ?? window.innerWidth - 40;
      const effectiveLen = forceTwoRows ? Math.ceil(tileCount / 2) : tileCount;
      const tileWidth = Math.min(maxTileSize, Math.floor((containerWidth - 20) / effectiveLen));
      setHandTileSize(tileWidth);
    };

    updateHandTileSize();
    window.addEventListener('resize', updateHandTileSize);
    return () => window.removeEventListener('resize', updateHandTileSize);
  }, [myHand.length, trayCenterRef]);

  useEffect(() => {
    if (!inGame || state?.handOver || state?.gameOver) {
      prevMyHandLenRef.current = 0;
      setDrawPulseIndex(null);
      return;
    }

    if (myHand.length > prevMyHandLenRef.current) {
      // Only trigger draw pulse if we are drawing single tiles, not dealing starting hand
      if (prevMyHandLenRef.current > 0 && myHand.length - prevMyHandLenRef.current === 1) {
        setDrawPulseIndex(myHand.length - 1);
        const timer = setTimeout(() => setDrawPulseIndex(null), 420);
        prevMyHandLenRef.current = myHand.length;
        return () => clearTimeout(timer);
      }
    }

    prevMyHandLenRef.current = myHand.length;
    setDrawPulseIndex(null);
  }, [inGame, myHand.length, state?.handOver, state?.gameOver, setDrawPulseIndex]);


  useEffect(() => {
    if (!state) {
      previousStateForAnalysisRef.current = null;
      return;
    }
    const prev = previousStateForAnalysisRef.current;
    previousStateForAnalysisRef.current = state;
    if (!prev) return;
    if (state.handNumber !== prev.handNumber) return;
    const actorId = prev.playerIds[prev.currentPlayerIndex] ?? null;
    if (!actorId || actorId === you) return;

    const prevBoardCount = getBoardTileCount(prev.board);
    const nextBoardCount = getBoardTileCount(state.board);
    const prevBoneyardCount = prev.boneyard?.length ?? 0;
    const nextBoneyardCount = state.boneyard?.length ?? 0;
    const prevHandLen = prev.players[actorId]?.hand?.length ?? 0;
    const nextHandLen = state.players[actorId]?.hand?.length ?? 0;

    let action: MoveEntry['action'] | null = null;
    if (nextBoardCount > prevBoardCount) {
      action = 'place';
    } else if (nextBoneyardCount < prevBoneyardCount) {
      action = 'draw';
    } else if (
      state.currentPlayerIndex !== prev.currentPlayerIndex &&
      prevHandLen === nextHandLen
    ) {
      action = 'pass';
    }

    if (!action) return;

    if (action === 'place') {
      flashLastPlayed(findPlacedTile(prev.board, state.board));
    }

    appendMultiplayerMove({
      player: 'opponent',
      action,
      boardEnds: getBoardEnds(prev.board),
      handBefore: [],
      validMoves: [],
      pipDelta: 0,
      pointsScored: 0,
      boardState: snapshotBoardState(prev.board),
      boardRenderState: cloneBoardState(prev.board),
      handSnapshot: (prev.players[you]?.hand ?? []).map(toTileTuple),
      engineBestMove: null,
    });
  }, [state, you, appendMultiplayerMove, flashLastPlayed]);

  useEffect(() => {
    if (prevOppCountRef.current !== null && prevOppCountRef.current !== opponentTileCount) {
      const t = setTimeout(() => {}, 250);
      prevOppCountRef.current = opponentTileCount;
      return () => clearTimeout(t);
    }
    prevOppCountRef.current = opponentTileCount;
  }, [opponentTileCount]);

  // Leaving the room ends its tournament analytics context.
  useEffect(() => () => clearTournamentGameContext(joinedRoom), [joinedRoom]);

  useTournamentClockRecovery({
    roomCode: joinedRoom,
    active: Boolean(tournamentMatch),
    requestState: (reason) => { void fetchGameState(reason); },
  });

  const opponent = players.find((pl) => pl.id !== you) ?? null;
  // Remembered so the game-over card can still name an opponent who has left the room (the roster drops their seat).
  const [lastOpponentLabel, setLastOpponentLabel] = useState<string | null>(null);
  const liveOpponentLabel = opponent?.username
    ? opponent.username.startsWith('@')
      ? opponent.username
      : `@${opponent.username}`
    : null;
  if (liveOpponentLabel && liveOpponentLabel !== lastOpponentLabel) setLastOpponentLabel(liveOpponentLabel);
  const opponentName = tournamentMatch
    ? tournamentOpponentLabel ?? 'Opponent'
    : liveOpponentLabel ?? lastOpponentLabel ?? 'Rival';

  useEffect(() => {
    if (!state) return;

    const nextScores: Record<string, number> = {};
    const nextPulse: Record<string, boolean> = {};
    let changed = false;

    for (const pid of state.playerIds) {
      const score = state.players[pid]?.score ?? 0;
      const prevScore = prevHudScoresRef.current[pid];
      nextScores[pid] = score;
      if (prevScore !== undefined && prevScore !== score) {
        nextPulse[pid] = true;
        changed = true;
      }
    }

    prevHudScoresRef.current = nextScores;
    if (!changed) return;

    // eslint-disable-next-line react-hooks/set-state-in-effect -- lights the HUD score pulse from the score delta; the effect also arms the 260ms reset timer
    setHudScorePulse(nextPulse);
    if (hudScorePulseTimerRef.current) clearTimeout(hudScorePulseTimerRef.current);
    hudScorePulseTimerRef.current = setTimeout(() => {
      hudScorePulseTimerRef.current = null;
      setHudScorePulse({});
    }, 260);
  }, [state]);

  useEffect(
    () => () => {
      if (hudScorePulseTimerRef.current) clearTimeout(hudScorePulseTimerRef.current);
      // Retire any in-flight rating retry ladder on unmount.
      multiplayerRatingRunIdRef.current += 1;
    },
    [],
  );

  useEffect(() => {
    const finalState = state;
    const isGameOver = Boolean(finalState?.gameOver);
    if (!isGameOver) {
      prevGameOverRef.current = false;
      matchRecordKeyRef.current = '';
      return;
    }
    if (!finalState) return;
    if (prevGameOverRef.current) return;
    prevGameOverRef.current = true;
    if (!joinedRoom) return;

    const winnerSocketId = finalState?.winnerId ?? null;
    if (!winnerSocketId) return;
    if (winnerSocketId === you) {
      playMatchWinSound(isMutedRef.current);
      playHaptic('matchWon');
    } else {
      playMatchLoseSound(isMutedRef.current);
      playHaptic('matchLost');
    }
    if (winnerSocketId === you) {
      const canvas = confettiCanvasRef.current;
      // Reduce Motion: no burst; the result is still clearly a win by copy and colour.
      if (canvas && !prefersReducedMotion()) {
        void import('canvas-confetti')
          .then(({ default: confetti }) => {
            const myConfetti = confetti.create(canvas, { resize: true, useWorker: true, disableForReducedMotion: true });
            const colors = ['#2ecc8e', '#95f0ca', '#d8b56f', '#ffffff', '#f59e0b'];

            myConfetti({
              particleCount: 120,
              spread: 100,
              origin: { x: 0.5, y: 0.4 },
              colors,
              scalar: 1.3,
            });
            setTimeout(
              () =>
                myConfetti({
                  particleCount: 80,
                  spread: 120,
                  origin: { x: 0.2, y: 0.5 },
                  colors,
                  scalar: 1.1,
                }),
              200,
            );
            setTimeout(
              () =>
                myConfetti({
                  particleCount: 80,
                  spread: 120,
                  origin: { x: 0.8, y: 0.5 },
                  colors,
                  scalar: 1.1,
                }),
              400,
            );
          })
          .catch(() => {});
      }
    }
    const loserSocketId = finalState.playerIds.find((pid) => pid !== winnerSocketId) ?? null;
    if (!loserSocketId) return;

    const key = `${joinedRoom}:${winnerSocketId}:${loserSocketId}`;
    if (matchRecordKeyRef.current === key) return;
    matchRecordKeyRef.current = key;

    if (!supabaseEnabled || !authUser) return;

    const bySocketId = new Map(players.map((p) => [p.id, p.userId ?? null] as const));
    let winnerUserId = bySocketId.get(winnerSocketId) ?? null;
    let loserUserId = bySocketId.get(loserSocketId) ?? null;

    if (winnerSocketId === you) {
      winnerUserId = authUser.id;
    } else if (loserSocketId === you) {
      loserUserId = authUser.id;
    }

    if (winnerUserId !== authUser.id && loserUserId !== authUser.id) return;
    if (winnerUserId && loserUserId) return;

    const winnerScore = finalState.players[winnerSocketId]?.score ?? null;
    const loserScore = finalState.players[loserSocketId]?.score ?? null;

    // No move quality here: it used to be a browser-computed number (the legacy wall-clock analyzer) sent as a claim, and the
    // match record must not carry one. The only move quality that exists is owner-only data on the review job read (not
    // authoritative: the played action is client-asserted); it must not be recorded on the match or shown to anyone else.
    void import('../stats/statsApi')
      .then(({ recordMatchResult }) =>
        recordMatchResult({
          mode: 'online',
          opponentType: 'online',
          winnerUserId,
          loserUserId,
          winnerScore,
          loserScore,
          moveCount: null,
          roomCode: joinedRoom,
          metadata: { roomCode: joinedRoom, winnerSocketId, loserSocketId },
        }),
      )
      .catch(() => {});
  }, [
    authUser,
    isMutedRef,
    joinedRoom,
    players,
    state,
    supabaseEnabled,
    you,
  ]);

  useEffect(() => {
    if (
      !multiplayerReviewCohortEnabled ||
      !state?.gameOver ||
      !joinedRoom ||
      !authUser ||
      isSpectatingMatch ||
      isTournamentMatch ||
      !multiplayerReviewWorkerBatch.done ||
      multiplayerReviewSnapshots.length === 0
    ) return;

    const evaluations = Array.from(multiplayerReviewWorkerBatch.resultsByDecisionId.values());
    if (evaluations.length === 0) return;
    const finalSnapshotDigest = multiplayerReviewSnapshots[multiplayerReviewSnapshots.length - 1]?.integrity.authorityPostStateDigest;
    const persistenceKey = `${joinedRoom}:${finalSnapshotDigest ?? ''}`;
    if (multiplayerReviewPersistedKeyRef.current === persistenceKey) return;
    multiplayerReviewPersistedKeyRef.current = persistenceKey;

    // Local MP review visibility is intentionally independent of this server
    // cohort check. This effect gates persistence only, matching PVF guests'
    // local-fallback behavior. Both imports stay lazy in the eager match shell.
    void Promise.all([
      import('../modules/review/postGameReviewWrite.ts'),
      import('@racehorse/review-engine'),
    ]).then(([{ postGameReviewWrite }, { computeGameAccuracyModel }]) => {
      persistMultiplayerReview({
        enabled: true,
        snapshots: multiplayerReviewSnapshots,
        evaluations,
        accuracyModelResult: computeGameAccuracyModel(evaluations),
        sourceMatchId: joinedRoom,
        write: postGameReviewWrite,
      });
    }).catch(() => {
      // Review persistence is non-blocking and must never affect the result or
      // the already-available local multiplayer review UI.
    });
  }, [
    authUser,
    isSpectatingMatch,
    isTournamentMatch,
    joinedRoom,
    multiplayerReviewCohortEnabled,
    multiplayerReviewSnapshots,
    multiplayerReviewWorkerBatch.done,
    multiplayerReviewWorkerBatch.resultsByDecisionId,
    state?.gameOver,
  ]);

  const canOpenPostGameReview = isMultiplayerPostGameReviewLocallyEligible({
    gameOver: true,
    isTournament: isTournamentMatch,
  });

  const openMultiplayerAnalyzer = useCallback(() => {
    if (!canOpenPostGameReview) return;
    // Hand verdicts come from the engine scoreboard (the move log omits end-of-hand awards); this does not change grading mode.
    const opponentSeat = state?.playerIds.find((pid) => pid !== you);
    const finalScores = state && opponentSeat && state.players[you] && state.players[opponentSeat]
      ? { you: state.players[you].score, opponent: state.players[opponentSeat].score }
      : undefined;
    void (REVIEW_CODE_BUILT ? import('../analyzer/moveAnalyzer') : notBuilt('analyzer/moveAnalyzer')).then(({ analyzeMoveLogDeferred, saveGameAnalysis }) => {
      void analyzeMoveLogDeferred(multiplayerMoveLog, true, {
        oracleMode: 'tier',
        tierPlayed: 'standard',
        scoreboardSnapshots: multiplayerReviewSnapshots,
        youActorId: you,
        finalScores,
      }).then(
        (analysis) => {
          setCurrentAnalysis(analysis);
          saveGameAnalysis('multiplayer', analysis);
          setAnalyzerOpen(true);
        },
      );
    })
      .catch((error) => reportOptionalChunkFailure('analyzer/moveAnalyzer', error));
  }, [canOpenPostGameReview, multiplayerMoveLog, multiplayerReviewSnapshots, state, you]);

  const isHandActive = Boolean(state) && !state?.handOver && !state?.gameOver;
  // Compact landscape (667-843px): split as soon as one more tile would not fit one row; 844+ keeps the fixed limit of 8.
  const compactRowLimit = typeof window !== 'undefined'
    ? compactSingleRowLimit(window.innerWidth, window.matchMedia?.('(orientation: landscape) and (max-height: 430px)').matches ?? false)
    : undefined;
  const handCompactStacked = myHand.length > (compactRowLimit ?? 8);
  const opponentId = state?.playerIds.find((pid) => pid !== you) ?? null;
  const myScore = state?.players[you]?.score ?? 0;
  const opponentScore = opponentId ? (state?.players[opponentId]?.score ?? 0) : 0;
  const myName = authProfile?.username ? `@${authProfile.username}` : 'you';
  const spectateRightPlayerId = isSpectatingMatch ? (state?.playerIds?.[1] ?? null) : null;
  const spectateRightPlayer = spectateRightPlayerId
    ? (players.find((pl) => pl.id === spectateRightPlayerId) ?? null)
    : null;
  const hudRightLabel = isSpectatingMatch
    ? spectateRightPlayer?.username
      ? `@${spectateRightPlayer.username}`
      : 'Spectating'
    : myName;
  const hudRightScore =
    isSpectatingMatch && spectateRightPlayerId
      ? (state?.players[spectateRightPlayerId]?.score ?? 0)
      : myScore;
  const hudRightScorePulse = isSpectatingMatch
    ? spectateRightPlayerId
      ? Boolean(hudScorePulse[spectateRightPlayerId])
      : false
    : Boolean(hudScorePulse[you]);
  const openEndsSum = state?.board ? computeOpenEndsSum(state.board) : 0;
  if (state?.board) {
    assertDisplayedOpenCountMatchesCanonical(state.board, openEndsSum, 'multiplayer');
  }
  const canUseRematch = Boolean(
    state?.gameOver &&
      joinedRoom &&
      !isSpectatingMatch &&
      !isTournamentMatch &&
      state.playerIds.includes(you),
  );
  const isRoomHost = players[0]?.id === you;
  const rematchWaitingText = rematchRequested
    ? (() => {
        const readyNames = rematchReadyIds
          .map((pid) => {
            if (pid === you) return 'You';
            const player = players.find((pl) => pl.id === pid);
            return player?.username ? `@${player.username}` : 'Opponent';
          })
          .join(', ');
        return readyNames ? `Waiting for opponent... Ready: ${readyNames}` : 'Waiting for opponent...';
      })()
    : undefined;
  const multiplayerRatingEligible = Boolean(
    !isTournamentMatch &&
      !isSpectatingMatch &&
      authUser &&
      players.length === 2 &&
      players.every((p) => Boolean(p.userId)),
  );
  // eslint-disable-next-line react-hooks/exhaustive-deps -- multiplayerRatingSummary is a plain object literal; the downstream memo tolerates the identity churn
  const multiplayerRatingSummary =
    multiplayerRatingEligible && state?.gameOver
      ? {
          pending: multiplayerRatingPending,
          delta:
            multiplayerRatingBaseline != null && authProfile?.glicko_rating != null
              ? Math.round(Number(authProfile.glicko_rating) - multiplayerRatingBaseline)
              : null,
          newRating:
            authProfile?.glicko_rating != null ? Math.round(Number(authProfile.glicko_rating)) : null,
        }
      : null;

  useMultiplayerPresentation({
    state,
    you,
    isMutedRef,
    opponentName,
    players,
    myHand,
    opponentTileCount,
    drawSequenceActive,
    boneyardCount,
    showScoreLikeToast,
    showScoreToast,
    setFlyingTiles,
    boneyardRef,
    handAreaRef,
    opponentPillRef,
    recentAutoPasses,
  });

  const routeProps = useMemo((): MultiplayerGameRouteProps => {
    return {
      state,
      pendingUiAction,
      opponentId,
      opponentName,
      myName,
      myScore,
      opponentScore,
      opponentTileCount,
      isMyTurn,
      isHandActive,
      hudScorePulse,
      hudRightLabel,
      hudRightScore,
      hudRightScorePulse,
      opponentPillRef,
      boneyardRef,
      boneyardCount,
      openEndsSum,
      boardRef,
      handAreaRef,
      confettiCanvasRef,
      boardForDisplay,
      boardLegalMoves,
      boardSelectedTile,
      lastPlayedTile,
      boardShowOpenEndGlow,
      multiplayerMoveLog,
      historyScrubberEnabled: inGame && !isSpectatingMatch && !isTournamentMatch,
      play,
      myHand,
      handSelectedTile,
      handleTileTap,
      legalMoves,
      handTileSize,
      handCompactStacked,
      drawPulseIndex,
      scoreToast,
      scoreTrackOpen,
      setScoreTrackOpen,
      opponentDisconnected,
      opponentDisconnectMessage,
      handReveal,
      handRevealAutoProgress,
      flyingTiles,
      canUseRematch,
      rematchRequested,
      rematchWaitingText,
      requestRematch,
      multiplayerRatingSummary,
      openMultiplayerAnalyzer,
      showLeaveConfirm,
      setShowLeaveConfirm,
      startGame,
      actionError,
      isRoomHost,
      preGameDraw,
      onPregameTileTap,
    };
  }, [
    actionError,
    boardForDisplay,
    boardLegalMoves,
    boardRef,
    boardSelectedTile,
    boardShowOpenEndGlow,
    boneyardCount,
    boneyardRef,
    canUseRematch,
    confettiCanvasRef,
    drawPulseIndex,
    flyingTiles,
    handAreaRef,
    handCompactStacked,
    handReveal,
    handRevealAutoProgress,
    handSelectedTile,
    handTileSize,
    handleTileTap,
    hudRightLabel,
    hudRightScore,
    hudRightScorePulse,
    hudScorePulse,
    inGame,
    isHandActive,
    isMyTurn,
    isRoomHost,
    lastPlayedTile,
    legalMoves,
    multiplayerMoveLog,
    multiplayerRatingSummary,
    myHand,
    myName,
    myScore,
    isSpectatingMatch,
    isTournamentMatch,
    openEndsSum,
    openMultiplayerAnalyzer,
    opponentDisconnected,
    opponentDisconnectMessage,
    opponentId,
    opponentName,
    opponentPillRef,
    opponentScore,
    opponentTileCount,
    pendingUiAction,
    play,
    rematchRequested,
    rematchWaitingText,
    requestRematch,
    scoreToast,
    scoreTrackOpen,
    setShowLeaveConfirm,
    showLeaveConfirm,
    startGame,
    state,
    preGameDraw,
    onPregameTileTap,
  ]);

  const shellDelegates = useMemo(
    (): MultiplayerShellDelegates => ({
      stateRef,
      draggingStateRef,
      handRevealShownRef,
      handRevealTimerRef,
      rematchAwaitingStateRef,
      setState,
      setLegalMoves,
      setCanDraw,
      setRematchRequested,
      setRematchReadyIds,
      setOpponentDragging,
      setHandReveal,
      setSelectedTile,
      setPendingUiAction,
      setActionError,
      clearTransientRoomUi,
      applyJoinResponseGameState,
      resetShellClientGameSession,
      inGame,
    }),
    [
      applyJoinResponseGameState,
      clearTransientRoomUi,
      draggingStateRef,
      handRevealShownRef,
      handRevealTimerRef,
      inGame,
      rematchAwaitingStateRef,
      resetShellClientGameSession,
      setActionError,
      setCanDraw,
      setHandReveal,
      setLegalMoves,
      setOpponentDragging,
      setPendingUiAction,
      setRematchReadyIds,
      setRematchRequested,
      setSelectedTile,
      setState,
      stateRef,
    ],
  );

  // eslint-disable-next-line react-hooks/immutability -- the layout effect syncs shared refs; not a render-scope mutation
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/immutability -- shared-ref .current write inside a layout effect; the rule cannot see it is a ref
    sharedGameplayRefs.stateRef.current = stateRef.current;
    sharedGameplayRefs.draggingStateRef.current = draggingStateRef.current;
    sharedGameplayRefs.handRevealShownRef.current = handRevealShownRef.current;
    sharedGameplayRefs.handRevealTimerRef.current = handRevealTimerRef.current;
    sharedGameplayRefs.rematchAwaitingStateRef.current = rematchAwaitingStateRef.current;
  });

  useLayoutEffect(() => {
    shellDelegatesRef.current = shellDelegates;
    if (joinedRoomResponseRef?.current) {
      shellDelegates.applyJoinResponseGameState(joinedRoomResponseRef.current);
      joinedRoomResponseRef.current = null;
    }
  }, [shellDelegates, shellDelegatesRef, joinedRoomResponseRef]);

  useEffect(() => {
    return () => {
      shellDelegatesRef.current = null;
      resetGameSnapshot();
    };
  }, [shellDelegatesRef]);

  useEffect(() => {
    const snapshot: MultiplayerGameSnapshot = {
      routeProps,
      inGame,
      liveGameOver: Boolean(state?.gameOver),
      hasState: Boolean(state),
    };
    publishGameSnapshot(snapshot);
  }, [inGame, routeProps, state]);

  void boneyardDisplayCount;
  void canDraw;
  void opponentDragging;
  void _pendingForcedHandRevealRef;
  void selectedTile;
  void youRef;

  return analyzerOpen && canOpenPostGameReview ? (
    <React.Suspense fallback={null}>
      <GameReviewer
        open={analyzerOpen}
        onClose={() => setAnalyzerOpen(false)}
        analysis={currentAnalysis}
        reviewWorkerBatch={multiplayerReviewWorkerBatch}
        decisionIdByMoveNumber={multiplayerDecisionIdByMoveNumber}
        coachingFactsStore={multiplayerCoachingFactsStore}
        snapshotsByDecisionId={multiplayerSnapshotsByDecisionId}
        enablePositionalExplanations={isPositionalCoachingProseEnabled(multiplayerReviewCohortEnabled)}
        title="Game Review"
      />
    </React.Suspense>
  ) : null;
}

export const MultiplayerGameShell = React.memo(MultiplayerGameShellComponent);
