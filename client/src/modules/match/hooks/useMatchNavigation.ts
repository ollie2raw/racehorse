import { useCallback, useMemo } from 'react';
import { useJourneyTrialAttempt } from './useJourneyTrialAttempt.ts';
import { createBotMatch } from '../runtime/botEngine.ts';
import { createPreGameDrawShellMatch } from '../../../match/preGameDraw/preGameDrawEligibility.ts';
import type { BotMatchScreenProps } from '../types.ts';
import type { UseBotMatchBootstrapResult } from './useBotMatchBootstrap.ts';
import type { UseBotMatchRefsResult } from './useBotMatchRefs.ts';
import type { UseMatchPresentationResult } from './useMatchPresentation.ts';
import type { UseGhostRuntimeResult } from '../../ghost/useGhostRuntime.ts';
import type { UseReviewRuntimeResult } from '../../review/useReviewRuntime.ts';
import { clearReviewSnapshots } from '../../review/reviewSnapshotStorage.ts';
import type { ReplayRecorder } from '../../replay/index.ts';

export type UseMatchNavigationArgs = {
  props: BotMatchScreenProps;
  bootstrap: UseBotMatchBootstrapResult;
  refs: UseBotMatchRefsResult;
  presentation: UseMatchPresentationResult;
  ghost: UseGhostRuntimeResult;
  review: UseReviewRuntimeResult;
  replayRecorder: ReplayRecorder;
  setGuidedMatchCandidateSaveStatus: (status: string | null) => void;
  isGuidedV2Mode: boolean;
  invalidateLocalRuns: () => void;
  clearHandReveal: () => void;
  setLastBotChoice: (choice: import('../../fritz/botHeuristics.ts').BotChoice | null) => void;
};

