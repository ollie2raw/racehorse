import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AUTO_COMPLETE_RETRY_DELAYS_MS,
  loadPendingCompletions,
  submitPendingCompletion,
  type PendingRushCompletion,
} from './completionDurability';

export type PendingSaveStatus = 'saving' | 'failed' | 'saved' | 'rejected';

export interface PendingSaveState {
  runId: string;
  /** The frozen client-reported score being saved. */
  score: number;
  status: PendingSaveStatus;
  message: string | null;
  /** Server total once confirmed (null when the run was invalidated). */
  savedScore: number | null;
  invalidated: boolean;
  /** Server's reason when the run was invalidated (null when unknown or not invalidated). */
  invalidatedReason?: string | null;
}

/**
 * Hub-side recovery of a finished Rush run that never got a server answer
 * (unmounted, navigated away, or the page was reloaded). On mount it
 * auto-resubmits the oldest held run with bounded backoff; manual retry is
 * unlimited. A run already in flight elsewhere is joined, never duplicated.
 */
export function usePendingRushCompletion(params: {
  userId: string | null | undefined;
  enabled: boolean;
  onSettled?: () => void;
}) {
  const { userId, enabled, onSettled } = params;
  const [state, setState] = useState<PendingSaveState | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const attemptRef = useRef(0);
  const activeRef = useRef(false);
  const onSettledRef = useRef(onSettled);
  useEffect(() => {
    onSettledRef.current = onSettled;
  }, [onSettled]);
  const retryAttemptRef = useRef<(record: PendingRushCompletion) => Promise<void>>(async () => {});

  const clearTimer = () => {
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
  };

  const attempt = useCallback(async (record: PendingRushCompletion) => {
    setState({
      runId: record.runId,
      score: record.clientReportedScore,
      status: 'saving',
      message: null,
      savedScore: null,
      invalidated: false,
    });
    const outcome = await submitPendingCompletion(record);
    // A confirmed or rejected outcome is applied even if the hub was left
    // meanwhile (the owning screen stays mounted): the record is already gone
    // from storage, so nothing would ever replace a stale "Saving" banner.
    // Only the retry scheduling below is tied to the hub being shown.
    if (outcome.kind === 'confirmed') {
      const run = outcome.response.run;
      const invalidated = Boolean(outcome.response.invalidated) || run?.status === 'invalidated';
      setState({
        runId: record.runId,
        score: record.clientReportedScore,
        status: 'saved',
        message: null,
        savedScore: invalidated ? null : (run?.totalScore ?? outcome.response.authoritativeScore ?? null),
        invalidated,
        invalidatedReason: invalidated ? (run?.invalidatedReason ?? outcome.response.invalidatedReason ?? null) : null,
      });
      onSettledRef.current?.();
      return;
    }
    if (outcome.kind === 'terminal') {
      setState({
        runId: record.runId,
        score: record.clientReportedScore,
        status: 'rejected',
        message: outcome.message,
        savedScore: null,
        invalidated: false,
      });
      return;
    }
    setState({
      runId: record.runId,
      score: record.clientReportedScore,
      status: 'failed',
      message: outcome.message,
      savedScore: null,
      invalidated: false,
    });
    const delay = AUTO_COMPLETE_RETRY_DELAYS_MS[attemptRef.current];
    if (delay !== undefined && activeRef.current) {
      attemptRef.current += 1;
      timerRef.current = setTimeout(() => {
        timerRef.current = null;
        if (activeRef.current) void retryAttemptRef.current(record);
      }, delay);
    }
  }, []);

  useEffect(() => {
    retryAttemptRef.current = attempt;
  }, [attempt]);

  useEffect(() => {
    if (!enabled || !userId) return undefined;
    activeRef.current = true;
    attemptRef.current = 0;
    const [oldest] = loadPendingCompletions(userId);
    if (oldest) {
      queueMicrotask(() => {
        if (activeRef.current) void attempt(oldest);
      });
    }
    return () => {
      activeRef.current = false;
      clearTimer();
    };
  }, [enabled, userId, attempt]);

  const retry = useCallback(() => {
    if (!userId) return;
    const record = loadPendingCompletions(userId).find((r) => r.runId === state?.runId);
    if (!record || state?.status === 'saving') return;
    clearTimer();
    void attempt(record);
  }, [attempt, state, userId]);

  /** Dismiss a settled notice; picks up the next held run, if any. */
  const dismiss = useCallback(() => {
    setState(null);
    if (!userId) return;
    const [next] = loadPendingCompletions(userId);
    if (next) {
      attemptRef.current = 0;
      void attempt(next);
    }
  }, [attempt, userId]);

  return { pendingSave: state, retryPendingSave: retry, dismissPendingSave: dismiss };
}
