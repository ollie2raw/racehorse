import { Board } from '../components/Board';
import type { usePostGamePivotalReview } from '../modules/review/usePostGamePivotalReview';
import { buildCostliestMoveModel, costliestMoveActionText, type CostliestMoveModel } from './costliestMove';
import './costliestMoveCard.css';

export const COSTLIEST_MOVE_CAVEAT = 'An estimate from the game review, judged from what you could see at the time.';

/** The card itself, from a finished model. Pure presentation. */
export function CostliestMoveCard({ model }: { model: CostliestMoveModel }) {
  'use no memo';
  return (
    <section className="cm-card" aria-label="Your costliest move">
      <h3 className="cm-card__title">Your costliest move: hand {model.handNumber}, move {model.moveInHand}</h3>
      <div className="cm-card__board" aria-hidden="true">
        <Board board={model.board ?? null} legalMoves={[]} selectedTile={null} onPositionClick={() => {}} staticView staticFitMainline tileSize={22} />
      </div>
      <div className="cm-card__row">
        <span className="cm-card__label">You played</span>
        <span>{costliestMoveActionText(model.played)}</span>
      </div>
      <div className="cm-card__row">
        <span className="cm-card__label">A better move</span>
        <span className="cm-card__better">{costliestMoveActionText(model.better)}</span>
      </div>
      <div className="cm-card__row">
        <span className="cm-card__label">It cost</span>
        <span className="cm-card__cost">About {model.costPoints} {model.costPoints === 1 ? 'point' : 'points'}</span>
      </div>
      <p className="cm-card__note">{COSTLIEST_MOVE_CAVEAT}</p>
    </section>
  );
}

export type CostliestMoveSlotProps = {
  review: Pick<ReturnType<typeof usePostGamePivotalReview>, 'postGameAnalysis' | 'costliestDecision' | 'reviewWorkerBatch' | 'decisionIdByMoveNumber'>;
};

/** Lazy entry. The caller shows it only for a fully resolved review; it shows nothing when there is nothing true to say. */
export default function CostliestMoveSlot({ review }: CostliestMoveSlotProps) {
  'use no memo';
  const analysis = review.postGameAnalysis;
  const model = analysis
    ? buildCostliestMoveModel(analysis, review.costliestDecision, { evaluationsByDecisionId: review.reviewWorkerBatch.resultsByDecisionId, decisionIdByMoveNumber: review.decisionIdByMoveNumber })
    : null;
  return model ? <CostliestMoveCard model={model} /> : null;
}
