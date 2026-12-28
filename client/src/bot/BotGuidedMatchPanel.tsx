import React, { useState } from 'react';
import { AnimatedScore } from '../components';
import type { BotMatchState } from '../modules/match/runtime/botEngine.ts';

/**
 * F3/D-CQ-6 (CODE_QUALITY_PLAN.md §CQ9.2.F3): this used to share the name
 * `LessonCoachPanelContent` with the canonical, unrelated type in
 * `modules/guided/guidedCoachPresentationTypes.ts` — a structural-typing
 * trap, since the two shapes had already diverged (every field here is
 * optional; every field there is required) despite the identical field set.
 * Renamed to make the local, looser shape unambiguous. No other file
 * imports this type by name (confirmed), so this is a pure rename, not a
 * consolidation onto the canonical type — the shapes stay independent
 * because they're genuinely not the same contract.
 */
export interface BotGuidedCoachPanelContent {
  progressChipLabel?: string;
  title?: string;
  showMore?: boolean;
  previewText?: string;
  bodyParagraphs?: string[];
  showFooter?: boolean;
  contextChips?: string[];
}

export interface LessonCoachVm {
  canBestMove?: boolean;
}

export interface BotGuidedMatchPanelProps {
  showLeaveConfirm: boolean;
  setShowLeaveConfirm: (show: boolean) => void;
  showFritzCoachingPanel: boolean;
  lessonCoachPanelContent: BotGuidedCoachPanelContent | null;
  lessonCoachProgressLabel: string;
  lessonCoachProgressPct: number;
  showFullCoachTip: boolean;
  setShowFullCoachTip: (show: boolean) => void;
  showLessonCoachPanel: boolean;
  showRecommendation: boolean;
  setShowRecommendation: React.Dispatch<React.SetStateAction<boolean>>;
  canPlayCoachedMove: boolean;
  lessonCoachVm: LessonCoachVm | null;
  playLessonBestMove: () => void;
  guidedFritzAnchorRef: React.RefObject<HTMLButtonElement | null>;
  setScoreTrackOpen: (open: boolean) => void;
  opponentLabel: string;
  match: BotMatchState;
  fritzTileCount?: number | null;
  boneyardCount?: number | null;
  botTurn: boolean;
  turnLabel: string | null;
  openEndsSum: number;
  guidedBoneyardAnchorRef: React.RefObject<HTMLDivElement | null>;
  boardStage: React.ReactNode;
  handTray: React.ReactNode;
}

