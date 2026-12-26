import { useCallback, useEffect, useState } from 'react';
import type { AppMode } from '../types';
import { AcademyVisuals } from './academy/AcademyVisuals';
import { LearnActionButton } from './academy/LearnActionButton';
import { LearnCoachPanel } from './academy/LearnCoachPanel';
import { LearnShell } from './academy/LearnShell';
import { HowToPlayArticle } from './howToPlay/HowToPlayArticle';
import { HOW_TO_PLAY_MODULES, HOW_TO_PLAY_MODULE_COUNT } from './howToPlay/howToPlayModules';
import { trackFunnel } from '../onboardingFunnel/trackFunnel';

export interface LearnHowToPlayRacehorseProps {
  onBack: () => void;
  onNavigate?: (mode: AppMode) => void;
  onStartGuidedMatch?: () => void;
}

export default function LearnHowToPlayRacehorse({
  onBack,
  onNavigate,
  onStartGuidedMatch,
}: LearnHowToPlayRacehorseProps) {
  const [page, setPage] = useState(0);
  const module = HOW_TO_PLAY_MODULES[page];
  const isFirst = page === 0;
  const isLast = page === HOW_TO_PLAY_MODULE_COUNT - 1;

  const goNext = useCallback(() => {
    setPage((p) => Math.min(p + 1, HOW_TO_PLAY_MODULE_COUNT - 1));
  }, []);

  const goPrev = useCallback(() => {
    setPage((p) => Math.max(p - 1, 0));
  }, []);

  const goTo = useCallback((index: number) => {
    setPage(Math.max(0, Math.min(index, HOW_TO_PLAY_MODULE_COUNT - 1)));
  }, []);

  // Funnel events are de-duplicated inside trackFunnel, so a StrictMode remount or a back-and-forth cannot resend them.
  useEffect(() => {
    trackFunnel('onb_how_to_play_started', { step_count: HOW_TO_PLAY_MODULE_COUNT });
  }, []);
  useEffect(() => {
    if (isLast) trackFunnel('onb_how_to_play_completed', { step_count: HOW_TO_PLAY_MODULE_COUNT });
  }, [isLast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight' && !isLast) goNext();
      if (e.key === 'ArrowLeft') {
        if (isFirst) onBack();
        else goPrev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [goNext, goPrev, isFirst, isLast, onBack]);

  const finalFooter = module.isFinal ? (
    <>
      <LearnActionButton
        label="Play Guided Match"
        variant="primary"
        disabled={!onStartGuidedMatch}
        onClick={() => {
          trackFunnel('onb_guided_match_tapped', {});
          onStartGuidedMatch?.();
        }}
      />
      <LearnActionButton label="Back to Learn" variant="secondary" onClick={onBack} />
    </>
  ) : undefined;

  return (
    // `.app` is `100dvh; overflow: hidden`, and the lesson shell is built to
    // fill it exactly. The article cannot be a bare sibling of that — it wins
    // the flex fight, crushes the shell to zero height and then gets clipped.
    // One scroll container instead: the lesson keeps a full viewport, the
    // article lives below it and is reached by scrolling.
    <main className="rh-htp-page">
      <div className="rh-htp-page__lesson">
        <LearnShell
          page={page}
          modules={HOW_TO_PLAY_MODULES}
          onGoTo={goTo}
          onBack={onBack}
          onPrev={goPrev}
          onNext={goNext}
          onNavigate={onNavigate}
          isFirst={isFirst}
          coach={
            <LearnCoachPanel
              stepLabel={module.stepLabel}
              title={module.title}
              lede={module.lede}
              beats={module.beats}
              momentumNote={module.runNote}
              takeaway={module.takeaway}
              footer={finalFooter}
              final={module.isFinal}
            />
          }
          stage={<AcademyVisuals visual={module.visual} />}
        />
        <a className="rh-htp-page__jump" href="#what-makes-it-different">
          Read the full written rules
        </a>
      </div>
      {/* The written rules sit below the interactive tutorial: the same words
          the prerendered page serves, so a reader and a crawler get one
          version rather than two. */}
      <HowToPlayArticle />
    </main>
  );
}
