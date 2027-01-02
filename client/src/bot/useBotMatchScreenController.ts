import { useEffect } from 'react';
import type { BotMatchScreenViewProps } from './botMatchScreenViewTypes';
import type { BotMatchScreenProps } from './botMatchScreenTypes';
import { useMatchUiChrome } from './useMatchUiChrome';
import { useBotMatchWindowEvents } from './useBotMatchWindowEvents';
import { createBotMatchViewModel } from './createBotMatchViewModel';
import { useAuthoringCapture, useGuidedLessonBoot } from '../modules/guided/index.ts';
import { useBotMatchBootstrap } from '../modules/match/hooks/useBotMatchBootstrap.ts';
import { useGameAnalytics } from '../modules/match/hooks/useGameAnalytics.ts';
import { useBotMatchRefs } from '../modules/match/hooks/useBotMatchRefs.ts';
import { useMatchPresentation } from '../modules/match/hooks/useMatchPresentation.ts';
import { useMatchNavigation } from '../modules/match/hooks/useMatchNavigation.ts';
import { useMatchTurnStack } from '../modules/match/hooks/useMatchTurnStack.ts';
import { useGhostRuntime } from '../modules/ghost/useGhostRuntime.ts';
import { useDailyFritzRuntime } from '../modules/daily/useDailyFritzRuntime.ts';
import { useReviewRuntime } from '../modules/review/useReviewRuntime.ts';
import { useFritzRatingDisplay } from '../modules/fritz/useFritzRatingDisplay.ts';
import { useReplayRecorder, useMatchHistoryScrubber } from '../modules/replay/index.ts';
import { useLocalRunSession } from '../modules/bot-turn/index.ts';
import { isFritzTurnHeldByPresentation } from '../modules/bot-turn/fritzPresentation.ts';

export function useBotMatchScreenController(props: BotMatchScreenProps): BotMatchScreenViewProps {
  const {
    mode = 'bot',
    isGuidedMode: isGuidedModeProp = false,
    isAuthoringMode: isAuthoringModeProp = false,
    isAuthoringV2Mode: isAuthoringV2ModeProp = false,
    isGuidedV2Mode: isGuidedV2ModeProp = false,
    ghostProfile = null,
  } = props;

  const guidedBoot = useGuidedLessonBoot({
    mode,
    isGuidedModeProp,
    isAuthoringModeProp,
    isAuthoringV2ModeProp,
    isGuidedV2ModeProp,
  });

  const bootstrap = useBotMatchBootstrap({ props, guidedBoot });
  useGameAnalytics({ ...guidedBoot, mode: bootstrap.mode, isJourneyTrial: bootstrap.isJourneyTrial }, bootstrap.match.gameOver);
  const refs = useBotMatchRefs({
    initialMoveLog: bootstrap.resumablePersistedDailyFritzMatch?.moveLog,
  });

  const chrome = useMatchUiChrome({
    rootRef: refs.rootRef,
    boardStageRef: refs.boardStageRef,
    handAreaRef: refs.handAreaRef,
  });

  const replay = useReplayRecorder(
    bootstrap.resumablePersistedDailyFritzMatch?.moveLog ?? [],
  );

  const localRun = useLocalRunSession(refs.setDrawSequenceActiveBoth);

  const historyScrubber = useMatchHistoryScrubber(replay.moveLog);

  const authoring = useAuthoringCapture({
    isAuthoringMode: guidedBoot.isAuthoringMode,
    isAuthoringV2Mode: guidedBoot.isAuthoringV2Mode,
    match: bootstrap.match,
    matchRef: bootstrap.matchRef,
    fritzSessionReplyRef: refs.fritzSessionReplyRef,
  });

  const presentation = useMatchPresentation({
    bootstrap,
    refs,
    guidedBoot,
    chrome,
    invalidateLocalRuns: localRun.invalidateLocalRuns,
  });

  const ghost = useGhostRuntime({
    props,
    bootstrap,
    guidedBoot,
    refs,
    presentation,
    moveLog: replay.moveLog,
  });

  const dailyFritz = useDailyFritzRuntime({
    props,
    bootstrap,
    guidedBoot,
    moveLog: replay.moveLog,
    ghostResultLoading: ghost.ghostResultLoading,
    ghostResultError: ghost.ghostResultError,
    setGhostResultLoading: ghost.setGhostResultLoading,
    setGhostResultError: ghost.setGhostResultError,
    drawSequenceActive: refs.drawSequenceActive,
  });

  const review = useReviewRuntime({
    props,
    bootstrap,
    guidedBoot,
    moveLog: replay.moveLog,
    localMatchId: ghost.activeLocalMatchId,
  });

  const turns = useMatchTurnStack({
    bootstrap,
    refs,
    guidedBoot,
    presentation,
    ghost,
    dailyFritz,
    authoring,
    replayRecorder: replay.recorder,
    reviewSnapshotRecorder: review.reviewSnapshotRecorder,
    reviewCaptureEnabled: review.reviewCaptureEnabled,
    moveLog: replay.moveLog,
    localRun,
    ghostProfile,
    chrome: {
      isMuted: chrome.isMuted,
      setShowFullCoachTip: chrome.setShowFullCoachTip,
    },
  });

  // Spectators get the same presented state as the player: hold the public snapshot while
  // Fritz's committed turn is still being drawn out, then publish the latest on release.
  const fritzTurnHeld = isFritzTurnHeldByPresentation({
    handActive: presentation.handActive,
    presentation: turns.fritzPresentation,
    drawSequenceActive: refs.drawSequenceActive,
  });
  useEffect(() => {
    if (props.mode === 'daily-fritz' && !fritzTurnHeld) props.onPublicStateChange?.(bootstrap.match);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the effect reads props.mode once on the relevant transition; keying on the whole props object would refire it every render
  }, [bootstrap.match, fritzTurnHeld, props.mode, props.onPublicStateChange]);

  const rating = useFritzRatingDisplay({
    props,
    bootstrap,
    guidedBoot,
    ghost,
  });

  const navigation = useMatchNavigation({
    props,
    bootstrap,
    refs,
    presentation,
    ghost,
    review,
    replayRecorder: replay.recorder,
    setGuidedMatchCandidateSaveStatus: turns.setGuidedMatchCandidateSaveStatus,
    isGuidedV2Mode: guidedBoot.isGuidedV2Mode,
    invalidateLocalRuns: localRun.invalidateLocalRuns,
    clearHandReveal: turns.clearHandReveal,
    setLastBotChoice: turns.setLastBotChoice,
  });

  useBotMatchWindowEvents({
    isDailyFritzMode: bootstrap.isDailyFritzMode,
    showFullCoachTip: chrome.showFullCoachTip,
    setShowFullCoachTip: chrome.setShowFullCoachTip,
  });

  return createBotMatchViewModel({
    props,
    guidedBoot,
    bootstrap,
    refs,
    chrome,
    authoring,
    presentation,
    ghost,
    dailyFritz,
    review,
    turns,
    rating,
    navigation,
    historyScrubber,
  });
}
