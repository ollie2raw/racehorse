import { describe, expect, it } from 'vitest';
import type { ReviewEvaluationV1 } from '@racehorse/game-core/review';
import { COSTLIEST_DECISION_MIN_POINTS, computeCostliestDecision } from './costliestDecision.ts';
import { matchFixture } from '../../training/pivotalReview/pivotalReviewTestFixtures.ts';

type Fixture = ReturnType<typeof matchFixture>;

/** Lays the fixture's moves out into hands; each inner array is one hand's move numbers (draws/passes included). */
function withHands(fixture: Fixture, hands: number[][]): Fixture {
  fixture.analysis.hands = hands.map((moves, index) => ({
    handNumber: index + 1,
    analyzedMoves: moves.map((moveNumber) => ({ moveNumber })),
  })) as unknown as Fixture['analysis']['hands'];
  return fixture;
}

const compute = (f: Fixture) =>
  computeCostliestDecision(f.analysis, f.moveLog, {
    winningScore: 60,
    evaluationsByDecisionId: f.evaluationsByDecisionId,
    decisionIdByMoveNumber: f.decisionIdByMoveNumber,
  });

describe('computeCostliestDecision', () => {
  it('picks the largest-loss scorable decision and locates it by hand and 1-based position within the hand', () => {
    // Hand 2 opens with a draw (move 4) and a pass (move 5) ahead of the costly play (move 6).
    const fixture = withHands(matchFixture([8, 6, 9, 0, 0, 14.4, 7]), [[1, 2, 3], [4, 5, 6, 7]]);
    expect(compute(fixture)).toEqual({ moveNumber: 6, handNumber: 2, moveInHand: 3, points: 14 });
  });

  it('reports a first-in-hand decision as position 1 of its hand', () => {
    const fixture = withHands(matchFixture([6, 3, 12]), [[1, 2], [3]]);
    expect(compute(fixture)).toEqual({ moveNumber: 3, handNumber: 2, moveInHand: 1, points: 12 });
  });

  it('returns null when the costliest decision is not in any hand', () => {
    const fixture = withHands(matchFixture([20]), [[99]]);
    expect(compute(fixture)).toBeNull();
  });

  describe('the 5-point floor applies to the rounded loss', () => {
    const only = (loss: number) => compute(withHands(matchFixture([loss]), [[1]]));

    it('exposes the floor as 5', () => {
      expect(COSTLIEST_DECISION_MIN_POINTS).toBe(5);
    });
    it('drops a 4.4 loss (rounds to 4)', () => {
      expect(only(4.4)).toBeNull();
    });
    it('keeps a 4.6 loss, which rounds up to 5', () => {
      expect(only(4.6)).toEqual({ moveNumber: 1, handNumber: 1, moveInHand: 1, points: 5 });
    });
    it('keeps exactly 5', () => {
      expect(only(5)?.points).toBe(5);
    });
    it('reports the rounded value, not the raw loss', () => {
      expect(only(11.5)?.points).toBe(12);
      expect(only(11.4)?.points).toBe(11);
    });
  });

  describe('never chooses an unscorable decision, even with the largest loss', () => {
    const base = () => withHands(matchFixture([50, 7]), [[1, 2]]);

    it('skips a forced decision (a single legal action)', () => {
      const f = base();
      const forced = f.evaluationsByDecisionId.get('decision-1')!;
      f.evaluationsByDecisionId.set('decision-1', { ...forced, candidates: [forced.played], best: forced.played });
      expect(compute(f)).toMatchObject({ moveNumber: 2, points: 7 });
    });

    it('skips a heuristic-only estimate', () => {
      const f = base();
      const exact = f.evaluationsByDecisionId.get('decision-1')!;
      const heuristic: ReviewEvaluationV1 = { ...exact, evidence: { source: 'heuristic', confidence: 'low', displayLabel: 'Heuristic estimate' } };
      f.evaluationsByDecisionId.set('decision-1', heuristic);
      expect(compute(f)).toMatchObject({ moveNumber: 2, points: 7 });
    });

    it('skips a decision whose evaluation is unavailable or not yet scored', () => {
      const f = base();
      const exact = f.evaluationsByDecisionId.get('decision-1')!;
      f.evaluationsByDecisionId.set('decision-1', {
        ...exact,
        evaluationProvenance: { lifecycle: 'FAILED_RETRYABLE', unavailableReason: 'timeout' },
      } as unknown as ReviewEvaluationV1);
      expect(compute(f)).toMatchObject({ moveNumber: 2, points: 7 });
    });

    it('skips a decision with no evaluation in the batch', () => {
      const f = base();
      f.evaluationsByDecisionId.delete('decision-1');
      expect(compute(f)).toMatchObject({ moveNumber: 2, points: 7 });
    });

    it('skips a decision with no decision id', () => {
      const f = base();
      f.decisionIdByMoveNumber.delete(1);
      expect(compute(f)).toMatchObject({ moveNumber: 2, points: 7 });
    });

    it('returns null when only unscorable decisions are costly', () => {
      const f = withHands(matchFixture([50]), [[1]]);
      f.evaluationsByDecisionId.clear();
      expect(compute(f)).toBeNull();
    });
  });

  it('never chooses an opponent move', () => {
    const f = withHands(matchFixture([60, 9]), [[1, 2]]);
    f.moveLog[0].player = 'opponent';
    expect(compute(f)).toMatchObject({ moveNumber: 2, points: 9 });
  });

  it('returns null for an empty game and for a clean one', () => {
    expect(compute(withHands(matchFixture([]), []))).toBeNull();
    expect(compute(withHands(matchFixture([0, 0, 1.2]), [[1, 2, 3]]))).toBeNull();
  });
});
