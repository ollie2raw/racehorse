import { useEffect, useRef } from 'react';
import { getLocalDateKey } from '../dailyPuzzle/date';
import { secondsUntilNextPacificMidnight } from '../dailyFritz/dailyFritzScreenHelpers';

/**
 * Daily surfaces (Daily Fritz, Puzzle Rush) key their data to the Pacific
 * calendar day, but a screen that fetched once on mount keeps showing that
 * day's state forever. This hook tells the screen when the Pacific day has
 * changed so it can run its own existing refetch.
 *
 * Two triggers, both re-reading the day key rather than trusting the timer:
 *  - a timer aimed at the next Pacific midnight. The wall-clock estimate
 *    (`secondsUntilNextPacificMidnight`) is wrong by an hour on the two DST
 *    days if computed before the 02:00 transition, so the wait is capped at
 *    `MAX_WAIT_MS` and re-evaluated on every wake. That is a handful of
 *    wake-ups per day, not a poll, and the final approach is exact.
 *  - visibilitychange / focus / pageshow, because background tabs and iOS
 *    throttle or suspend timers across midnight.
 *
 * The baseline day is captured once, at mount, so a rollover that happens
 * while `enabled` is false (e.g. mid-match) is still reported as soon as the
 * hook is enabled again.
 */

export const PACIFIC_ROLLOVER_MAX_WAIT_MS = 30 * 60 * 1000;
/** Land just after midnight so the key has definitely flipped. */
const MIDNIGHT_SLACK_MS = 500;
const WAKE_RETRY_MIN_GAP_MS = 10_000;

/** Wait before retry N (1-based) after a failed rollover refetch. */
export const PACIFIC_ROLLOVER_RETRY_DELAYS_MS = [30_000, 2 * 60_000, 10 * 60_000, 10 * 60_000, 10 * 60_000] as const;
export const PACIFIC_ROLLOVER_MAX_RETRIES = PACIFIC_ROLLOVER_RETRY_DELAYS_MS.length;

/**
 * `false` (or a rejection/throw) means the refetch failed and should be retried.
 * `true`, `undefined` and `void` mean success, so existing callbacks are unchanged.
 */
export type PacificRolloverResult = boolean | void;

export interface UsePacificDayRolloverOptions {
  enabled?: boolean;
  /** Injectable clock for tests. */
  now?: () => Date;
}

export function msUntilNextPacificMidnightWake(now: Date): number {
  const ms = secondsUntilNextPacificMidnight(now) * 1000 + MIDNIGHT_SLACK_MS;
  return Math.min(Math.max(ms, MIDNIGHT_SLACK_MS), PACIFIC_ROLLOVER_MAX_WAIT_MS);
}

const defaultNow = () => new Date();

export function usePacificDayRollover(
  onRollover: (newDayKey: string) => PacificRolloverResult | Promise<PacificRolloverResult>,
  options: UsePacificDayRolloverOptions = {},
): void {
  const { enabled = true, now = defaultNow } = options;
  const callbackRef = useRef(onRollover);
  const nowRef = useRef(now);
  const baselineKeyRef = useRef<string | null>(null);
  const inFlightRef = useRef(false);
  const attemptsRef = useRef(0);
  const lastAttemptAtRef = useRef(Number.NEGATIVE_INFINITY);
  // The live effect's `check`, or null while disabled/unmounted. An attempt that
  // settles after a disable->enable (or StrictMode remount) must hand its retry
  // to the *current* effect, not to the torn-down closure that started it.
  const liveCheckRef = useRef<(() => void) | null>(null);
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  if (baselineKeyRef.current === null) baselineKeyRef.current = getLocalDateKey(now());

  useEffect(() => {
    callbackRef.current = onRollover;
    nowRef.current = now;
  });

  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const clearRetry = () => {
      if (retryTimerRef.current !== null) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    };

    // The baseline only advances once the callback reports success, so a failed
    // refetch is retried (bounded backoff, then on the next wake event) instead
    // of leaving the screen on yesterday's data until the next midnight.
    const check = () => {
      if (inFlightRef.current) return;
      const key = getLocalDateKey(nowRef.current());
      if (key === baselineKeyRef.current) {
        attemptsRef.current = 0;
        return;
      }
      inFlightRef.current = true;
      lastAttemptAtRef.current = Date.now();
      clearRetry();
      const settle = (ok: boolean) => {
        inFlightRef.current = false;
        if (ok) {
          baselineKeyRef.current = key;
          attemptsRef.current = 0;
          // The day may have changed again while the refetch was in flight.
          liveCheckRef.current?.();
          return;
        }
        if (liveCheckRef.current === null) return;
        if (attemptsRef.current < PACIFIC_ROLLOVER_MAX_RETRIES) {
          const delay = PACIFIC_ROLLOVER_RETRY_DELAYS_MS[attemptsRef.current];
          attemptsRef.current += 1;
          clearRetry();
          retryTimerRef.current = setTimeout(() => {
            retryTimerRef.current = null;
            liveCheckRef.current?.();
          }, delay);
        }
        // Out of attempts: stay quiet until a wake event (below) retries.
      };
      let result: PacificRolloverResult | Promise<PacificRolloverResult>;
      try {
        result = callbackRef.current(key);
      } catch {
        settle(false);
        return;
      }
      if (result !== null && typeof result === 'object' && typeof result.then === 'function') {
        result.then(
          (r) => settle(r !== false),
          () => settle(false),
        );
      } else {
        // Synchronous callbacks settle immediately (no microtask hop).
        settle(result !== false);
      }
    };

    const schedule = () => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        check();
        schedule();
      }, msUntilNextPacificMidnightWake(nowRef.current()));
    };

    const key0 = () => getLocalDateKey(nowRef.current());

    const onWake = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      // A wake event is a fresh reason to try again after retries ran out, but
      // not more often than every WAKE_RETRY_MIN_GAP_MS (focus can fire in bursts).
      if (key0() !== baselineKeyRef.current && !inFlightRef.current) {
        if (Date.now() - lastAttemptAtRef.current < WAKE_RETRY_MIN_GAP_MS) {
          schedule();
          return;
        }
        if (retryTimerRef.current === null) attemptsRef.current = 0;
      }
      check();
      schedule();
    };

    liveCheckRef.current = check;
    check();
    schedule();
    document.addEventListener('visibilitychange', onWake);
    window.addEventListener('focus', onWake);
    window.addEventListener('pageshow', onWake);
    return () => {
      liveCheckRef.current = null;
      clearRetry();
      if (timer !== null) clearTimeout(timer);
      document.removeEventListener('visibilitychange', onWake);
      window.removeEventListener('focus', onWake);
      window.removeEventListener('pageshow', onWake);
    };
  }, [enabled]);
}
