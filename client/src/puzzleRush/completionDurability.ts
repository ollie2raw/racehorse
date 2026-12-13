/**
 * Puzzle Rush completion durability.
 *
 * A finished run's exact score must never be lost until the server confirms
 * (or definitively rejects) it. The finished run is persisted BEFORE the first
 * /complete request and removed only on a confirmed or terminal outcome, so it
 * survives component unmount, route changes and a full page reload.
 *
 * Server contract (server/src/http/routes/puzzleRush.ts, POST /complete):
 *  - 200 `{ ok, replayed, run }` is ALWAYS a success. A re-POST for a run that
 *    is already completed/invalidated returns the stored run
 *    (`replayed: true`), and a re-POST of a run whose claim was stamped but not
 *    finalized resumes from the stored claim (claim_rush_completion_v2 keeps
 *    the first claim time and score). So re-sending the identical payload IS
 *    the reconciliation for an ambiguous failure (request sent, response
 *    lost): there is no GET-by-run endpoint, and /today only exposes personal
 *    best / playedToday, which cannot identify this run.
 *  - `run_duration_exceeded` / `client_score_mismatch` / etc. are NOT HTTP
 *    errors: they arrive as a 200 with `invalidated: true` (or
 *    `run.status === 'invalidated'`). That is a confirmed, final answer.
 *  - 400 (validation / runId required), 404 (run not found for this user),
 *    409 ("older run cannot be verified", no assigned puzzles) are TERMINAL:
 *    no resend can change them.
 *  - 401 (signed out / token refresh), 429, 503 (Rush schema unavailable), 5xx
 *    and network / timeout failures (no status) are RECOVERABLE: the stored
 *    run is kept and resent.
 *
 * The score sent is frozen at first persist (first write wins), so a retry,
 * a remount or a reload always sends the identical payload.
 */
import { completePuzzleRush, isDefinitiveRushFailure } from './api';
import type { PuzzleRushCompleteResponse } from './types';

/** Automatic resend delays after a failed attempt; manual retry is unlimited. */
export const AUTO_COMPLETE_RETRY_DELAYS_MS: readonly number[] = [2_000, 5_000, 12_000];

const STORAGE_PREFIX = 'rh.puzzleRush.pendingComplete.v1';
/** Records this old are dropped on load: the server would invalidate them anyway. */
const MAX_PENDING_AGE_MS = 30 * 24 * 60 * 60 * 1000;

export interface PendingRushCompletion {
  userId: string;
  runId: string;
  clientReportedScore: number;
  savedAt: number;
}

export type CompletionOutcome =
  | { kind: 'confirmed'; response: PuzzleRushCompleteResponse }
  | { kind: 'terminal'; message: string }
  | { kind: 'retryable'; message: string };

const ANON = 'anonymous';
const keyFor = (userId: string, runId: string) => `${STORAGE_PREFIX}:${userId}:${runId}`;

/** Survives unmount/remount when localStorage is unavailable (not a reload). */
const memory = new Map<string, PendingRushCompletion>();
/** Developer-facing transport text must not reach the player. */
export function playerFacingMessage(message: string): string {
  if (/returned HTML|VITE_SERVER_URL/i.test(message)) return 'Could not reach the Puzzle Rush server.';
  if (/^(failed to fetch|load failed|network ?error.*)$/i.test(message.trim())) return 'No connection.';
  return message;
}

/** One in-flight /complete per run, shared by every mounted consumer. */
const inFlight = new Map<string, Promise<CompletionOutcome>>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function parse(raw: string | null): PendingRushCompletion | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingRushCompletion>;
    if (
      typeof value.userId === 'string' &&
      typeof value.runId === 'string' &&
      typeof value.clientReportedScore === 'number' &&
      Number.isFinite(value.clientReportedScore) &&
      typeof value.savedAt === 'number'
    ) {
      return value as PendingRushCompletion;
    }
  } catch {
    /* corrupt record: ignored */
  }
  return null;
}

