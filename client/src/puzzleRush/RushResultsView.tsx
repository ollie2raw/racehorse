import { getLocalDateKey } from '../dailyPuzzle/date';
import { track } from '../lib/analytics';
import { useCallback, useMemo } from 'react';
import { Button } from '../components/primitives';
import { AnimatedScore } from '../components/AnimatedScore';
import type { PuzzleRushCompleteResponse, PuzzleRushStage, RushPuzzleResult } from './types';
import { stageProgress } from './rushScoring';
import { shareButtonLabel, useShareFeedback } from '../lib/shareOrCopy';
import { useSharePreview } from '../lib/useSharePreview';
import { isSharePreviewEnabled } from '../config/sharePreview';
import { buildRushShareText } from './rushShareCard';

/**
 * End-of-run results.
 *
 * The headline is always the **server's** replayed total. The client's running
 * tally was an estimate (it never had `bestPossibleScore` to divide by), so a
 * difference is expected to be small and ordinary — but when the two disagree
 * the UI shows both and says which is real rather than silently swapping the
 * number the player watched all run.
 */
export function RushResultsView({
  completion,
  completeError,
  clientTally,
  results,
  stages,
  reportFailures,
  retrying = false,
  completeDefinitive = false,
  retriesExhausted = false,
  onRetryComplete,
  onPlayAgain,
  onBack,
}: {
  completion: PuzzleRushCompleteResponse | null;
  completeError: string | null;
  clientTally: number;
  results: RushPuzzleResult[];
  stages: PuzzleRushStage[];
  reportFailures: number;
  /** A retry of the completion request is in flight. */
  retrying?: boolean;
  /** Re-send a failed /complete; the finished run is still held locally. */
  onRetryComplete?: () => void;
  /** The server rejected the completion for good (400/404/409): resending cannot help. */
  completeDefinitive?: boolean;
  /** The automatic retries are spent; manual retry stays available. */
  retriesExhausted?: boolean;
  onPlayAgain: () => void;
  /** Back to the Rush hub, which re-reads personal best / streak. */
  onBack: () => void;
}) {
  const serverScore = completion?.run.totalScore ?? completion?.authoritativeScore ?? null;
  // Only the server can count solves: a solve is now a share of the puzzle's
  // best_possible_score, and the client is deliberately never told that number.
  // With no completion there is nothing honest to show, so show nothing — the
  // client's own per-puzzle `solved` flag is the old "scored anything" rule and
  // would read high exactly when the real figure is missing.
  const solved = completion?.run.puzzlesSolved ?? null;
  const totalPuzzles = stages.reduce((sum, stage) => sum + Math.max(0, stage.toOrdinal - stage.fromOrdinal + 1), 0);
  const invalidated = Boolean(completion?.invalidated) || completion?.run.status === 'invalidated';
  // The in-run number is a raw board score and the server's is a points total,
  // so they are not the same measure and normally differ — that is not worth
  // alarming about. Only a client that claimed *more* than the server verified
  // is notable.
  // The run is finished but the server has not confirmed or rejected it. Starting
  // another run now would make /start replay this same open run, which is likely
  // to be graded run_duration_exceeded, so Play again waits for a definite outcome.
  const savePending = Boolean(completeError) && !completeDefinitive && !completion;
  const overclaimed = serverScore !== null && clientTally > serverScore;
  const completedOrdinals = results.map((result) => result.ordinal);

  // Deepest stage the run actually reached, read off the stage list rather
  // than the last result's own key — a stage counts as reached once any of
  // its ordinals is behind you.
  const deepestStage =
    [...stages].reverse().find((stage) => stageProgress(stage, completedOrdinals).done > 0) ?? null;
  const secondsBanked = results.reduce((sum, result) => sum + (result.bonusSeconds || 0), 0);

  const stageRows = useMemo(
    () =>
      stages.map((stage) => ({
        stage,
        ...stageProgress(stage, completedOrdinals),
      })),
    // completedOrdinals is rebuilt each render from `results`; key off that.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stages, results],
  );

  // A run the server rejected, or never scored, has no score worth sharing.
  const shareable = serverScore !== null && !invalidated && !completeError;
  const shareText = useMemo(
    () =>
      shareable
        ? buildRushShareText({ solved: solved ?? 0, runDate: completion?.run.runDate })
        : '',
    [shareable, solved, completion],
  );

  const { status: shareStatus, share: shareResult } = useShareFeedback();
  const { request: requestShare, element: sharePreview } = useSharePreview({ enabled: isSharePreviewEnabled(), share: shareResult });
  const handleShare = useCallback(() => {
    if (!shareText) return;
    track('share_initiated', { mode: 'puzzle_rush' });
    requestShare({ title: 'Puzzle Rush', text: shareText });
  }, [shareText, requestShare]);

  return (
    <div className="pr-results" data-ui="rush-results">
      {sharePreview}
      <header className="pr-results__head">
        <div className="pr-results__head-copy">
          <span className="pr-results__eyebrow">
            {completion ? 'Run complete' : 'Run finished, not saved'}
          </span>
          <div className="pr-results__score" data-ui="rush-final-score">
            {serverScore == null ? (
              <span className="pr-results__score-value">—</span>
            ) : (
              <AnimatedScore value={serverScore} from={0} className="pr-results__score-value" />
            )}
            <span className="pr-results__score-suffix">PTS</span>
          </div>
          <span className="pr-results__solved">
            {solved === null
              ? 'Solves unavailable'
              : totalPuzzles > 0
                ? `${solved} of ${totalPuzzles} puzzles solved`
                : `${solved} puzzle${solved === 1 ? '' : 's'} solved`}
          </span>
        </div>
        {shareable ? (
          <button
            type="button"
            className="pr-results__share"
            onClick={handleShare}
            data-ui="rush-share"
          >
            {shareButtonLabel(shareStatus, 'Share result')}
          </button>
        ) : null}
      </header>

      {/* Three facts the run earned, all derived from what the client already
          holds — no invented stats. */}
      <dl className="pr-results__tiles">
        <div className="pr-results__tile">
          <dd className="pr-results__tile-value">{solved ?? '—'}</dd>
          <dt className="pr-results__tile-key">Solved</dt>
        </div>
        <div className="pr-results__tile">
          <dd className="pr-results__tile-value">{deepestStage?.label ?? '—'}</dd>
          <dt className="pr-results__tile-key">Furthest stage</dt>
        </div>
        <div className="pr-results__tile">
          <dd className="pr-results__tile-value">
            {secondsBanked > 0 ? `+${secondsBanked}s` : '—'}
          </dd>
          <dt className="pr-results__tile-key">Time banked</dt>
        </div>
      </dl>

      {completeError && (
        <div className="pr-results__error" role="alert" data-ui="rush-complete-error">
          {completeDefinitive ? (
            <p>The server rejected this run, so it can&apos;t be saved and won&apos;t count. {completeError}</p>
          ) : (
            <>
              <p>
                {retrying
                  ? 'Saving your run…'
                  : `${completeError} Your run isn't saved yet. It only counts if it reaches the server soon enough, so try again now. If too much time passes, it may not count.`}
              </p>
              {retriesExhausted && !retrying ? (
                <p data-ui="rush-complete-exhausted">
                  Still not saved. The longer this takes, the less likely the run is to count. Try again as soon as you are back online.
                </p>
              ) : null}
              {onRetryComplete ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={onRetryComplete}
                  disabled={retrying}
                  aria-busy={retrying}
                  data-ui="rush-complete-retry"
                >
                  {retrying ? 'Saving…' : 'Try saving again'}
                </Button>
              ) : null}
              <p data-ui="rush-complete-leave-hint">If you leave, Puzzle Rush will try again from the hub, but a run that takes too long to save may not count.</p>
            </>
          )}
        </div>
      )}

      {invalidated && (
        <p className="pr-results__flag" role="alert" data-ui="rush-invalidated">
          {(completion?.invalidatedReason ?? completion?.run.invalidatedReason) === 'run_duration_exceeded'
            ? "This run took too long to reach the server, so it doesn't count."
            : "This run couldn't be verified, so it doesn't count."}
          {completion?.run.isOfficial === true &&
          completion.run.runDate === getLocalDateKey()
            ? " Your next run today is practice and won't appear on Today's leaderboard."
            : null}
        </p>
      )}

      {overclaimed && !completeError && (
        <p className="pr-results__mismatch" data-ui="rush-score-mismatch">
          Final score is <strong>{serverScore}</strong>, verified on the server. Your
          screen showed <strong>{clientTally}</strong>. The in-run number is the raw
          board score; points are only computed server-side.
        </p>
      )}

      {reportFailures > 0 && (
        <p className="pr-results__note" data-ui="rush-report-failures">
          {reportFailures} puzzle{reportFailures === 1 ? '' : 's'} could not be sent during the
          run and may not be counted above.
        </p>
      )}

      <div className="pr-results__stages-col">
        <div className="pr-results__section-label">Stages</div>
        <ul className="pr-results__stages">
          {stageRows.map(({ stage, done, total }) => {
            const pct = total === 0 ? 0 : Math.round((done / total) * 100);
            return (
              <li key={stage.key} className="pr-results__stage-row" data-stage={stage.key}>
                <div className="pr-results__stage-top">
                  <span className="pr-results__stage-label">{stage.label}</span>
                  <span className="pr-results__stage-count">
                    {done}
                    <span className="pr-results__stage-total">/{total}</span>
                  </span>
                </div>
                {/* Same weighted-fill language as the in-run HUD meter, so the
                    summary reads as the run you just watched. */}
                <div className="pr-results__stage-meter" role="presentation">
                  <span className="pr-results__stage-fill" style={{ width: `${pct}%` }} />
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {savePending ? (
        <p className="pr-results__note" data-ui="rush-play-again-hint">
          Play again is available once this run is saved.
        </p>
      ) : null}

      <footer className="pr-results__actions">
        {/* Two ways out, not three. "Home" duplicated "Back to hub" — the hub
            it lands on carries its own "Back to home" — so the run-complete
            screen offers the two moves that belong to a finished run. */}
        <Button
          variant="tier-standard"
          size="lg"
          onClick={onPlayAgain}
          disabled={savePending}
          data-ui="rush-play-again"
        >
          Play again
        </Button>
        <Button variant="outline" size="lg" onClick={onBack}>
          Back to hub
        </Button>
      </footer>
    </div>
  );
}

export default RushResultsView;
