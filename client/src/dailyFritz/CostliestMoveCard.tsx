import { useMemo } from 'react';
import type { ReviewEvaluationV1 } from '@racehorse/game-core/review';
import { Board } from '../components/Board';
import { DominoTile } from '../components/DominoTile';
import type { GameAnalysis } from '../analyzer/moveAnalyzer';
import type { MoveEntry } from '../game/moveLogger';
import { buildCostliestMoveModel, costliestMoveActionText, type CostliestMoveModel } from './costliestMove';
import './costliestMoveCard.css';

/** "Your costliest move: hand 2, move 5". Words only; no number here beyond what the review computed. */
export function costliestMoveHeading(model: Pick<CostliestMoveModel, 'handNumber' | 'moveInHand'>): string {
  return `Your costliest move: hand ${model.handNumber}, move ${model.moveInHand}`;
}

export function costliestMoveCostText(points: number): string {
  return `About ${points} ${points === 1 ? 'point' : 'points'}`;
}

export const COSTLIEST_MOVE_CAVEAT = 'An estimate from the game review, judged from what you could see at the time. Review Game steps through it.';

function ActionRow({ label, action, tone }: { label: string; action: CostliestMoveModel['played']; tone: 'played' | 'better' }) {
  return (
    <div className={`cm-card__row cm-card__row--${tone}`}>
      <span className="cm-card__label">{label}</span>
      <span className="cm-card__action">
        {action.kind === 'play' ? <DominoTile tile={action.tile} size={26} disabled /> : null}
        <span>{costliestMoveActionText(action)}</span>
      </span>
    </div>
  );
}

/** The card itself, from a finished model. Pure presentation. */
export function CostliestMoveCard({ model }: { model: CostliestMoveModel }) {
  return (
    <section className="cm-card" aria-label="Your costliest move">
      <h3 className="cm-card__title">{costliestMoveHeading(model)}</h3>
      <div className="cm-card__board" aria-hidden="true">
        <Board board={model.board ?? null} legalMoves={[]} selectedTile={null} onPositionClick={() => {}} staticView staticFitMainline tileSize={22} />
      </div>
      <ActionRow label="You played" action={model.played} tone="played" />
      <ActionRow label="A better move" action={model.better} tone="better" />
      <div className="cm-card__row">
        <span className="cm-card__label">It cost</span>
        <span className="cm-card__cost">{costliestMoveCostText(model.costPoints)}</span>
      </div>
      <p className="cm-card__note">{COSTLIEST_MOVE_CAVEAT}</p>
    </section>
  );
}

export type CostliestMoveSlotProps = {
  analysis: GameAnalysis;
  moveLog: MoveEntry[];
  evaluationsByDecisionId: ReadonlyMap<string, ReviewEvaluationV1>;
  decisionIdByMoveNumber: ReadonlyMap<number, string>;
  winningScore?: number;
};

/** Lazy entry: derives the card from the finished review and shows nothing when there is nothing true to say. */
export default function CostliestMoveSlot({ analysis, moveLog, evaluationsByDecisionId, decisionIdByMoveNumber, winningScore }: CostliestMoveSlotProps) {
  const model = useMemo(
    () => buildCostliestMoveModel(analysis, moveLog, { evaluationsByDecisionId, decisionIdByMoveNumber, winningScore }),
    [analysis, moveLog, evaluationsByDecisionId, decisionIdByMoveNumber, winningScore],
  );
  return model ? <CostliestMoveCard model={model} /> : null;
}
