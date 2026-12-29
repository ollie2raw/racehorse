import type { ReactNode } from 'react';
import { useDialogFocus } from '../hooks/useDialogFocus';
import { GameOverlayPortal } from '../components/GameOverlayPortal';
import { ResultRating, ResultScore } from '../components/ResultScore';
import { SeriesStrip } from '../components/SeriesStrip';
import { summariseSeries, type SeriesTally } from '../match/seriesTally';
import type { PostGameReviewView } from './postGameReviewView';
import '../styles/dossierRecord.css';
import './playVsFritzResult.css';

export type PlayVsFritzResultOverlayProps = {
  won: boolean;
  opponentLabel: string;
  youScore: number;
  botScore: number;
  /** A confirmed rating change, when there is one. Nothing is shown for a pending or missing update. */
  ratingSlot?: ReactNode;
  /** The same confirmed change as numbers, for the phone result's rating stat. */
  ratingChange?: { rating: number; delta: number };
  onRematch: () => void;
  onChangeSetup: () => void;
  onHome?: () => void;
  showHome?: boolean;
  /** When set, replaces default rematch/setup/home actions (e.g. Journey trial return). */
  customActions?: Array<{
    label: string;
    onClick: () => void;
    variant: 'primary' | 'secondary';
  }>;
  /** The review for this game; null when the game has none (Journey trial, ineligible). */
  review?: PostGameReviewView | null;
  onReviewGame?: () => void;
  onRetryReview?: () => void;
  /** Shown to a guest: this game is saved to the guest session, and an account keeps it. */
  savePrompt?: { text: string; actionLabel: string; onAction: () => void };
  /** The running record against this opponent across rematches; nothing is shown until a game has been played. */
  series?: SeriesTally;
  /** The player's first regular game vs Fritz: Rematch leads, the series sits under the header. Ignored with customActions. */
  firstResult?: boolean;
};

function ReviewPanel({ review, onRetryReview }: { review: PostGameReviewView; onRetryReview?: () => void }) {
  'use no memo'; // shown once, after the game: the compiler's cache code costs more to download than it saves
  const percent = review.progress && review.progress.total > 0
    ? Math.min(100, Math.round((review.progress.done / review.progress.total) * 100))
    : 0;

  return (
    <section className={`pvr-review pvr-review--${review.status}`} aria-label="Game review">
      <div className="pvr-review__head">
        <span className="pvr-review__label rh-result__wide">Game review</span>
        <span className="pvr-review__label rh-result__narrow">Your play</span>
        {review.status === 'ready' && review.accuracyText ? (
          <span className="pvr-review__result">
            {review.accuracyText}
            {review.gradeText && review.gradeText !== '—' ? <span className="pvr-review__grade">{review.gradeText}</span> : null}
          </span>
        ) : null}
      </div>
      <p className="pvr-review__status" role="status">{review.statusText}</p>
      {(review.status === 'running' || review.status === 'stalled') && review.progress ? (
        <div
          className="pvr-review__track"
          role="progressbar"
          aria-label="Analysis progress"
          aria-valuemin={0}
          aria-valuemax={review.progress.total}
          aria-valuenow={review.progress.done}
        >
          <span className="pvr-review__fill" style={{ width: `${percent}%` }} />
        </div>
      ) : null}
      {review.status === 'ready' && review.costliest ? (
        <div className="pvr-review__costliest">
          <p className="pvr-review__note">{review.costliest.label}</p>
          <button type="button" className="pvr-quiet" onClick={review.costliest.onOpen} aria-label="See it in the reviewer">See it</button>
        </div>
      ) : null}
      {review.note ? <p className="pvr-review__note" role="status">{review.note}</p> : null}
      {review.canRetry && onRetryReview ? (
        <button type="button" className="dfd__btn pvr-review__retry" onClick={onRetryReview} disabled={review.retrying}>
          {review.retryLabel}
        </button>
      ) : null}
    </section>
  );
}

