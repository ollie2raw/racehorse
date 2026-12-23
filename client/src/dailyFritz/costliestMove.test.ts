import { describe, expect, it } from 'vitest';
import type { ReviewAction, ReviewEvaluationV1 } from '@racehorse/game-core/review';
import { buildCostliestMoveModel, costliestMoveActionText, COSTLIEST_MOVE_MIN_POINTS } from './costliestMove';
import { isCostliestMoveAnalysisComplete } from './costliestMoveGate';
import { matchFixture } from '../training/pivotalReview/pivotalReviewTestFixtures.ts';

type Fixture = ReturnType<typeof matchFixture>;

function withHands(fixture: Fixture, hands: number[][]): Fixture {
  fixture.analysis.hands = hands.map((moves, index) => ({
    handNumber: index + 1,
    analyzedMoves: moves.map((moveNumber) => ({ moveNumber })),
  })) as unknown as Fixture['analysis']['hands'];
  return fixture;
}

const build = (f: Fixture) =>
  buildCostliestMoveModel(f.analysis, f.moveLog, { evaluationsByDecisionId: f.evaluationsByDecisionId, decisionIdByMoveNumber: f.decisionIdByMoveNumber });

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

  it('breaks an exact tie by the earlier move', () => {
    const f = withHands(matchFixture([9, 9, 9]), [[1, 2, 3]]);
    expect(build(f)?.moveNumber).toBe(1);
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

  it('returns null when the played and better actions are the same (nothing to compare)', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    const same: ReviewAction = { kind: 'play', tile: { low: 2, high: 3 }, position: 'left' };
    setActions(f, 1, same, same);
    expect(build(f)).toBeNull();
  });

  it('handles a draw or a pass on either side', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    setActions(f, 1, { kind: 'draw' }, { kind: 'play', tile: { low: 4, high: 4 }, position: 'right' });
    expect(build(f)?.played).toEqual({ kind: 'draw' });
    setActions(f, 1, { kind: 'play', tile: { low: 4, high: 4 }, position: 'right' }, { kind: 'pass' });
    expect(build(f)?.better).toEqual({ kind: 'pass' });
  });

  it('returns null with no evaluations at all, never a made-up card', () => {
    const f = withHands(matchFixture([12]), [[1]]);
    expect(buildCostliestMoveModel(f.analysis, f.moveLog, { evaluationsByDecisionId: new Map(), decisionIdByMoveNumber: f.decisionIdByMoveNumber })).toBeNull();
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
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 0, high: 1 }, position: 'left' })).toBe('0-1 on the left end');
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 6, high: 6 }, position: 'right' })).toBe('6-6 on the right end');
    expect(costliestMoveActionText({ kind: 'play', tile: { low: 2, high: 5 }, position: 'branch-1-2' })).toBe('2-5 on a branch');
    expect(costliestMoveActionText({ kind: 'draw' })).toBe('draw from the boneyard');
    expect(costliestMoveActionText({ kind: 'pass' })).toBe('pass');
  });
});

describe('isCostliestMoveAnalysisComplete', () => {
  const ledger = (over: Partial<Record<string, number>> = {}) => ({ scoredCount: 10, estimateCount: 0, forcedCount: 2, unavailableCount: 0, pendingCount: 0, totalDecisions: 12, entries: [], ...over });
  it('is true only for a fully resolved review', () => {
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger(), reviewUnavailable: false, batchDone: true })).toBe(true);
  });
  it('is false while pending, partly unavailable, estimated, unavailable overall, not done, or with no ledger', () => {
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger({ pendingCount: 1 }), reviewUnavailable: false, batchDone: true })).toBe(false);
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger({ unavailableCount: 1, scoredCount: 9 }), reviewUnavailable: false, batchDone: true })).toBe(false);
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger({ estimateCount: 1, scoredCount: 9 }), reviewUnavailable: false, batchDone: true })).toBe(false);
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger(), reviewUnavailable: true, batchDone: true })).toBe(false);
    expect(isCostliestMoveAnalysisComplete({ ledger: ledger(), reviewUnavailable: false, batchDone: false })).toBe(false);
    expect(isCostliestMoveAnalysisComplete({ ledger: null, reviewUnavailable: false, batchDone: true })).toBe(false);
  });
});
