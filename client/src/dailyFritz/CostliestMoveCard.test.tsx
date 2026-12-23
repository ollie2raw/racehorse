// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import CostliestMoveSlot, { COSTLIEST_MOVE_CAVEAT, CostliestMoveCard, costliestMoveCostText, costliestMoveHeading } from './CostliestMoveCard';
import { matchFixture } from '../training/pivotalReview/pivotalReviewTestFixtures.ts';

vi.mock('../components/Board', () => ({ Board: () => <div data-testid="board" /> }));
vi.mock('../components/DominoTile', () => ({ DominoTile: ({ tile }: { tile: { low: number; high: number } }) => <span data-testid="tile">{tile.low}|{tile.high}</span> }));
afterEach(cleanup);

function slotProps(losses: number[]) {
  const f = matchFixture(losses);
  f.analysis.hands = [{ handNumber: 2, analyzedMoves: f.analysis.analyzedMoves.map((m) => ({ moveNumber: m.moveNumber })) }] as unknown as typeof f.analysis.hands;
  return { analysis: f.analysis, moveLog: f.moveLog, evaluationsByDecisionId: f.evaluationsByDecisionId, decisionIdByMoveNumber: f.decisionIdByMoveNumber };
}

describe('the costliest move card', () => {
  it('shows the position, the move played, the better move and the cost', () => {
    render(<CostliestMoveSlot {...slotProps([6, 12, 7])} />);
    expect(screen.getByRole('region', { name: 'Your costliest move' })).toBeInTheDocument();
    expect(screen.getByText('Your costliest move: hand 2, move 2')).toBeInTheDocument();
    expect(screen.getByTestId('board')).toBeInTheDocument();
    expect(screen.getByText('0-1 on the left end')).toBeInTheDocument();
    expect(screen.getByText('5-6 on the right end')).toBeInTheDocument();
    expect(screen.getByText('About 12 points')).toBeInTheDocument();
    expect(screen.getByText(COSTLIEST_MOVE_CAVEAT)).toBeInTheDocument();
  });

  it('shows nothing when no decision clears the floor, never a placeholder', () => {
    const { container } = render(<CostliestMoveSlot {...slotProps([0, 2, 4])} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing with no evaluations', () => {
    const props = slotProps([12]);
    const { container } = render(<CostliestMoveSlot {...props} evaluationsByDecisionId={new Map()} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('words a single point in the singular and a draw without a tile', () => {
    expect(costliestMoveCostText(1)).toBe('About 1 point');
    expect(costliestMoveHeading({ handNumber: 1, moveInHand: 3 })).toBe('Your costliest move: hand 1, move 3');
    render(<CostliestMoveCard model={{ moveNumber: 1, handNumber: 1, moveInHand: 1, costPoints: 9, played: { kind: 'draw' }, better: { kind: 'pass' }, board: null as never }} />);
    expect(screen.getByText('draw from the boneyard')).toBeInTheDocument();
    expect(screen.queryByTestId('tile')).not.toBeInTheDocument();
  });
});
