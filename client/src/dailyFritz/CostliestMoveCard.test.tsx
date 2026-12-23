// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CostliestMoveSlot, { type CostliestMoveSlotProps, COSTLIEST_MOVE_CAVEAT, CostliestMoveCard } from './CostliestMoveCard';
import { computeCostliestDecision } from '../modules/review/costliestDecision';
import { matchFixture } from '../training/pivotalReview/pivotalReviewTestFixtures.ts';

vi.mock('../components/Board', () => ({ Board: () => <div data-testid="board" /> }));
afterEach(cleanup);

type ReviewOverrides = { evaluations?: Map<string, unknown> };
function slotProps(losses: number[], over: ReviewOverrides = {}) {
  const f = matchFixture(losses);
  f.analysis.hands = [{ handNumber: 2, analyzedMoves: f.analysis.analyzedMoves.map((m) => ({ moveNumber: m.moveNumber })) }] as unknown as typeof f.analysis.hands;
  f.analysis.accuracyModel = { status: 'complete', heuristicMoveCount: 0, unavailableMoveCount: 0, coverageFraction: 1, accuracy: 70, grade: 'B' } as never;
  const review = {
    postGameAnalysis: f.analysis,
    costliestDecision: computeCostliestDecision(f.analysis, f.moveLog, { evaluationsByDecisionId: f.evaluationsByDecisionId, decisionIdByMoveNumber: f.decisionIdByMoveNumber }),
    accuracyModelPending: false,
    reviewUnavailable: false,
    reviewWait: null,
    decisionLedger: { scoredCount: 10, estimateCount: 0, forcedCount: 2, unavailableCount: 0, pendingCount: 0, totalDecisions: 12, entries: [] },
    reviewWorkerBatch: { resultsByDecisionId: over.evaluations ?? f.evaluationsByDecisionId },
    decisionIdByMoveNumber: f.decisionIdByMoveNumber,
  } as unknown as CostliestMoveSlotProps['review'];
  return { review };
}

describe('the costliest move card', () => {
  it('shows the position, the move played, the better move and the cost', () => {
    render(<CostliestMoveSlot {...slotProps([6, 12, 7])} />);
    expect(screen.getByRole('heading', { name: 'Your costliest move: hand 2, move 2' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Your costliest move: hand 2, move 2' })).toBeInTheDocument();
    expect(screen.getByTestId('board')).toBeInTheDocument();
    expect(screen.getByText('0-1, left end')).toBeInTheDocument();
    expect(screen.getByText('5-6, right end')).toBeInTheDocument();
    expect(screen.getByText('About 12 points')).toBeInTheDocument();
    expect(screen.getByText(COSTLIEST_MOVE_CAVEAT)).toBeInTheDocument();
  });

  it('rounds half a point up: a 4.5 loss reads "About 5 points"', () => {
    render(<CostliestMoveSlot {...slotProps([4.5])} />);
    expect(screen.getByText('About 5 points')).toBeInTheDocument();
  });

  it('shows nothing when no decision clears the floor, never a placeholder', () => {
    const { container } = render(<CostliestMoveSlot {...slotProps([0, 2, 4])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing with no evaluations', () => {
    const { container } = render(<CostliestMoveSlot {...slotProps([12], { evaluations: new Map() })} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('words a draw without a tile', () => {
    render(<CostliestMoveCard model={{ moveNumber: 1, handNumber: 1, moveInHand: 1, costPoints: 9, played: { kind: 'draw' }, better: { kind: 'pass' }, board: null as never }} />);
    expect(screen.getByText('draw from the boneyard')).toBeInTheDocument();
    expect(screen.getByText('About 9 points')).toBeInTheDocument();
  });
});
