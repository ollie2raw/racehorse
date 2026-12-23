import type { ReviewAction, ReviewEvaluationV1 } from '@racehorse/game-core/review';
import type { AnalyzedMove, GameAnalysis } from '../analyzer/moveAnalyzer';
import type { MoveEntry } from '../game/moveLogger';
import { computeCostliestDecision, COSTLIEST_DECISION_MIN_POINTS } from '../modules/review/costliestDecision';

/**
 * Daily Fritz "costliest move": derivation from review data that already exists. Nothing here searches, stores or reads a server.
 *
 * DEFINITION. The cost of a decision is `evaluation.loss.expectedPointDifferential` of the review engine: the expected point
 * difference the review's best move would have kept compared with the move played, as estimated by the review's own node-budget search,
 * rounded to whole points. The costliest move of a game is the player's decision with the largest cost among the decisions the review
 * could really score (forced moves, forced draws and passes, heuristic estimates and unavailable decisions are never candidates). Ties go to the earlier move. A cost
 * under COSTLIEST_MOVE_MIN_POINTS (the floor that Play vs Fritz already uses) is not named, and neither is a decision whose played and
 * better actions are the same, so a game with no meaningful mistake shows nothing.
 *
 * HIDDEN INFORMATION. The card adds no analysis of its own. The evaluations it reads were produced by the review, which runs after the game is over
 * on snapshots of what each side could see at the time; this card only reads them and never feeds anything back to a live game or to the bot.
 */
export const COSTLIEST_MOVE_MIN_POINTS = COSTLIEST_DECISION_MIN_POINTS;

export type CostliestMoveModel = {
  moveNumber: number;
  handNumber: number;
  /** 1-based, as the reviewer counts it. */
  moveInHand: number;
  /** Whole points, never below COSTLIEST_MOVE_MIN_POINTS. */
  costPoints: number;
  played: ReviewAction;
  better: ReviewAction;
  /** The board before the move was made. */
  board: AnalyzedMove['boardRenderState'];
};

function sameAction(a: ReviewAction, b: ReviewAction): boolean {
  if (a.kind !== b.kind) return false;
  if (a.kind !== 'play' || b.kind !== 'play') return true;
  const aTile = a.tile;
  const bTile = b.tile;
  return a.position === b.position
    && Math.min(aTile.low, aTile.high) === Math.min(bTile.low, bTile.high)
    && Math.max(aTile.low, aTile.high) === Math.max(bTile.low, bTile.high);
}

export function buildCostliestMoveModel(
  analysis: GameAnalysis,
  moveLog: MoveEntry[],
  input: {
    evaluationsByDecisionId: ReadonlyMap<string, ReviewEvaluationV1>;
    decisionIdByMoveNumber: ReadonlyMap<number, string>;
    winningScore?: number;
  },
): CostliestMoveModel | null {
  const found = computeCostliestDecision(analysis, moveLog, input);
  if (!found) return null;
  const decisionId = input.decisionIdByMoveNumber.get(found.moveNumber);
  const evaluation = decisionId === undefined ? undefined : input.evaluationsByDecisionId.get(decisionId);
  const move = analysis.analyzedMoves.find((candidate) => candidate.moveNumber === found.moveNumber);
  if (!evaluation || !move) return null;
  if (sameAction(evaluation.played.action, evaluation.best.action)) return null;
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
  const where = action.position === 'left' ? 'on the left end' : action.position === 'right' ? 'on the right end' : 'on a branch';
  return `${action.tile.low}-${action.tile.high} ${where}`;
}
