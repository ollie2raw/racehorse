import React, { useEffect, useState } from 'react';
import { PlayVsFritzResultOverlay } from './PlayVsFritzResultOverlay';
import { buildPostGameReviewView } from './postGameReviewView';
import { isFirstRegularGamePending, markFirstRegularGameDone } from '../home/firstRegularGamePolicy';
import { useIsUnratedPractice } from './unratedPracticeContext';
import { formatRatingDelta } from '../modules/ghost/ghostMatchHelpers.ts';

import type { SeriesTally } from '../match/seriesTally';
import type { GhostCompletionResult } from '../ghost/api';
import type { GameAnalysis } from '../analyzer/moveAnalyzer';
import type { AppMode } from '../appRouteTypes';
import type { PlayerDecisionLedgerSummary } from '../modules/review/reviewDecisionAccounting';
import type { ReviewUnavailableReason, ReviewWaitState } from '../modules/review/reviewCompletionClient';
import type { ReviewRetryUiState } from '../training/pivotalReview/PostGameReviewPrompt';

export interface BotPostGameCardProps {
  showPlayVsFritzResultOverlay: boolean;
  winnerId: 'you' | 'bot' | null;
  opponentLabel: string;
  youScore: number;
  botScore: number;
  isJourneyTrial: boolean;
  hasConfirmedFritzRatingUpdate: boolean;
  fritzNewGlickoRating: number | null;
  fritzGlickoDelta: number | null;
  ghostResult: GhostCompletionResult | null;
  onNavigate: ((mode: AppMode) => void) | null;
  botPostGameReviewEligible: boolean;
  postGameAnalysisPending: boolean;
  postGameAnalysis: GameAnalysis | null;
  accuracyModelPending: boolean;
  reviewUnavailable?: boolean;
  reviewUnavailableReason?: ReviewUnavailableReason | null;
  reviewWait?: ReviewWaitState | null;
  decisionLedger?: PlayerDecisionLedgerSummary | null;
  reviewRetryState?: ReviewRetryUiState;

  onRematch: () => void;
  onChangeSetup: () => void;
  onHome?: () => void;
  exitJourneyTrial: (success: boolean) => void;
  onReviewGame: () => void;
  onRetryReview?: () => void;
  /** The decision that cost the most, once the review is ready; "See it" opens the reviewer on it. */
  costliestDecision?: { handNumber: number; moveInHand: number; moveNumber: number; points: number } | null;
  onOpenReviewAtMove?: (moveNumber: number) => void;
  /** Present for a guest: offers to keep this game by creating an account. */
  onSaveGuestGame?: () => void;
  /** Guest play funnel: a signed-out visitor's practice game from the Daily Fritz hub. Ignored when `onSaveGuestGame` is present. */
  signUpInvite?: { text: string; actionLabel: string; onAction: () => void } | null;
  /** Running record against this opponent across rematches. Not shown for a Journey trial. */
  series?: SeriesTally;
}

