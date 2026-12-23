import type { ReviewAction, ReviewEvaluationV1 } from '@racehorse/game-core/review';
import type { AnalyzedMove, GameAnalysis } from '../analyzer/moveAnalyzer';
import { COSTLIEST_DECISION_MIN_POINTS, type CostliestDecision } from '../modules/review/costliestDecision';

/**
 * Daily Fritz "costliest move": derivation from review data that already exists. Nothing here searches, stores or reads a server.
 * Which decision it is comes from `computeCostliestDecision` (modules/review/costliestDecision.ts), the same selection the Play vs Fritz result card
 * uses, computed once by the review hook; this module only adds the played and better actions and the board to it.
 *
 * DEFINITION. The cost of a decision is `evaluation.loss.expectedPointDifferential` of the review engine: the expected point
 * difference the review's best move would have kept compared with the move played, as estimated by the review's own node-budget search,
 * rounded to whole points (loss = best minus played, so positive means the played move was worse). The costliest move of a game is the player's decision with the largest cost among the decisions the review
 * could really score (forced moves, forced draws and passes, heuristic estimates and unavailable decisions are never candidates). Ties break on the raw (unrounded) loss, then the lower move number. A cost
 * under COSTLIEST_MOVE_MIN_POINTS (the floor that Play vs Fritz already uses) is not named, so a game with no meaningful mistake shows nothing.
 * (A played move equal to the best move has a loss of 0 and so can never reach the floor.)
 *
 * HIDDEN INFORMATION. The card adds no analysis of its own. The evaluations it reads were produced by the review, which runs after the game is over
 * on snapshots of what each side could see at the time; this card only reads them and never feeds anything back to a live game or to the bot.
 */
export const COSTLIEST_MOVE_MIN_POINTS = COSTLIEST_DECISION_MIN_POINTS;

export type CostliestMoveModel = {
  moveNumber: number;
  handNumber: number;
  /** 1-based among the player's own logged actions in the hand (draws and passes included, the opponent's moves not), as the reviewer counts it. */
  moveInHand: number;
  /** Whole points, never below COSTLIEST_MOVE_MIN_POINTS. */
  costPoints: number;
  played: ReviewAction;
  better: ReviewAction;
  /** The board before the move was made. */
  board: AnalyzedMove['boardRenderState'];
};

export function buildCostliestMoveModel(
  analysis: GameAnalysis,
  found: CostliestDecision | null,
  input: {
    evaluationsByDecisionId: ReadonlyMap<string, ReviewEvaluationV1>;
    decisionIdByMoveNumber: ReadonlyMap<number, string>;
  },
): CostliestMoveModel | null {
  if (!found) return null;
  const decisionId = input.decisionIdByMoveNumber.get(found.moveNumber);
  const evaluation = decisionId === undefined ? undefined : input.evaluationsByDecisionId.get(decisionId);
  const move = analysis.analyzedMoves.find((candidate) => candidate.moveNumber === found.moveNumber);
  if (!evaluation || !move) return null;
  return {
    moveNumber: found.moveNumber,
    handNumber: found.handNumber,
    moveInHand: found.moveInHand,
    costPoints: found.points,
    played: evaluation.played.action,
    better: evaluation.best.action,
    board: move.boardRenderState,
  };
}

/** A move in words: "5-6 on the left end", "draw from the boneyard", "pass". */
export function costliestMoveActionText(action: ReviewAction): string {
  if (action.kind === 'draw') return 'draw from the boneyard';
  if (action.kind === 'pass') return 'pass';
  return `${action.tile.low}-${action.tile.high}, ${action.position === 'left' || action.position === 'right' ? `${action.position} end` : 'a branch'}`;
}
