import './flyingTilePace.css';
import { flyTileCssMs } from '../../../modules/bot-turn/botTurnGuards.ts';
import { Suspense, type CSSProperties } from 'react';

const GameReviewer = retryableLazy(() => (REVIEW_CODE_BUILT ? import('../../../analyzer/GameReviewer.tsx') : notBuilt('analyzer/GameReviewer.tsx')));
import LeaveGameModal from '../../../components/LeaveGameModal.tsx';
import { GameOverlayPortal } from '../../../components/GameOverlayPortal.tsx';
import { botLeaveCopy, deriveBotLeaveKind } from '../../botLeaveCopy';
import type { InGameOverlayViewModel } from '../../view-model/botMatchViewModelTypes.ts';
import { retryableLazy } from '../../../routes/retryableLazy';
import { REVIEW_CODE_BUILT, notBuilt } from '../../../config/buildSurface';

type BotMatchInGameOverlaysProps = InGameOverlayViewModel;

export function BotMatchInGameOverlays({
  flyingTiles,
  isLessonLayoutMode,
  showFullCoachTip,
  showPlayerCoaching,
  lessonCoachVm,
  lessonCoachContent,
  setShowFullCoachTip,
  analyzerOpen,
  closeAnalyzer,
  currentAnalysis,
  reviewWorkerBatch,
  decisionIdByMoveNumber,
  coachingFactsStore,
  snapshotsByDecisionId,
  enablePositionalExplanations,
  reviewerScopeHandNumber,
  reviewerInitialMoveIndex,
  opponentLabel,
  showDebug,
  botHand,
  openEnds,
  lastBotChoice,
  showLeaveConfirm,
  setShowLeaveConfirm,
  isJourneyTrial,
  isStandaloneFritzMatch,
  isDailyFritzMode,
  isGuidedMode,
  isGuidedV2Mode,
  isAuthoringMode,
  isAuthoringV2Mode,
  matchGameOver,
  navigation,
  abandonStandaloneFritzMatch,
}: BotMatchInGameOverlaysProps) {
  const { exitJourneyTrial, exitMatch, onProfileRefresh } = navigation;
  return (
    <>
      {flyingTiles.length > 0 && (
        <GameOverlayPortal>
          {flyingTiles.map((ft) => (
            <div
              key={ft.id}
              className="flying-tile-overlay"
              data-fly-ms={ft.ms}
              style={{
                '--fly-from-x': `${ft.x}px`,
                '--fly-from-y': `${ft.y}px`,
                '--fly-to-x': `${ft.toX}px`,
                '--fly-to-y': `${ft.toY}px`,
                ...(ft.ms ? { '--fly-ms': `${flyTileCssMs(ft.ms)}ms` } : null),
              } as CSSProperties}
            />
          ))}
        </GameOverlayPortal>
      )}

      {isLessonLayoutMode && showFullCoachTip && showPlayerCoaching && !lessonCoachVm?.isOffAuthoredLine ? (
        <GameOverlayPortal>
          <div
            className="learn-guided-coach-modal"
            role="dialog"
            aria-modal="true"
            aria-label="Full coach tip"
            onClick={() => setShowFullCoachTip(false)}
          >
            <div className="learn-guided-coach-modal__card" onClick={(event) => event.stopPropagation()}>
              <div className="learn-guided-coach-modal__header">
                <p className="learn-guided-coach-modal__eyebrow">Fritz Coach</p>
                <button
                  type="button"
                  className="learn-guided-coach-modal__close"
                  onClick={() => setShowFullCoachTip(false)}
                >
                  Close
                </button>
              </div>
              <h2 className="learn-guided-coach-modal__title">{lessonCoachContent.title}</h2>
              <div className="learn-guided-coach-modal__body">
                {lessonCoachContent.bodyParagraphs.map((paragraph, index) => (
                  <p
                    key={`modal-${index}-${paragraph.slice(0, 24)}`}
                    className="learn-guided-coach-modal__paragraph"
                  >
                    {paragraph}
                  </p>
                ))}
              </div>
            </div>
          </div>
        </GameOverlayPortal>
      ) : null}

      {analyzerOpen ? (
        <Suspense fallback={null}>
          <GameReviewer
            open={analyzerOpen}
            onClose={closeAnalyzer}
            analysis={currentAnalysis}
            reviewWorkerBatch={reviewWorkerBatch}
            decisionIdByMoveNumber={decisionIdByMoveNumber}
            coachingFactsStore={coachingFactsStore}
            snapshotsByDecisionId={snapshotsByDecisionId}
            enablePositionalExplanations={enablePositionalExplanations}
            scopeHandNumber={reviewerScopeHandNumber}
            initialMoveIndex={reviewerInitialMoveIndex}
            title="Game Review"
            opponentLabel={opponentLabel}
          />
        </Suspense>
      ) : null}

      {showDebug && (
        <aside className="bot-debug-panel">
          <div>
            <strong>{opponentLabel} hand:</strong> {botHand}
          </div>
          <div>
            <strong>Open ends:</strong> {openEnds.join(', ') || '(none)'}
          </div>
          {lastBotChoice && (
            <div>
              <strong>Last bot eval:</strong> {`score=${lastBotChoice.score.toFixed(2)} `}
              {`immediate=${lastBotChoice.breakdown.immediate} `}
              {`mobility=${lastBotChoice.breakdown.mobility} `}
              {`denial=${lastBotChoice.breakdown.denial.toFixed(1)} `}
              {`risk=${lastBotChoice.breakdown.replyRisk}`}
            </div>
          )}
        </aside>
      )}

      {showLeaveConfirm && (
        <LeaveGameModal
          copy={botLeaveCopy(
            deriveBotLeaveKind({ isJourneyTrial, isDailyFritzMode, isGuidedMode, isGuidedV2Mode, isAuthoringMode, isAuthoringV2Mode, isStandaloneFritzMatch }),
          )}
          onCancel={() => setShowLeaveConfirm(false)}
          onLeave={() => {
            if (isJourneyTrial) {
              setShowLeaveConfirm(false);
              exitJourneyTrial(false);
              return;
            }
            if (isStandaloneFritzMatch && !matchGameOver) {
              void abandonStandaloneFritzMatch()
                .catch((err) => {
                  console.warn('[Fritz Pending] abandon failed', err);
                })
                .finally(() => {
                  void Promise.resolve(onProfileRefresh?.()).catch(() => {});
                  exitMatch();
                });
            } else {
              exitMatch();
            }
          }}
        />
      )}
    </>
  );
}