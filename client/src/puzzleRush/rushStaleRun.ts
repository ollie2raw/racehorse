import type { PuzzleRushStartResponse } from './types';

/**
 * MANUAL SYNC: mirrors the server's `PUZZLE_RUSH_CONFIG.antiCheat.durationGraceSeconds`
 * (server/src/puzzleRush/config.ts). Update both together. Only used to decide
 * whether to *warn*; the server stays the sole authority on what is scored.
 */
const SERVER_DURATION_GRACE_SECONDS = 10;

/**
 * True when `/start` handed back a run that was opened earlier and left open
 * (`replayed`), and it is already older than the longest a run could ever last
 * (max clock + the server's grace). The player gets a fresh on-screen clock for
 * it, but the server times a run from its original `startedAt`, so finishing it
 * is graded `run_duration_exceeded` and can never count. Deliberately
 * conservative: anything inside the max clock is treated as a legitimate
 * resume, so a real run is never mislabelled.
 */
export function isStaleResumedRun(
  start: Pick<PuzzleRushStartResponse, 'replayed'> & { run: Pick<PuzzleRushStartResponse['run'], 'startedAt'> },
  config: { maxSeconds: number },
  nowMs: number = Date.now(),
): boolean {
  if (!start.replayed) return false;
  const startedMs = Date.parse(start.run.startedAt);
  if (!Number.isFinite(startedMs)) return false;
  return (nowMs - startedMs) / 1000 > config.maxSeconds + SERVER_DURATION_GRACE_SECONDS;
}
