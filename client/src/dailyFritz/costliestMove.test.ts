import { describe, expect, it } from 'vitest';
import type { ReviewAction, ReviewEvaluationV1 } from '@racehorse/game-core/review';
import { buildCostliestMoveModel, costliestMoveActionText, COSTLIEST_MOVE_MIN_POINTS } from './costliestMove';
import { resolveAccuracyStatValues } from '../training/pivotalReview/PostGameReviewPrompt';
import type { PlayerDecisionLedgerSummary } from '../modules/review/reviewDecisionAccounting';
import type { GameAnalysis } from '../analyzer/moveAnalyzer';
import { computeCostliestDecision } from '../modules/review/costliestDecision';
import { matchFixture } from '../training/pivotalReview/pivotalReviewTestFixtures.ts';

type Fixture = ReturnType<typeof matchFixture>;

function withHands(fixture: Fixture, hands: number[][]): Fixture {
  fixture.analysis.hands = hands.map((moves, index) => ({
    handNumber: index + 1,
    analyzedMoves: moves.map((moveNumber) => ({ moveNumber })),
  })) as unknown as Fixture['analysis']['hands'];
  return fixture;
}

/** The real selection (which decision) followed by the card model (what to show about it), exactly as the review hook and the card compose them. */
const build = (f: Fixture, evaluations: ReadonlyMap<string, ReviewEvaluationV1> = f.evaluationsByDecisionId) =>
  buildCostliestMoveModel(
    f.analysis,
    computeCostliestDecision(f.analysis, f.moveLog, { evaluationsByDecisionId: evaluations, decisionIdByMoveNumber: f.decisionIdByMoveNumber }),
    { evaluationsByDecisionId: evaluations, decisionIdByMoveNumber: f.decisionIdByMoveNumber },
  );

function setActions(f: Fixture, moveNumber: number, played: ReviewAction, best: ReviewAction) {
  const base = f.evaluationsByDecisionId.get(`decision-${moveNumber}`)!;
  const next = { ...base, played: { ...base.played, action: played }, best: { ...base.best, action: best }, candidates: [{ ...base.played, action: played }, { ...base.best, action: best }] } as ReviewEvaluationV1;
  f.evaluationsByDecisionId.set(`decision-${moveNumber}`, next);
}

