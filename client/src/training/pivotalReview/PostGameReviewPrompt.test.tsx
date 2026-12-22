// @vitest-environment jsdom
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { GameAnalysis } from '../../analyzer/moveAnalyzer.ts';
import type { GameAccuracyModelResult } from '@racehorse/review-engine';
import { PAUSED_FOR_LIVE_PLAY_TEXT } from '../../modules/review/pausedCopy';
import { PostGameReviewPrompt } from './PostGameReviewPrompt.tsx';

function baseAnalysis(overrides: Partial<GameAnalysis> = {}): GameAnalysis {
  return {
    accuracy: 77.3,
    grade: 'B',
    analyzedAt: 0,
    analyzedMoves: [],
    timeline: [],
    hands: [],
    oracleMode: 'tier',
    tierPlayed: 'standard',
    oracleLabel: 'Fritz',
    worstHandNumber: null,
    consequenceByMoveNumber: {},
    ...overrides,
  };
}

const requiredProps = {
  open: true,
  modeLabel: 'Play vs Fritz',
  resultLabel: 'Victory',
  won: true,
  youScore: 60,
  opponentScore: 40,
  opponentLabel: 'Fritz',
  onReviewGame: vi.fn(),
  onSkip: vi.fn(),
};

describe('PostGameReviewPrompt — accuracy/grade three-state rendering (C4 UI follow-up)', () => {
  it('pending: shows a loading state for both stats, never the legacy numbers as a placeholder', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
      />,
    );
    const accuracyStat = screen.getByText('Accuracy').closest('.dfd__stat');
    const gradeStat = screen.getByText('Grade').closest('.dfd__stat');
    expect(accuracyStat).toHaveTextContent('Analyzing game…');
    expect(gradeStat).toHaveTextContent('—');
    expect(screen.queryByText('77.3%')).not.toBeInTheDocument();
  });

  it('pending with ledger: shows Analyzing N / M decisions progress', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        decisionLedger={{
          scoredCount: 30,
          estimateCount: 0,
          forcedCount: 4,
          unavailableCount: 0,
          pendingCount: 3,
          totalDecisions: 37,
          entries: [],
        }}
      />,
    );
    expect(screen.getByText('Analyzing 30 / 33 decisions')).toBeInTheDocument();
  });

  it('accuracyModel missing: never publishes legacy accuracy without completed analysis', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending={false}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
    expect(screen.getByText('—', { selector: '.is-accent' })).toBeInTheDocument();
  });

  it('partial coverage never publishes accuracy or Fritz as an authority', () => {
    const accuracyModel: GameAccuracyModelResult = {
      status: 'partial',
      accuracyModelVersion: 'accuracy-model-v5-action-forced-2026-09-22',
      accuracy: null,
      grade: null,
      heuristicMoveCount: 20,
      totalNonForcedMoveCount: 47,
      coverageFraction: 27 / 47,
    };
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis({ accuracyModel })}
        accuracyModelPending={false}
        decisionLedger={{ scoredCount: 27, estimateCount: 20, forcedCount: 0, unavailableCount: 0, pendingCount: 0, totalDecisions: 47, entries: [] }}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
    expect(screen.getByText('Analyzing 27 / 47 decisions')).toBeInTheDocument();
  });

  it('partial with scored subset hides accuracy and suppresses letter grade', () => {
    const accuracyModel: GameAccuracyModelResult = {
      status: 'partial',
      accuracyModelVersion: 'accuracy-model-v5-action-forced-2026-09-22',
      accuracy: 88.1,
      grade: null,
      heuristicMoveCount: 5,
      totalNonForcedMoveCount: 40,
      coverageFraction: 35 / 40,
    };
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis({ accuracyModel })}
        accuracyModelPending={false}
        decisionLedger={{ scoredCount: 35, estimateCount: 5, forcedCount: 0, unavailableCount: 0, pendingCount: 0, totalDecisions: 40, entries: [] }}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
    expect(screen.getByText('Analyzing 35 / 40 decisions')).toBeInTheDocument();
    expect(screen.queryByText('A', { selector: '.is-accent' })).not.toBeInTheDocument();
    expect(screen.getByText('—', { selector: '.is-accent' })).toBeInTheDocument();
  });

  it('status complete: shows unqualified accuracy + letter grade', () => {
    const accuracyModel: GameAccuracyModelResult = {
      status: 'complete',
      accuracyModelVersion: 'accuracy-model-v5-action-forced-2026-09-22',
      accuracy: 95,
      grade: 'S',
      heuristicMoveCount: 0,
      totalNonForcedMoveCount: 30,
      coverageFraction: 1,
    };
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis({ accuracyModel })}
        accuracyModelPending={false}
        decisionLedger={{ scoredCount: 30, estimateCount: 0, forcedCount: 0, unavailableCount: 0, pendingCount: 0, totalDecisions: 30, entries: [] }}
      />,
    );
    expect(screen.getByText('95.0%')).toBeInTheDocument();
    expect(screen.getByText('S', { selector: '.is-accent' })).toBeInTheDocument();
    expect(screen.queryByText(/Scored accuracy/)).not.toBeInTheDocument();
  });

  it('unavailable non-forced via ledger cannot publish scored accuracy', () => {
    const accuracyModel: GameAccuracyModelResult = {
      status: 'complete',
      accuracyModelVersion: 'accuracy-model-v5-action-forced-2026-09-22',
      accuracy: 90,
      grade: 'A',
      heuristicMoveCount: 0,
      unavailableMoveCount: 1,
      totalNonForcedMoveCount: 10,
      coverageFraction: 1,
    };
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis({ accuracyModel })}
        accuracyModelPending={false}
        decisionLedger={{
          scoredCount: 8,
          estimateCount: 0,
          forcedCount: 2,
          unavailableCount: 1,
          pendingCount: 0,
          totalDecisions: 11,
          entries: [],
        }}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
    expect(screen.getByText('Analyzing 8 / 9 decisions')).toBeInTheDocument();
    expect(screen.getByText('—', { selector: '.is-accent' })).toBeInTheDocument();
    expect(screen.queryByText('A', { selector: '.is-accent' })).not.toBeInTheDocument();
  });

  it('production failure shape 20 scored / 3 forced / 33 unavailable stays analyzing, never 92.5%', () => {
    const accuracyModel: GameAccuracyModelResult = {
      status: 'partial',
      accuracyModelVersion: 'accuracy-model-v5-action-forced-2026-09-22',
      accuracy: 92.5,
      grade: null,
      heuristicMoveCount: 20,
      unavailableMoveCount: 33,
      totalNonForcedMoveCount: 53,
      coverageFraction: 20 / 53,
    };
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis({ accuracyModel })}
        accuracyModelPending={false}
        decisionLedger={{
          scoredCount: 20,
          estimateCount: 0,
          forcedCount: 3,
          unavailableCount: 33,
          pendingCount: 0,
          totalDecisions: 56,
          entries: [],
        }}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
    expect(screen.getByText('Analyzing 20 / 53 decisions')).toBeInTheDocument();
    expect(screen.queryByText('92.5%')).not.toBeInTheDocument();
  });

  it('review unavailable: says so instead of Analyzing forever, and keeps the actions', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewUnavailable
      />,
    );
    const accuracyStat = screen.getByText('Accuracy').closest('.dfd__stat');
    expect(accuracyStat).toHaveTextContent('Unavailable');
    expect(screen.getByText('Review unavailable for this game.')).toBeInTheDocument();
    expect(screen.queryByText('Analyzing game…')).not.toBeInTheDocument();
    expect(screen.queryByText('77.3%')).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review Game' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
  });
});

