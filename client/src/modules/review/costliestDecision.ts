import type { GameAnalysis } from '../../analyzer/moveAnalyzer';
import type { MoveEntry } from '../../game/moveLogger';
import { selectPivotalTurnsFromAnalysis, type PivotalTurnSelectorOptions } from '../../training/pivotalReview/pivotalTurnSelector.ts';

/** The decision that cost the player the most, located for the reviewer. `moveInHand` is the 1-based position the reviewer shows. */
export type CostliestDecision = { moveNumber: number; handNumber: number; moveInHand: number; points: number };

/** Below this (about one scoring tile) a game has no decision worth singling out. */
export const COSTLIEST_DECISION_MIN_POINTS = 5;

/**
 * The single costliest decision of a finished review, or null when nothing clears the floor. The selector only ranks
 * scorable human decisions (forced, heuristic and unevaluated ones are never candidates); the floor applies to the
 * rounded loss, so the card never shows "about 4 points".
 */
export function computeCostliestDecision(
  analysis: GameAnalysis,
  moveLog: MoveEntry[],
  options: Omit<PivotalTurnSelectorOptions, 'analysis' | 'count'>,
): CostliestDecision | null {
  const top = selectPivotalTurnsFromAnalysis(analysis, moveLog, { ...options, count: 1 })?.candidates[0];
  if (!top) return null;
  const points = Math.round(top.evaluation.loss.expectedPointDifferential);
  if (points < COSTLIEST_DECISION_MIN_POINTS) return null;
  for (const hand of analysis.hands) {
    const position = hand.analyzedMoves.findIndex((move) => move.moveNumber === top.moveNumber);
    if (position >= 0) return { moveNumber: top.moveNumber, handNumber: hand.handNumber, moveInHand: position + 1, points };
  }
  return null;
}