describe('buildCostliestMoveModel', () => {
  it('names the largest-loss decision with played move, better move and the rounded cost in points', () => {
    const f = withHands(matchFixture([8, 6, 14.4, 7]), [[1, 2], [3, 4]]);
    const model = build(f)!;
    expect(model).toMatchObject({ moveNumber: 3, handNumber: 2, moveInHand: 1, costPoints: 14 });
    expect(model.played).toEqual({ kind: 'play', tile: { low: 0, high: 1 }, position: 'left' });
    expect(model.better).toEqual({ kind: 'play', tile: { low: 5, high: 6 }, position: 'right' });
  });

  it('breaks an exact tie of the raw loss by the earlier move', () => {
    const f = withHands(matchFixture([9, 9, 9]), [[1, 2, 3]]);
    expect(build(f)?.moveNumber).toBe(1);
  });

  it('breaks a tie of the rounded cost on the raw loss first, then the lower move number', () => {
    // 9.4 and 9.45 both round to 9, so the raw loss decides: move 2 is the costlier.
    expect(build(withHands(matchFixture([9.4, 9.45]), [[1, 2]]))).toMatchObject({ moveNumber: 2, costPoints: 9 });
    expect(build(withHands(matchFixture([9.45, 9.4]), [[1, 2]]))).toMatchObject({ moveNumber: 1, costPoints: 9 });
  });

  it('is deterministic: the same input twice gives the same card', () => {
    const f = withHands(matchFixture([5, 11, 7]), [[1, 2, 3]]);
    expect(build(f)).toEqual(build(f));
  });

  it('returns null when no decision cost anything (no better move)', () => {
    expect(build(withHands(matchFixture([0, 0, 0]), [[1, 2, 3]]))).toBeNull();
  });

  it('returns null below the floor, and exposes it as 5 points', () => {
    expect(COSTLIEST_MOVE_MIN_POINTS).toBe(5);
    expect(build(withHands(matchFixture([4.4]), [[1]]))).toBeNull();
  });

  it('never names a forced decision, however large its recorded loss', () => {
    const f = withHands(matchFixture([30, 6]), [[1, 2]]);
    const forced = f.evaluationsByDecisionId.get('decision-1')!;
    f.evaluationsByDecisionId.set('decision-1', { ...forced, candidates: [forced.played] });
    expect(build(f)?.moveNumber).toBe(2);
  });

  it('never names a heuristic estimate', () => {
    const f = withHands(matchFixture([30]), [[1]]);
    const e = f.evaluationsByDecisionId.get('decision-1')!;
    f.evaluationsByDecisionId.set('decision-1', { ...e, evidence: { source: 'heuristic', confidence: 'low', displayLabel: 'Heuristic estimate' } });
    expect(build(f)).toBeNull();
  });

  it('handles a draw or a pass on either side', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    setActions(f, 1, { kind: 'draw' }, { kind: 'play', tile: { low: 4, high: 4 }, position: 'right' });
    expect(build(f)?.played).toEqual({ kind: 'draw' });
    setActions(f, 1, { kind: 'play', tile: { low: 4, high: 4 }, position: 'right' }, { kind: 'pass' });
    expect(build(f)?.better).toEqual({ kind: 'pass' });
  });

  it('returns null when no decision was selected', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    expect(buildCostliestMoveModel(f.analysis, null, { evaluationsByDecisionId: f.evaluationsByDecisionId, decisionIdByMoveNumber: f.decisionIdByMoveNumber })).toBeNull();
  });

  it('returns null with no evaluations at all, never a made-up card', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    expect(build(f, new Map())).toBeNull();
  });

  it('carries the board as it stood before the move, taken from the analysis only', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    const board = { marker: 'before' } as unknown as Fixture['analysis']['analyzedMoves'][number]['boardRenderState'];
    f.analysis.analyzedMoves[0]!.boardRenderState = board;
    expect(build(f)?.board).toBe(board);
  });
});

describe('costliestMoveActionText', () => {
  it('words each action plainly', () => {
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 0, high: 1 }, position: 'left' })).toBe('0-1, left end');
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 6, high: 6 }, position: 'right' })).toBe('6-6, right end');
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 2, high: 5 }, position: 'branch-1-2' })).toBe('2-5, a branch');
    expect(costliestMoveActionText({ kind: 'draw' })).toBe('draw from the boneyard');
    expect(costliestMoveActionText({ kind: 'pass' })).toBe('pass');
  });
});

describe('when the card may show: the same "fully resolved" test as the accuracy and grade', () => {
  const analysis = { accuracyModel: { status: 'complete', heuristicMoveCount: 0, unavailableMoveCount: 0, coverageFraction: 1, accuracy: 70, grade: 'B' } } as unknown as GameAnalysis;
  const ledger = (over: Partial<Record<string, number>> = {}) => ({ scoredCount: 10, estimateCount: 0, forcedCount: 2, unavailableCount: 0, pendingCount: 0, totalDecisions: 12, entries: [], ...over }) as unknown as PlayerDecisionLedgerSummary;
  const complete = (decisionLedger: PlayerDecisionLedgerSummary | null, over: { reviewUnavailable?: boolean; accuracyModelPending?: boolean } = {}) =>
    resolveAccuracyStatValues({ analysis, accuracyModelPending: false, reviewUnavailable: false, decisionLedger, ...over }).complete;
  it('is true only for a fully resolved review', () => {
    expect(complete(ledger())).toBe(true);
  });
  it('is false while pending, estimated, partly unavailable, unavailable overall, model pending, or with no ledger', () => {
    expect(complete(ledger({ pendingCount: 1 }))).toBe(false);
    expect(complete(ledger({ estimateCount: 1, scoredCount: 9 }))).toBe(false);
    expect(complete(ledger({ unavailableCount: 1, scoredCount: 9 }))).toBe(false);
    expect(complete(ledger(), { reviewUnavailable: true })).toBe(false);
    expect(complete(ledger(), { accuracyModelPending: true })).toBe(false);
    expect(complete(null)).toBe(false);
  });
});
