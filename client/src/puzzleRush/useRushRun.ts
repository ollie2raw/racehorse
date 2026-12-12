import { useCallback, useEffect, useRef, useState } from 'react';
import { reportPuzzleRushPuzzle } from './api';
import {
  AUTO_COMPLETE_RETRY_DELAYS_MS,
  savePendingCompletion,
  submitPendingCompletion,
} from './completionDurability';
import type {
  PuzzleRushCompleteResponse,
  PuzzleRushPuzzle,
  PuzzleRushStartResponse,
  RushPuzzleResult,
} from './types';

export type RushRunPhase = 'playing' | 'completing' | 'complete';

/**
 * Run bookkeeping: which puzzle is current, the optimistic tally, and the
 * end-of-run settle-up.
 *
 * The whole puzzle set is held here from `/start` — there is no fetch during a
 * run, by design. `reportResult` deliberately does not await the network call;
 * see the comment on it.
 */
export function useRushRun(params: {
  start: PuzzleRushStartResponse;
  /** Owner of the persisted completion record. */
  userId?: string | null;
  onAdvance?: (next: PuzzleRushPuzzle | null) => void;
}) {
  const { start, onAdvance, userId } = params;

  const [index, setIndex] = useState(0);
  const [results, setResults] = useState<RushPuzzleResult[]>([]);
  const [phase, setPhase] = useState<RushRunPhase>('playing');
  const [completion, setCompletion] = useState<PuzzleRushCompleteResponse | null>(null);
  const [completeError, setCompleteError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [completeDefinitive, setCompleteDefinitive] = useState(false);
  const [retriesExhausted, setRetriesExhausted] = useState(false);
  const [reportFailures, setReportFailures] = useState(0);
  const [tally, setTally] = useState(0);

  // Tally read synchronously by `finishRun`, which can fire from a clock tick
  // in the same frame a result lands — state alone would be a frame behind.
  const tallyRef = useRef(0);
  const resultsRef = useRef<RushPuzzleResult[]>([]);
  const finishingRef = useRef(false);
  const submittingRef = useRef(false);
  const confirmedRef = useRef(false);
  const autoAttemptRef = useRef(0);
  const autoTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const submitCompletionRef = useRef<() => Promise<void>>(async () => {});

  const puzzles = start.puzzles;
  const current: PuzzleRushPuzzle | null = puzzles[index] ?? null;

  /**
   * Record a finished puzzle and move on.
   *
   * The `void` on the report call is load-bearing: the server does no engine
   * work at report time, and waiting on the response would put network latency
   * inside a live run clock. A failed report is counted and surfaced after the
   * run, never mid-run — the puzzle still counts locally and the server will
   * simply grade the reports it received.
   */
  const reportResult = useCallback(
    (result: RushPuzzleResult) => {
      // Raw board score, not points — see rushScoring.sumRawScore.
      tallyRef.current += Math.max(0, result.rawScore);
      setTally(tallyRef.current);
      resultsRef.current = [...resultsRef.current, result];
      setResults(resultsRef.current);

      void reportPuzzleRushPuzzle({
        runId: start.run.id,
        puzzleId: result.puzzleId,
        ordinal: result.ordinal,
        clientRawScore: result.rawScore,
        submittedLine: result.submittedLine,
        stageReachedKey: result.stageKey,
      }).catch(() => {
        setReportFailures((count) => count + 1);
      });

      setIndex((previous) => {
        const nextIndex = previous + 1;
        onAdvance?.(puzzles[nextIndex] ?? null);
        return nextIndex;
      });
    },
    [onAdvance, puzzles, start.run.id],
  );

  /**
   * One /complete attempt via the durable module (completionDurability.ts):
   * the finished run is persisted before the first request, concurrent
   * callers share one request, and storage is cleared only on a confirmed or
   * terminal outcome. See that file for the status classification. The score
   * sent is frozen at first persist.
   */
  const submitCompletion = useCallback(async () => {
    if (submittingRef.current || confirmedRef.current) return;
    submittingRef.current = true;
    // The previous error stays on screen while a retry is in flight so the
    // Retry control (and its "Saving…" state) never unmounts; it is cleared
    // only once the server confirms.
    try {
      const record = savePendingCompletion({
        userId,
        runId: start.run.id,
        clientReportedScore: tallyRef.current,
      });
      const outcome = await submitPendingCompletion(record);
      if (outcome.kind === 'confirmed') {
        confirmedRef.current = true;
        clearAutoTimer();
        setCompletion(outcome.response);
        setCompleteError(null);
        setCompleteDefinitive(false);
      } else {
        const terminal = outcome.kind === 'terminal';
        setCompleteDefinitive(terminal);
        setCompleteError(outcome.message);
        if (terminal) clearAutoTimer();
        else scheduleAutoRetry();
      }
    } finally {
      submittingRef.current = false;
      setRetrying(false);
      setPhase('complete');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- timer helpers read refs only
  }, [start.run.id, userId]);

  function clearAutoTimer(): void {
    if (autoTimerRef.current !== null) {
      clearTimeout(autoTimerRef.current);
      autoTimerRef.current = null;
    }
  }

  /** Bounded automatic backoff; after it is spent only a manual retry (or the hub) resends. */
  function scheduleAutoRetry(): void {
    clearAutoTimer();
    const delay = AUTO_COMPLETE_RETRY_DELAYS_MS[autoAttemptRef.current];
    if (delay === undefined) {
      setRetriesExhausted(true);
      return;
    }
    autoAttemptRef.current += 1;
    autoTimerRef.current = setTimeout(() => {
      autoTimerRef.current = null;
      if (confirmedRef.current || submittingRef.current) return;
      setRetrying(true);
      void submitCompletionRef.current();
    }, delay);
  }

  useEffect(() => {
    submitCompletionRef.current = submitCompletion;
  }, [submitCompletion]);

  useEffect(() => () => clearAutoTimer(), []);

  /** End the run and settle up against the server's replay. Idempotent. */
  const finishRun = useCallback(async () => {
    if (finishingRef.current) return;
    finishingRef.current = true;
    setPhase('completing');
    await submitCompletion();
  }, [submitCompletion]);

  /**
   * Re-send a failed completion now. Unlimited: the finished run stays stored
   * until the server confirms or terminally rejects it.
   */
  const retryComplete = useCallback(async () => {
    if (!finishingRef.current || submittingRef.current || confirmedRef.current) return;
    clearAutoTimer();
    setRetrying(true);
    await submitCompletion();
  }, [submitCompletion]);

  const completedOrdinals = results.map((result) => result.ordinal);
  const outOfPuzzles = index >= puzzles.length;

  return {
    index,
    current,
    puzzles,
    stages: start.stages,
    results,
    completedOrdinals,
    clientTally: tally,
    outOfPuzzles,
    phase,
    completion,
    completeError,
    retrying,
    completeDefinitive,
    retriesExhausted,
    reportFailures,
    reportResult,
    finishRun,
    retryComplete,
  };
}