export function useMatchNavigation({
  props,
  bootstrap,
  refs,
  presentation,
  ghost,
  review,
  replayRecorder,
  setGuidedMatchCandidateSaveStatus,
  isGuidedV2Mode,
  invalidateLocalRuns,
  clearHandReveal,
  setLastBotChoice,
}: UseMatchNavigationArgs) {
  const {
    onBack,
    onNavigate,
    journeyTrial,
    onJourneyTrialComplete,
    onJourneyTrialSettled,
    onJourneyTrialRematch,
    onDailyFritzComplete,
    currentGlickoRating,
    matchRuleOverrides,
    onStartFirstRegularGame,
  } = props;
  const {
    match,
    setMatch,
    winningScore,
    dealSize,
    preGameDrawEligible,
    setPreGameDrawCompleted,
    isDailyFritzMode,
    setSelectedTile,
    setMovesUsed,
    createLocalMatchId,
  } = bootstrap;
  const { flashLastPlayed } = presentation;
  const {
    dailyResultSyncKeyRef,
    gameWinConfettiKeyRef,
    moveCounterRef,
    localPendingRegisteredRef,
    localPendingResolvedRef,
  } = refs;
  const {
    setGhostPlayedTile,
    setGhostAgreementType,
    setGhostBoardPulse,
    setGhostResult,
    setGhostResultLoading,
    setGhostResultError,
    setGhostMoveLog,
    setMatchStartGlickoRating,
    setVerifiedMatchId,
    ghostResult,
    matchStartGlickoRating,
  } = ghost;
  const {
    setCurrentAnalysis,
    setAnalyzerOpen,
    setPostGameReviewDismissed,
    setPivotalReviewOpen,
    setPivotalReviewSummary,
  } = review;

  const { getAttemptId, beginRematchAttempt } = useJourneyTrialAttempt({
    journeyTrial,
    gameOver: match.gameOver,
    winnerId: match.winnerId,
    youScore: match.players.you.score,
    botScore: match.players.bot.score,
    onSettled: onJourneyTrialSettled,
    onRematch: onJourneyTrialRematch,
  });

  const exitMatch = useCallback(() => {
    invalidateLocalRuns();
    onBack();
  }, [invalidateLocalRuns, onBack]);

  const exitJourneyTrial = useCallback(
    (markCompleteOnWin: boolean) => {
      if (!journeyTrial || !onJourneyTrialComplete) {
        exitMatch();
        return;
      }
      invalidateLocalRuns();
      const won = match.winnerId === 'you';
      onJourneyTrialComplete({
        won: markCompleteOnWin && won,
        nodeId: journeyTrial.nodeId,
        attemptId: getAttemptId() ?? journeyTrial.attemptId,
      });
    },
    [exitMatch, getAttemptId, invalidateLocalRuns, journeyTrial, match.winnerId, onJourneyTrialComplete],
  );

  const startFreshMatch = useCallback(() => {
    if (isGuidedV2Mode) {
      return;
    }
    if (isDailyFritzMode) {
      onDailyFritzComplete?.();
      exitMatch();
      return;
    }
    invalidateLocalRuns();
    // A Journey rematch is a new attempt with the same stage rules; the owner supplies its id.
    beginRematchAttempt(journeyTrial);
    localPendingRegisteredRef.current = false;
    localPendingResolvedRef.current = false;
    setSelectedTile(null);
    flashLastPlayed(null);
    setLastBotChoice(null);
    clearHandReveal();
    setGhostPlayedTile(null);
    setGhostAgreementType(null);
    setGhostBoardPulse(false);
    setGhostResult(null);
    setGhostResultLoading(false);
    setGhostResultError(null);
    setGuidedMatchCandidateSaveStatus(null);
    setMovesUsed(0);
    replayRecorder.replaceLog([]);
    review.reviewSnapshotRecorder.clear({
      sessionId: createLocalMatchId(),
    });
    clearReviewSnapshots();
    setGhostMoveLog([]);
    moveCounterRef.current = 1;
    setCurrentAnalysis(null);
    setAnalyzerOpen(false);
    setPostGameReviewDismissed(false);
    setPivotalReviewOpen(false);
    setPivotalReviewSummary(null);
    dailyResultSyncKeyRef.current = '';
    gameWinConfettiKeyRef.current = '';
    setMatchStartGlickoRating(
      currentGlickoRating != null
        ? Number(currentGlickoRating)
        : ghostResult?.glickoRating != null
          ? Number(ghostResult.glickoRating)
          : matchStartGlickoRating,
    );
    setVerifiedMatchId(null);
    ghost.setActiveLocalMatchId(createLocalMatchId());
    if (preGameDrawEligible) {
      setPreGameDrawCompleted(false);
      setMatch(createPreGameDrawShellMatch(winningScore, dealSize));
    } else {
      setPreGameDrawCompleted(true);
      setMatch(createBotMatch(winningScore, dealSize, matchRuleOverrides));
    }
  }, [
    isGuidedV2Mode,
    isDailyFritzMode,
    onDailyFritzComplete,
    exitMatch,
    invalidateLocalRuns,
    localPendingRegisteredRef,
    localPendingResolvedRef,
    setSelectedTile,
    flashLastPlayed,
    setLastBotChoice,
    clearHandReveal,
    setGhostPlayedTile,
    setGhostAgreementType,
    setGhostBoardPulse,
    setGhostResult,
    setGhostResultLoading,
    setGhostResultError,
    setGuidedMatchCandidateSaveStatus,
    setMovesUsed,
    replayRecorder,
    review.reviewSnapshotRecorder,
    setGhostMoveLog,
    moveCounterRef,
    setCurrentAnalysis,
    setAnalyzerOpen,
    setPostGameReviewDismissed,
    setPivotalReviewOpen,
    setPivotalReviewSummary,
    dailyResultSyncKeyRef,
    gameWinConfettiKeyRef,
    setMatchStartGlickoRating,
    currentGlickoRating,
    ghostResult?.glickoRating,
    matchStartGlickoRating,
    setVerifiedMatchId,
    ghost,
    createLocalMatchId,
    preGameDrawEligible,
    setPreGameDrawCompleted,
    setMatch,
    winningScore,
    dealSize,
    matchRuleOverrides,
    beginRematchAttempt,
    journeyTrial,
  ]);

  const goHome = useCallback(() => {
    invalidateLocalRuns();
    onNavigate?.('home');
  }, [invalidateLocalRuns, onNavigate]);

  const returnToFritzSetup = useCallback(() => {
    invalidateLocalRuns();
    if (onNavigate) {
      onNavigate('botSetup');
      return;
    }
    onBack();
  }, [invalidateLocalRuns, onNavigate, onBack]);

  const returnToLearn = useCallback(() => {
    invalidateLocalRuns();
    onNavigate?.('learn');
  }, [invalidateLocalRuns, onNavigate]);

  // The route resets the whole match screen (fresh key), so this only has to stop in-flight local runs first.
  const startFirstRegularGame = useMemo(
    () =>
      onStartFirstRegularGame
        ? () => {
            invalidateLocalRuns();
            onStartFirstRegularGame();
          }
        : null,
    [invalidateLocalRuns, onStartFirstRegularGame],
  );

  return {
    startFirstRegularGame,
    exitMatch,
    exitJourneyTrial,
    startFreshMatch,
    goHome,
    returnToFritzSetup,
    returnToLearn,
  };
}

export type UseMatchNavigationResult = ReturnType<typeof useMatchNavigation>;