describe('PostGameReviewPrompt — review switched off on the server', () => {
  it('says the review is switched off and does not offer an Analyze again that cannot work', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewUnavailable
        reviewUnavailableReason="sweep_disabled"
        onRetryReview={vi.fn()}
      />,
    );
    expect(screen.getByText(/switched off right now/i)).toBeInTheDocument();
    expect(screen.queryByText(/couldn't finish analyzing/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Analyze again' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Review Game' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
  });

  it('a job that really failed still offers Analyze again', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewUnavailable
        reviewUnavailableReason="failed"
        onRetryReview={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Analyze again' })).toBeInTheDocument();
  });
});

describe('PostGameReviewPrompt — a queued or stalled review says so', () => {
  it('says Queued, not "Analyzing 0 / N", while nothing holds the job', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: false, sweepErrorCode: null }}
      />,
    );
    expect(screen.getByText('Queued…')).toBeInTheDocument();
    expect(screen.getByText(/waiting for the analysis to start/i)).toBeInTheDocument();
    expect(screen.queryByText(/Analyzing game/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('a pause past its bound says the analysis is busy and offers Try again', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: true, sweepErrorCode: null, pausedForLivePlay: true }}
        onRetryReview={() => undefined}
      />,
    );
    expect(screen.getByText('Analysis is busy, try again in a few minutes')).toBeInTheDocument();
    expect(screen.queryByText(PAUSED_FOR_LIVE_PLAY_TEXT)).toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('says it is paused for a quieter moment, not Queued, with no "taking longer" note and no Try again', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: false, sweepErrorCode: null, pausedForLivePlay: true }}
        onRetryReview={() => undefined}
      />,
    );
    expect(screen.getByText('Paused…')).toBeInTheDocument();
    expect(screen.getByText(PAUSED_FOR_LIVE_PLAY_TEXT)).toBeInTheDocument();
    expect(screen.queryByText('Queued…')).not.toBeInTheDocument();
    expect(screen.queryByText(/taking longer than expected/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
  });

  it('keeps saying Analyzing once a pass is running', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'running', stalled: false, sweepErrorCode: null }}
      />,
    );
    expect(screen.getByText('Analyzing game…')).toBeInTheDocument();
  });

  it('after a stall says it is taking longer than expected and offers Try again, which calls back', () => {
    const onRetryReview = vi.fn();
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: true, sweepErrorCode: null }}
        onRetryReview={onRetryReview}
      />,
    );
    expect(screen.getByText(/taking longer than expected/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetryReview).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Analyze again' })).not.toBeInTheDocument();
  });

  it('names a setup problem on our side, not the game, when the server reports one', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: true, sweepErrorCode: 'rpc_missing' }}
        onRetryReview={vi.fn()}
      />,
    );
    expect(screen.getByText(/setup problem on our side/i)).toBeInTheDocument();
    expect(screen.getByText(/nothing is wrong with your game/i)).toBeInTheDocument();
  });

  it('a stalled review is still reviewable: Review Game and Skip stay', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewWait={{ stage: 'queued', stalled: true, sweepErrorCode: null }}
        onRetryReview={vi.fn()}
      />,
    );
    expect(screen.getByRole('button', { name: 'Review Game' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
  });
});