/**
 * Persist a finished run. First write wins: if a record already exists for the
 * run its frozen score is returned and the new score is ignored.
 */
export function savePendingCompletion(input: {
  userId?: string | null;
  runId: string;
  clientReportedScore: number;
}): PendingRushCompletion {
  const userId = input.userId || ANON;
  const key = keyFor(userId, input.runId);
  const existing = readPending(userId, input.runId);
  if (existing) return existing;
  const record: PendingRushCompletion = {
    userId,
    runId: input.runId,
    clientReportedScore: input.clientReportedScore,
    savedAt: Date.now(),
  };
  memory.set(key, record);
  try {
    storage()?.setItem(key, JSON.stringify(record));
  } catch {
    /* quota / private mode: the in-memory copy still covers this session */
  }
  return record;
}

function readPending(userId: string, runId: string): PendingRushCompletion | null {
  const key = keyFor(userId, runId);
  const mem = memory.get(key);
  if (mem) return mem;
  try {
    const stored = parse(storage()?.getItem(key) ?? null);
    if (stored) memory.set(key, stored);
    return stored;
  } catch {
    return null;
  }
}

export function clearPendingCompletion(userId: string | null | undefined, runId: string): void {
  const key = keyFor(userId || ANON, runId);
  memory.delete(key);
  try {
    storage()?.removeItem(key);
  } catch {
    /* ignored */
  }
}

/** Every unconfirmed finished run held for this user (oldest first). */
export function loadPendingCompletions(userId: string | null | undefined): PendingRushCompletion[] {
  const uid = userId || ANON;
  const prefix = `${STORAGE_PREFIX}:${uid}:`;
  const found = new Map<string, PendingRushCompletion>();
  for (const [key, record] of memory) if (key.startsWith(prefix)) found.set(key, record);
  try {
    const store = storage();
    if (store) {
      const keys: string[] = [];
      for (let i = 0; i < store.length; i += 1) {
        const key = store.key(i);
        if (key && key.startsWith(prefix)) keys.push(key);
      }
      for (const key of keys) {
        const record = parse(store.getItem(key));
        if (record) found.set(key, record);
        else store.removeItem(key);
      }
    }
  } catch {
    /* storage unavailable: memory-only */
  }
  const now = Date.now();
  const fresh: PendingRushCompletion[] = [];
  for (const [key, record] of found) {
    if (now - record.savedAt > MAX_PENDING_AGE_MS) {
      memory.delete(key);
      try {
        storage()?.removeItem(key);
      } catch {
        /* ignored */
      }
      continue;
    }
    memory.set(key, record);
    fresh.push(record);
  }
  return fresh.sort((a, b) => a.savedAt - b.savedAt);
}

/**
 * Send (or join the in-flight send of) a persisted completion. Storage is
 * cleared here, not in the caller, so an unmounted component cannot leave a
 * confirmed or rejected run behind. Duplicate callers share one request.
 */
export function submitPendingCompletion(record: PendingRushCompletion): Promise<CompletionOutcome> {
  const key = keyFor(record.userId, record.runId);
  const running = inFlight.get(key);
  if (running) return running;
  const promise = (async (): Promise<CompletionOutcome> => {
    try {
      const response = await completePuzzleRush({
        runId: record.runId,
        clientReportedScore: record.clientReportedScore,
      });
      clearPendingCompletion(record.userId, record.runId);
      return { kind: 'confirmed', response };
    } catch (error) {
      const message = playerFacingMessage(
        error instanceof Error ? error.message : 'Could not finish this run. Try again.',
      );
      if (isDefinitiveRushFailure(error)) {
        clearPendingCompletion(record.userId, record.runId);
        return { kind: 'terminal', message };
      }
      return { kind: 'retryable', message };
    } finally {
      inFlight.delete(key);
    }
  })();
  inFlight.set(key, promise);
  return promise;
}

/** Test seam: drop module state, as a fresh page load would (storage is untouched). */
export function resetCompletionDurabilityForTests(): void {
  memory.clear();
  inFlight.clear();
}