export const BotGuidedMatchPanel: React.FC<BotGuidedMatchPanelProps> = ({
  setShowLeaveConfirm,
  showFritzCoachingPanel,
  lessonCoachPanelContent,
  lessonCoachProgressLabel,
  lessonCoachProgressPct,
  showFullCoachTip,
  setShowFullCoachTip,
  showLessonCoachPanel,
  showRecommendation,
  setShowRecommendation,
  canPlayCoachedMove,
  lessonCoachVm,
  playLessonBestMove,
  guidedFritzAnchorRef,
  setScoreTrackOpen,
  opponentLabel,
  match,
  fritzTileCount = null,
  boneyardCount = null,
  botTurn,
  turnLabel,
  openEndsSum,
  guidedBoneyardAnchorRef,
  boardStage,
  handTray,
}) => {
  'use no memo'; // keeps the lazy match chunk small; every render here follows a change in match props anyway
  const playMoveDisabled = !canPlayCoachedMove || !lessonCoachVm?.canBestMove;
  // Phone landscape (the app) only; the toggle and the instruction line are hidden elsewhere.
  const [tipExpanded, setTipExpanded] = useState(false);
  const instruction = lessonCoachPanelContent?.contextChips?.find((chip) => chip.startsWith('Play '));
  // The collapsed tip is its first sentence, or whole words of it: never cut mid-word.
  const tip = lessonCoachPanelContent?.bodyParagraphs?.[0] ?? '';
  const sentence = /^.*?[.!?](?=\s|$)/.exec(tip)?.[0] ?? tip;
  const max = window.innerHeight > 400 ? 150 : 120;
  const shortTip = sentence.length > max ? `${sentence.slice(0, sentence.lastIndexOf(' ', max))}…` : sentence;
  // A disabled Play Move always says what happens next, so it never looks broken.
  const playMoveHint = !playMoveDisabled
    ? null
    : canPlayCoachedMove
      ? 'Pick a tile, then a spot'
      : botTurn
        ? `${opponentLabel} is moving`
        : 'Waiting for your turn';
  return (
    <div className="walnut-match-layout game-layout-layer">
      <div className="learn-guided-pvf" data-ui="guided-cockpit">
        <div className="pvf-layout learn-guided-pvf__layout">
          <aside className="pvf-left-col learn-guided-pvf__left">
            <button
              type="button"
              className="pvf-back-btn learn-guided-pvf__exit rh-back-button"
              onClick={() => setShowLeaveConfirm(true)}
            >
              <span aria-hidden="true">←</span> Exit game
            </button>

            <div className="pvf-header learn-guided-pvf__header">
              <div className="pvf-label">Learn Mode</div>
              <h1 className="pvf-title">Guided Match</h1>
              <p className="pvf-subtitle">Learn Racehorse by playing a real coached hand.</p>
            </div>

            <div className="learn-guided-hero-card">
              <div className="learn-guided-hero-card__content">
                <div className="learn-guided-hero-card__header">
                  <div className="learn-guided-hero-card__header-meta">
                    <p className="learn-guided-hero-card__eyebrow">Fritz Coach</p>
                    <div className="learn-guided-hero-card__progress-chip">
                      <span>{showFritzCoachingPanel ? 'Turn' : 'Move'}</span>
                      <strong>{lessonCoachPanelContent?.progressChipLabel ?? lessonCoachProgressLabel}</strong>
                    </div>
                  </div>
                  <h2 className="learn-guided-hero-card__title">
                    {lessonCoachPanelContent?.title ?? 'Hand Over'}
                  </h2>
                  <div className="learn-guided-hero-card__progress-rail" aria-hidden="true">
                    <div
                      className="learn-guided-hero-card__progress-fill"
                      style={{ width: `${lessonCoachProgressPct}%` }}
                    />
                  </div>
                </div>

                <div className="learn-guided-hero-card__divider" aria-hidden="true" />

                {instruction ? (
                  <p className="learn-guided-hero-card__instruction">{instruction}</p>
                ) : null}

                <p className="learn-guided-hero-card__short">{shortTip}</p>

                <div className="learn-guided-hero-card__body-wrap">
                  <div className="learn-guided-hero-card__body">
                    {lessonCoachPanelContent?.showMore && !tipExpanded ? (
                      <p className="learn-guided-hero-card__paragraph learn-guided-hero-card__paragraph--preview">
                        {lessonCoachPanelContent.previewText}
                      </p>
                    ) : (
                      (lessonCoachPanelContent?.bodyParagraphs ?? []).map((paragraph: string, index: number) => (
                        <p key={`${index}-${paragraph.slice(0, 24)}`} className="learn-guided-hero-card__paragraph">
                          {paragraph}
                        </p>
                      ))
                    )}
                  </div>
                  {lessonCoachPanelContent?.showMore ? (
                    <div className="learn-guided-hero-card__more-row">
                      <button
                        type="button"
                        className="learn-guided-hero-card__more-btn"
                        onClick={() => setShowFullCoachTip(true)}
                        aria-expanded={showFullCoachTip}
                        aria-haspopup="dialog"
                      >
                        More
                      </button>
                    </div>
                  ) : null}
                </div>
                <button
                  type="button"
                  className="learn-guided-hero-card__tip-toggle"
                  aria-expanded={tipExpanded}
                  onClick={() => setTipExpanded(!tipExpanded)}
                >
                  {tipExpanded ? 'Less' : 'Full tip'}
                </button>
                {lessonCoachPanelContent?.showFooter ? (
                  <div className="learn-guided-hero-card__footer learn-guided-hero-card__footer--actions-only" aria-label="Lesson utilities">
                    <div className="learn-guided-hero-card__action-row">
                      {showLessonCoachPanel ? (
                        <button
                          type="button"
                          className="learn-guided-hero-card__action-secondary"
                          onClick={() => setShowRecommendation((prev) => !prev)}
                        >
                          {showRecommendation ? 'Hide Preview' : 'Show Preview'}
                        </button>
                      ) : null}
                      <button
                        type="button"
                        className="learn-guided-hero-card__action-primary"
                        disabled={playMoveDisabled}
                        onClick={playLessonBestMove}
                      >
                        Play Move
                      </button>
                      {playMoveHint ? (
                        <p className="learn-guided-hero-card__action-hint" role="status">{playMoveHint}</p>
                      ) : null}
                    </div>
                  </div>
                ) : null}
              </div>
            </div>
          </aside>

          <section className="pvf-control-panel learn-guided-pvf__panel" data-ui="guided-stage">
            <div className="learn-guided-panel-section learn-guided-panel-section--state">
              <div className="fritz-summary-strip learn-guided-summary-strip" data-ui="guided-match-state">
                <button
                  type="button"
                  ref={guidedFritzAnchorRef}
                  className="fritz-summary-item learn-guided-summary-item learn-guided-summary-item--score"
                  onClick={() => setScoreTrackOpen(true)}
                  aria-label="Open score track"
                  data-ui="guided-fritz-draw-anchor"
                >
                  <div>
                    <div className="fritz-summary-key">{opponentLabel}</div>
                    <div className="fritz-summary-value">
                      <AnimatedScore value={match.players.bot.score} className="learn-guided-summary-score" />
                    </div>
                    <span className="learn-guided-summary-tiles" aria-label={`${opponentLabel} has ${fritzTileCount ?? match.players.bot.hand.length} tiles remaining`}>
                      {fritzTileCount ?? match.players.bot.hand.length} {(fritzTileCount ?? match.players.bot.hand.length) === 1 ? 'tile' : 'tiles'}
                    </span>
                  </div>
                </button>
                <div className="fritz-summary-divider" aria-hidden />
                <button
                  type="button"
                  className="fritz-summary-item learn-guided-summary-item learn-guided-summary-item--score"
                  onClick={() => setScoreTrackOpen(true)}
                  aria-label="Open score track"
                >
                  <div>
                    <div className="fritz-summary-key">You</div>
                    <div className="fritz-summary-value">
                      <AnimatedScore value={match.players.you.score} className="learn-guided-summary-score" />
                    </div>
                    <span className="learn-guided-summary-tiles learn-guided-summary-tiles--you" aria-label={`You have ${match.players.you.hand.length} tiles remaining`}>
                      {match.players.you.hand.length} {match.players.you.hand.length === 1 ? 'tile' : 'tiles'}
                    </span>
                  </div>
                </button>
                <div className="fritz-summary-divider learn-guided-summary-divider--turn" aria-hidden />
                <div className="fritz-summary-item learn-guided-summary-item learn-guided-summary-item--turn">
                  <span className={`learn-guided-summary-turn ${botTurn ? 'is-opponent' : 'is-you'}`}>
                    {turnLabel || (botTurn ? `${opponentLabel} thinking` : 'Your move')}
                  </span>
                </div>
                <div className="fritz-summary-divider learn-guided-summary-divider--turn" aria-hidden />
                <div className="fritz-summary-item learn-guided-summary-item learn-guided-summary-item--meta">
                  <div>
                    <div className="fritz-summary-value">{openEndsSum}</div>
                    <div className="fritz-summary-key">Open Count</div>
                  </div>
                </div>
                <div className="fritz-summary-divider" aria-hidden />
                <div
                  ref={guidedBoneyardAnchorRef}
                  className="fritz-summary-item learn-guided-summary-item learn-guided-summary-item--meta"
                  data-ui="guided-boneyard-draw-anchor"
                >
                  <div>
                    <div className="fritz-summary-value">{boneyardCount ?? match.boneyard.length}</div>
                    <div className="fritz-summary-key">Boneyard</div>
                  </div>
                </div>
              </div>
            </div>

            <div className="learn-guided-panel-section learn-guided-panel-section--game">
              <div className="learn-guided-game-stage">
                <div className="rh-live-board-zone learn-guided-live-board-zone" data-ui="live-board-zone">
                  {!match.board?.mainLine?.length ? (
                    <div className="learn-guided-board-card__hint" aria-hidden="true">
                      <span className="learn-guided-board-card__hint-kicker">Opening move</span>
                      <strong className="learn-guided-board-card__hint-title">The board is waiting for the first coached tile.</strong>
                    </div>
                  ) : null}
                  {boardStage}
                </div>
                <div className="learn-guided-game-stage__hand">
                  <div className="rh-live-hand-deck learn-guided-live-hand-deck" data-ui="live-hand-deck">
                    {handTray}
                  </div>
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
