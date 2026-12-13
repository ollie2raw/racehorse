import { useCallback, useEffect, useRef, useState } from 'react';
import { PuzzleRushPlayView } from './PuzzleRushPlayView';
import { RushResultsView } from './RushResultsView';
import { RushStageTransition } from './RushStageTransition';
import { estimateBonusSeconds } from './rushScoring';
import { useRushClock } from './useRushClock';
import { useRushRun } from './useRushRun';
import type { PuzzleRushStage, PuzzleRushStartResponse, RushPuzzleResult } from './types';
import './puzzleRush.css';

export function PuzzleRushActiveRun({
  start,
  userId,
  onBack,
  onPlayAgain,
}: {
  start: PuzzleRushStartResponse;
  userId?: string | null;
  /** Return to the hub (and refresh its stats). */
  onBack: () => void;
  onPlayAgain: () => void;
}) {
  const [transitionStage, setTransitionStage] = useState<PuzzleRushStage | null>(null);
  const [lastBonusSeconds, setLastBonusSeconds] = useState<number | null>(null);

  const clockRef = useRef<{ addSeconds: (seconds: number) => void } | null>(null);

  const run = useRushRun({
    start,
    userId,
    onAdvance: (next) => {
      // The transition beat fires on the first ordinal of a stage, never on
      // ordinal 1 — the run's opening is not a "stage up".
      if (next && next.isStageStart && next.ordinal > 1) {
        const stage = start.stages.find((entry) => entry.key === next.stageKey) ?? null;
        setTransitionStage(stage);
      }
    },
  });

  const clock = useRushClock({
    baseSeconds: start.config.baseSeconds,
    maxSeconds: start.config.maxSeconds,
    autoStart: true,
    onExpire: () => {
      void run.finishRun();
    },
  });
  // eslint-disable-next-line react-hooks/refs -- keeps a ref synced to the latest render value for async consumers; moving the write to an effect would defer it past paint
  clockRef.current = clock;

  // Out of puzzles before the clock ran out: settle up immediately.
  useEffect(() => {
    if (run.outOfPuzzles && run.phase === 'playing') {
      clock.stop();
      void run.finishRun();
    }
  }, [clock, run]);

  const handlePuzzleFinished = useCallback(
    (result: Omit<RushPuzzleResult, 'bonusSeconds'>) => {
      const bonusSeconds = estimateBonusSeconds({
        rawScore: result.rawScore,
        config: start.config,
      });

      if (bonusSeconds > 0) clockRef.current?.addSeconds(bonusSeconds);
      setLastBonusSeconds(bonusSeconds > 0 ? bonusSeconds : null);

      // Fire-and-forget report + immediate advance; the clock never waits.
      run.reportResult({ ...result, bonusSeconds });
    },
    [run, start.config],
  );

  if (run.phase !== 'playing') {
    return (
      <div className="screen puzzle-rush-results-screen">
        {/* Same atmospheric ground as the hub — the bare obsidian panel on a
            flat black page was the dullest surface in the product. */}
        <div className="home-bg" aria-hidden="true">
          <div className="home-bg__halo" />
          <div className="home-bg__domino home-bg__domino--tl" />
          <div className="home-bg__domino home-bg__domino--tr" />
          <div className="home-bg__line home-bg__line--1" />
          <div className="home-bg__line home-bg__line--2" />
          <div className="home-bg__line home-bg__line--3" />
          <div className="home-bg__texture" />
        </div>
        {run.phase === 'completing' ? (
          <div className="pr-results pr-results--pending" data-ui="rush-completing">
            <span className="pr-results__eyebrow">Scoring your run…</span>
          </div>
        ) : (
          <RushResultsView
            completion={run.completion}
            completeError={run.completeError}
            retrying={run.retrying}
            completeDefinitive={run.completeDefinitive}
            retriesExhausted={run.retriesExhausted}
            onRetryComplete={() => void run.retryComplete()}
            clientTally={run.clientTally}
            results={run.results}
            stages={run.stages}
            reportFailures={run.reportFailures}
            onPlayAgain={onPlayAgain}
            onBack={onBack}
          />
        )}
      </div>
    );
  }

  if (!run.current) return null;

  return (
    <>
      <PuzzleRushPlayView
        puzzle={run.current}
        stages={run.stages}
        completedOrdinals={run.completedOrdinals}
        secondsLeft={clock.secondsLeft}
        clientTally={run.clientTally}
        lastBonusSeconds={lastBonusSeconds}
        totalPuzzles={start.puzzles.length}
        onPuzzleFinished={handlePuzzleFinished}
        onQuit={() => {
          clock.stop();
          void run.finishRun();
        }}
      />
      <RushStageTransition
        stage={transitionStage}
        onDone={() => setTransitionStage(null)}
      />
    </>
  );
}