export function PlayVsFritzResultOverlay({
  won,
  opponentLabel,
  youScore,
  botScore,
  ratingSlot,
  ratingChange,
  onRematch,
  onChangeSetup,
  onHome,
  showHome = false,
  customActions,
  review = null,
  onReviewGame,
  onRetryReview,
  savePrompt,
  series,
  firstResult = false,
}: PlayVsFritzResultOverlayProps) {
  'use no memo';
  const dialogRef = useDialogFocus();
  const first = firstResult && !customActions;
  const seriesStrip = series ? <SeriesStrip tally={series} opponentLabel={opponentLabel} /> : null;
  const hasSeriesStrip = Boolean(series && summariseSeries(series, opponentLabel));
  const reviewLeads = Boolean(review && onReviewGame) && !first;
  const reviewButton = review && onReviewGame ? (
    <button
      type="button"
      className={`dfd__btn pvr-action${reviewLeads ? ' dfd__btn--primary' : ''}`}
      onClick={onReviewGame}
      disabled={!review.canOpen}
    >
      Review game
    </button>
  ) : null;
  const rematchButton = (
    <button
      type="button"
      className={`dfd__btn pvr-action${reviewLeads ? '' : ' dfd__btn--primary'}`}
      onClick={onRematch}
    >
      Rematch
    </button>
  );

  return (
    <GameOverlayPortal>
      <div ref={dialogRef} className="game-over-overlay df-result-overlay rh-result rh-result--fritz" role="dialog" aria-modal="true" aria-label="Play vs Fritz result">
        <div className="dfd pvr-card" onClick={(event) => event.stopPropagation()}>
          <div className="dfd__body pvr-body">
            <header>
              <span className="dfd__eyebrow">{first ? `Your first game vs ${opponentLabel}` : 'Play vs Fritz'}</span>
              <h2 className="dfd__headline">{won ? 'Victory' : 'Defeat'}</h2>
              <p className="dfd__sub rh-result__wide">
                {won
                  ? `You beat ${opponentLabel}, ${youScore}–${botScore}.`
                  : `${opponentLabel} won, ${botScore}–${youScore}.`}
              </p>
              <p className="rh-result__sub rh-result__narrow">{won ? `You beat ${opponentLabel}` : `${opponentLabel} won`}</p>
              <ResultScore you={youScore} opponent={botScore} outcome={won ? 'win' : 'loss'} />
            </header>

            {first ? seriesStrip : null}
            {first && !hasSeriesStrip ? (
              <p className="dfd__note pvr-first-line">
                {won
                  ? 'Nice first win. Play again to see if you can repeat it.'
                  : 'That was a tough one to start with. Play again to level it.'}
              </p>
            ) : null}

            {review ? <ReviewPanel review={review} onRetryReview={onRetryReview} /> : null}

            {ratingSlot ? <div className="pvr-rating">{ratingSlot}</div> : null}
            {ratingChange ? <ResultRating {...ratingChange} /> : null}

            {savePrompt ? (
              <>
                <p className="dfd__note">{savePrompt.text}</p>
                <button type="button" className="dfd__link" onClick={savePrompt.onAction}>
                  {savePrompt.actionLabel} ↗
                </button>
              </>
            ) : null}

            {first ? null : seriesStrip}

            <div className="dfd__actions">
              {customActions ? (
                <>
                  {customActions
                    .filter((action) => action.variant === 'primary')
                    .map((action) => (
                      <button
                        key={action.label}
                        type="button"
                        className="dfd__btn dfd__btn--primary"
                        onClick={action.onClick}
                      >
                        {action.label}
                      </button>
                    ))}
                  <div className="dfd__row">
                    {customActions
                      .filter((action) => action.variant !== 'primary')
                      .map((action) => (
                        <button key={action.label} type="button" className="dfd__btn" onClick={action.onClick}>
                          {action.label}
                        </button>
                      ))}
                  </div>
                </>
              ) : (
                <>
                  {first ? rematchButton : reviewButton}
                  {first ? reviewButton : rematchButton}
                  <div className="pvr-quiet-row">
                    <button type="button" className="pvr-quiet" onClick={onChangeSetup}>
                      Change setup
                    </button>
                    {showHome && onHome ? (
                      <button type="button" className="pvr-quiet" onClick={onHome}>
                        Home
                      </button>
                    ) : null}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </GameOverlayPortal>
  );
}
