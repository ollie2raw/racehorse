import { useDialogFocus } from '../hooks/useDialogFocus';
import { useSharePreview } from '../lib/useSharePreview';
import { getDailyFritzShareCardVariant } from '../config/dailyFritzShareCard';
import { buildShareText } from './shareCard';
import { AnimatedScore } from '../components/AnimatedScore';
import { buildDossierGameRows } from './dossierGameRows';
import type { DailyFritzSetOverlayViewModel } from './setOverlayViewModel';
import './dailyFritzModalDossier.css';

export type DailyFritzFinalResultOverlayProps = {
  overlay: DailyFritzSetOverlayViewModel;
  shareDone: boolean;
  /** The copy was refused or unavailable; say so instead of staying silent. */
  shareFailed?: boolean;
  /** The native share sheet completed (nothing was copied): label says Shared, not Copied. */
  shareShared?: boolean;
  /** Receives the exact payload the player previewed; a parent shares THAT text (single source), falling back to its own only when called without one. */
  onShare: (payload?: { text: string }) => void;
};

/**
 * End-of-set result, as a dossier on the run.
 *
 * The header stamps which run this is and whether it was verified, because an
 * unranked finish has to say so plainly rather than quietly showing a blank
 * rank. Everything below is the same card whatever the outcome: three game
 * rows, four stats, then the ways out.
 */
export function DailyFritzFinalResultOverlay({
  overlay,
  shareDone,
  shareFailed = false,
  shareShared = false,
  onShare,
}: DailyFritzFinalResultOverlayProps) {
  const dialogRef = useDialogFocus();
  // With the spoiler-free card flag on, Share first shows the exact text (the same buildShareText call the parent shares). Flag off: unchanged.
  const { request, element: sharePreview } = useSharePreview({ enabled: getDailyFritzShareCardVariant() !== null, share: onShare });
  const rows = buildDossierGameRows(overlay.games);
  const ranked = overlay.ranked !== false;
  const marginTone = overlay.marginTone === 'win' ? 'is-win' : overlay.marginTone === 'loss' ? 'is-loss' : '';
  const shareButton = (
    <button type="button" className={`dfd__btn${overlay.savePrompt ? '' : ' dfd__btn--primary'}`} onClick={() => request({ text: buildShareText(overlay) })}>
      {shareShared ? 'Shared' : shareDone ? 'Copied' : shareFailed ? 'Couldn’t copy' : 'Share Result'}
    </button>
  );

  return (
    <div ref={dialogRef} className="game-over-overlay df-result-overlay" role="dialog" aria-modal="true" aria-label="Daily Fritz result">
      {sharePreview}
      <div
        className={`dfd${ranked ? '' : ' dfd--unranked'}`}
        onClick={(event) => event.stopPropagation()}
      >
        <div className="dfd__body">
          <header>
            <span className="dfd__eyebrow">Set result</span>
            <h2 className="dfd__headline" tabIndex={-1} autoFocus>
              {overlay.headline}
            </h2>
            <p className="dfd__sub">{overlay.subheadline}</p>
          </header>

          <div className="dfd__games" aria-label="Games in this set">
            {rows.map((row) => (
              <div
                key={row.gameNumber}
                className={`dfd__game${row.played ? '' : ' dfd__game--empty'}`}
              >
                <span className="dfd__game-no">G{row.gameNumber}</span>
                <span
                  className={`dfd__track${row.played ? ` dfd__track--${row.tone}` : ''}`}
                />
                {row.played && row.tone === 'skunk' ? (
                  <span className="dfd__game-tag">Skunk</span>
                ) : null}
                <span className={`dfd__game-score dfd__game-score--${row.played ? row.tone : 'empty'}`}>
                  {row.played ? row.score : 'not played'}
                </span>
              </div>
            ))}
          </div>

          <dl className="dfd__stats">
            <div className="dfd__stat">
              <dt>Rank today</dt>
              <dd className={ranked ? 'is-accent' : ''}>{overlay.rankShort ?? overlay.rankValue ?? '—'}</dd>
            </div>
            <div className="dfd__stat">
              <dt>Point margin</dt>
              <dd className={marginTone}>{overlay.marginValue || '—'}</dd>
            </div>
            <div className="dfd__stat">
              <dt>Rating</dt>
              <dd>
                {ranked && overlay.shareRating ? (
                  <AnimatedScore value={overlay.shareRating} from={0} />
                ) : (
                  '—'
                )}
              </dd>
            </div>
            <div className="dfd__stat">
              <dt>Fritz streak</dt>
              <dd>
                {overlay.shareStreak ? <AnimatedScore value={overlay.shareStreak} from={0} /> : '—'}
                {overlay.streakHeld ? <span className="dfd__held">held</span> : null}
              </dd>
            </div>
          </dl>

          {overlay.note ? <p className="dfd__note">{overlay.note}</p> : null}

          {overlay.errorMessage ? (
            <p className="dfd__note" role="alert">
              {overlay.errorMessage}
            </p>
          ) : null}

          {overlay.practiceHint ? <p className="dfd__note">{overlay.practiceHint}</p> : null}

          {overlay.savePrompt ? <p className="dfd__note">{overlay.savePrompt.text}</p> : null}

          <div className="dfd__actions">
            {overlay.savePrompt ? (
              <button type="button" className="dfd__btn dfd__btn--primary" onClick={overlay.savePrompt.onAction}>
                {overlay.savePrompt.actionLabel}
              </button>
            ) : null}
            {/*
              Share and Review share one row when there is a review action, so the card is no taller than before: it is clipped
              (not scrolled) in native landscape, where an extra full-width row would push the bottom actions out of view.
            */}
            {overlay.reviewPrompt ? (
              <div className="dfd__row">
                {shareButton}
                <button type="button" className="dfd__btn" onClick={overlay.reviewPrompt.onAction}>
                  {overlay.reviewPrompt.actionLabel}
                </button>
              </div>
            ) : (
              shareButton
            )}
            <div className="dfd__row">
              <button
                type="button"
                className="dfd__btn"
                onClick={overlay.onPrimary}
                disabled={overlay.primaryDisabled}
              >
                {overlay.primaryLabel}
              </button>
              {overlay.secondaryLabel ? (
                <button type="button" className="dfd__btn" onClick={overlay.onSecondary}>
                  {overlay.secondaryLabel}
                </button>
              ) : null}
              {/*
                The completed-set card routes "Return Home" through tertiaryLabel
                rather than secondaryLabel, and no path sets both — so this shares
                the two-column row with the primary action rather than adding a
                third column.
              */}
              {overlay.tertiaryLabel ? (
                <button type="button" className="dfd__btn" onClick={overlay.onTertiary}>
                  {overlay.tertiaryLabel}
                </button>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