const BotPostGameCardBody: React.FC<BotPostGameCardProps> = ({
  winnerId,
  opponentLabel,
  youScore,
  botScore,
  isJourneyTrial,
  hasConfirmedFritzRatingUpdate,
  fritzNewGlickoRating,
  fritzGlickoDelta,
  onNavigate,
  botPostGameReviewEligible,
  postGameAnalysisPending,
  postGameAnalysis,
  accuracyModelPending,
  reviewUnavailable = false,
  reviewUnavailableReason = null,
  reviewWait = null,
  decisionLedger = null,
  reviewRetryState = 'idle',
  onRematch,
  onChangeSetup,
  onHome,
  exitJourneyTrial,
  onReviewGame,
  onRetryReview,
  costliestDecision = null,
  onOpenReviewAtMove,
  onSaveGuestGame,
  signUpInvite,
  series,
}) => {
  // Read when THIS result overlay mounts (the outer card unmounts this body between games, so a Rematch gives the next result
  // a fresh read), before the effect below marks the flag. Only regular Play vs Fritz games mount the overlay (not guided, Daily
  // Fritz, ghost or authoring: see isPlayVsFritzGameOver); a Journey trial is excluded here.
  const [pendingAtMount] = useState(() => isFirstRegularGamePending());
  // An unrated practice game from Quick Match counts nowhere, including as a player's first regular game.
  const isUnratedPractice = useIsUnratedPractice();
  const isFirstRegularResult = pendingAtMount && !isJourneyTrial && !isUnratedPractice;
  useEffect(() => {
    if (isFirstRegularResult) markFirstRegularGameDone();
  }, [isFirstRegularResult]);

  const review = isJourneyTrial
    ? null
    : buildPostGameReviewView({
        eligible: botPostGameReviewEligible,
        analysis: postGameAnalysis,
        analysisPending: postGameAnalysisPending,
        accuracyModelPending,
        reviewUnavailable,
        reviewUnavailableReason,
        reviewWait,
        decisionLedger,
        retryAvailable: Boolean(onRetryReview),
        retryState: reviewRetryState,
        costliestDecision,
        onOpenReviewAtMove,
      });

  // Only a rating change the server has confirmed is shown. A pending sync, a prediction or a missing update shows nothing:
  // the player's rating is in the header, and "syncing…" that never resolves says nothing true.
  const confirmedRating = !isJourneyTrial && hasConfirmedFritzRatingUpdate && fritzGlickoDelta != null && fritzNewGlickoRating != null
    ? `Rating ${formatRatingDelta(fritzGlickoDelta)} · ${fritzNewGlickoRating}`
    : null;

  return (
    <PlayVsFritzResultOverlay
      won={winnerId === 'you'}
      opponentLabel={opponentLabel}
      youScore={youScore}
      botScore={botScore}
      ratingSlot={confirmedRating ?? undefined}
      ratingChange={confirmedRating && fritzGlickoDelta != null && fritzNewGlickoRating != null ? { rating: fritzNewGlickoRating, delta: fritzGlickoDelta } : undefined}
      onRematch={onRematch}
      onChangeSetup={onChangeSetup}
      onHome={onHome}
      showHome={Boolean(onNavigate)}
      customActions={
        isJourneyTrial
          ? winnerId === 'you'
            ? [
                {
                  label: 'Continue Trail',
                  onClick: () => exitJourneyTrial(true),
                  variant: 'primary',
                },
                { label: 'Try Again', onClick: onRematch, variant: 'secondary' },
              ]
            : [
                { label: 'Try Again', onClick: onRematch, variant: 'primary' },
                {
                  label: 'Return to Trail',
                  onClick: () => exitJourneyTrial(false),
                  variant: 'secondary',
                },
              ]
          : undefined
      }
      review={review}
      series={isJourneyTrial ? undefined : series}
      firstResult={isFirstRegularResult}
      onReviewGame={onReviewGame}
      onRetryReview={onRetryReview}
      savePrompt={
        onSaveGuestGame && !isJourneyTrial
          ? {
              text: 'Keep this game and your history: create an account. Nothing you have played is lost.',
              actionLabel: 'Create account',
              // Leave this card first (back to setup), so the sign-up sheet opens over a normal screen, not under it.
              onAction: () => {
                onChangeSetup();
                onSaveGuestGame();
              },
            }
          : signUpInvite && !isJourneyTrial
            ? {
                text: signUpInvite.text,
                actionLabel: signUpInvite.actionLabel,
                onAction: () => {
                  onChangeSetup();
                  signUpInvite.onAction();
                },
              }
            : undefined
      }
    />
  );
};

/** The result card. The body mounts only while the overlay is shown, so each result reads the first-game flag afresh. */
export const BotPostGameCard: React.FC<BotPostGameCardProps> = (props) =>
  props.showPlayVsFritzResultOverlay ? <BotPostGameCardBody {...props} /> : null;