describe('PostGameReviewPrompt — "Analyze again" when the server gave up', () => {
  it('offers Analyze again, and calls back when pressed', () => {
    const onRetryReview = vi.fn();
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewUnavailable
        onRetryReview={onRetryReview}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent("We couldn't finish analyzing this game");
    fireEvent.click(screen.getByRole('button', { name: 'Analyze again' }));
    expect(onRetryReview).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Review Game' })).toBeInTheDocument();
  });

  it('disables the button and says so while restarting', () => {
    render(
      <PostGameReviewPrompt
        {...requiredProps}
        analysis={baseAnalysis()}
        accuracyModelPending
        reviewUnavailable
        onRetryReview={vi.fn()}
        reviewRetryState="retrying"
      />,
    );
    expect(screen.getByRole('button', { name: 'Analyze again' })).toBeDisabled();
    expect(screen.getByRole('status')).toHaveTextContent('Restarting the analysis');
  });

  it('explains a too-soon retry and a failed request in words', () => {
    const { rerender } = render(
      <PostGameReviewPrompt {...requiredProps} analysis={baseAnalysis()} accuracyModelPending reviewUnavailable onRetryReview={vi.fn()} reviewRetryState="cooldown" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Please wait a minute');
    rerender(
      <PostGameReviewPrompt {...requiredProps} analysis={baseAnalysis()} accuracyModelPending reviewUnavailable onRetryReview={vi.fn()} reviewRetryState="error" />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Check your connection');
  });

  it('is not offered while the review is still analyzing or when no retry handler exists', () => {
    const { rerender } = render(
      <PostGameReviewPrompt {...requiredProps} analysis={baseAnalysis()} accuracyModelPending onRetryReview={vi.fn()} />,
    );
    expect(screen.queryByRole('button', { name: 'Analyze again' })).not.toBeInTheDocument();
    rerender(<PostGameReviewPrompt {...requiredProps} analysis={baseAnalysis()} accuracyModelPending reviewUnavailable />);
    expect(screen.queryByRole('button', { name: 'Analyze again' })).not.toBeInTheDocument();
  });
});
