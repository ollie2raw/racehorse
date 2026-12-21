import { useState } from 'react';
import {
  isDurablePvfReviewEnabled,
  isBotPostGameReviewEligible,
  isPostGameReviewAudience,
  isPositionalCoachingProseEnabled,
  isReviewCaptureEnabled,
} from '../../training/pivotalReview/postGameReviewPolicy.ts';
import { PIVOTAL_REVIEW_WIZARD_ENABLED } from '../match/types.ts';
import { usePostGamePivotalReview } from './usePostGamePivotalReview.ts';
import { ReviewSnapshotRecorder } from './ReviewSnapshotRecorder.ts';
import { useGameRecordSave } from './useGameRecordSave.ts';
import { useAuth } from '../../auth/useAuth.ts';
import { useIsUnratedPractice } from '../../bot/unratedPracticeContext';
import { createLocalMatchId } from '../match/hooks/useBotMatchBootstrap.ts';
import type { BotMatchScreenProps } from '../match/types.ts';
import type { UseBotMatchBootstrapResult } from '../match/hooks/useBotMatchBootstrap.ts';
import type { UseGuidedLessonBootResult } from '../guided/index.ts';
import type { MoveEntry } from '../../game/moveLogger.ts';

export type UseReviewRuntimeArgs = {
  props: BotMatchScreenProps;
  bootstrap: UseBotMatchBootstrapResult;
  guidedBoot: UseGuidedLessonBootResult;
  moveLog: readonly MoveEntry[];
  /** The bot match's local id: how the server finds the deal it issued for this game (ranked only). */
  localMatchId?: string | null;
};

export function useReviewRuntime({
  props,
  bootstrap,
  guidedBoot,
  moveLog,
  localMatchId = null,
}: UseReviewRuntimeArgs) {
  const { fritzTier = 'elite', winningScore = 60 } = props;
  const { match, showPostGameOverlays, isPlayVsFritzGameOver } = bootstrap;
  const {
    isGuidedMode,
    isAuthoringMode,
    isAuthoringV2Mode,
    isGuidedV2Mode,
  } = guidedBoot;

  const {
    isGhostMode,
    isDailyFritzMode,
    isJourneyTrial,
  } = bootstrap;

  const { user: authUser, accessToken: sessionAccessToken, loading: authLoading } = useAuth();
  // An unrated practice game from Quick Match counts nowhere: this hook reads the signed-in account from useAuth itself (the bot screen's `userId` prop is
  // null for it), so it must be told explicitly. No game record, no review capture, no review persistence, no post-game review.
  const isUnratedPractice = useIsUnratedPractice();
  const accessToken = isUnratedPractice ? null : sessionAccessToken;
  const authenticatedReviewEnabled =
    !isUnratedPractice && !authLoading && (Boolean(authUser?.id) || import.meta.env.DEV) && isPostGameReviewAudience(authUser?.email);
  const durableReviewEnabled = isDurablePvfReviewEnabled({
    production: import.meta.env.PROD,
    authenticated: Boolean(accessToken),
  });
  const enablePositionalExplanations = isPositionalCoachingProseEnabled(authenticatedReviewEnabled);

  const reviewModeContext = {
    mode: bootstrap.mode,
    isGhostMode,
    isDailyFritzMode,
    isGuidedMode,
    isAuthoringMode,
    isAuthoringV2Mode,
    isGuidedV2Mode,
    isJourneyTrial,
  };

  const botPostGameReviewEligible = isBotPostGameReviewEligible({
    ...reviewModeContext,
    authenticatedReviewEnabled,
  });

  const reviewCaptureEnabled = !isUnratedPractice && isReviewCaptureEnabled(reviewModeContext);

  // Stable session bag — read via recorder.getSnapshots() outside render (A5/A6).
  const [reviewSnapshotRecorder] = useState(() => {
    const sessionId = createLocalMatchId();
    return new ReviewSnapshotRecorder({ sessionId, gameId: sessionId });
  });

  // E1 (game-review-oracle-upgrade-2026-09-13.md, Phase E): a stable
  // per-match identifier, generated once at the earliest available
  // match-start point -- the same lazy useState initializer pattern
  // sessionId above already uses -- mirroring MP's room-code generation
  // (createRoomCommandRequestId, roomTransport.ts). Deliberately a separate
  // value from sessionId/gameId above: those key the in-memory
  // review-capture session itself (decisionId construction), this
  // identifies the real match a persisted game_reviews row belongs to.
  const [sourceMatchId] = useState(() => createLocalMatchId());

  // Every finished standard Play vs Fritz game is saved to the server (the review is derived from it later), whether or
  // not the review UI is shown to this player.
  useGameRecordSave({
    enabled: reviewCaptureEnabled && !isUnratedPractice && Boolean(authUser?.id),
    match,
    moveLog,
    sourceMatchId,
    localMatchId,
    fritzTier,
    winningScore,
  });

  const review = usePostGamePivotalReview({
    match,
    moveLog: [...moveLog],
    botPostGameReviewEligible,
    reviewPersistenceEnabled: durableReviewEnabled,
    accessToken,
    enablePositionalExplanations,
    fritzTier,
    winningScore,
    showPostGameOverlays,
    reviewSnapshotRecorder,
    reviewCaptureEnabled,
    sourceMatchId,
  });

  // Play vs Fritz carries its review inside the result card, so there is one card to read and one place to open the review
  // from; every other mode that is review-eligible keeps this separate prompt.
  const showPostGameReviewPrompt =
    showPostGameOverlays &&
    !isPlayVsFritzGameOver &&
    botPostGameReviewEligible &&
    review.postGameAnalysis != null &&
    !review.postGameReviewDismissed &&
    !(PIVOTAL_REVIEW_WIZARD_ENABLED && review.pivotalReviewOpen) &&
    !(PIVOTAL_REVIEW_WIZARD_ENABLED && review.pivotalReviewSummary);

  const showPlayVsFritzResultOverlay =
    showPostGameOverlays &&
    isPlayVsFritzGameOver &&
    !(PIVOTAL_REVIEW_WIZARD_ENABLED && review.pivotalReviewOpen) &&
    !(PIVOTAL_REVIEW_WIZARD_ENABLED && review.pivotalReviewSummary);

  return {
    ...review,
    botPostGameReviewEligible,
    reviewCaptureEnabled,
    reviewSnapshotRecorder,
    enablePositionalExplanations,
    showPostGameReviewPrompt,
    showPlayVsFritzResultOverlay,
  };
}

export type UseReviewRuntimeResult = ReturnType<typeof useReviewRuntime>;
