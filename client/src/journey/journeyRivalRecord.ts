import { loadJourneyAttempts, type JourneyAttempt } from './journeyAttempts';

/**
 * A player's head-to-head record against one Journey rival, derived from the local attempt log.
 *
 * - There is NO draw at match level (ties exist only per hand), so the record models wins and losses only.
 * - The record is per device + account scope: `loadJourneyAttempts` reads the current Journey storage
 *   namespace (guest vs signed-in), so it is not synced across devices or shared between accounts.
 */
export type RivalResult = 'W' | 'L';

export type RivalRecord = {
  rival: string;
  wins: number;
  losses: number;
  /** Newest first, at most `RIVAL_RECENT_LIMIT`. */
  recent: RivalResult[];
  lastResult: RivalResult | null;
  /** Newest result on the given node only (a rival such as Marlow appears on more than one stage); null without a node or a match there. */
  nodeLastResult: RivalResult | null;
};

export const RIVAL_RECENT_LIMIT = 5;

function emptyRecord(rival: string): RivalRecord {
  return { rival, wins: 0, losses: 0, recent: [], lastResult: null, nodeLastResult: null };
}

function timeOf(attempt: JourneyAttempt): number {
  for (const stamp of [attempt.endedAt, attempt.startedAt]) {
    if (typeof stamp === 'string') {
      const ms = Date.parse(stamp);
      if (Number.isFinite(ms)) return ms;
    }
  }
  return Number.NEGATIVE_INFINITY; // invalid/missing timestamps sort oldest
}

export function summarizeRivalRecord(attempts: readonly JourneyAttempt[], rival: string, nodeId?: string): RivalRecord {
  const record = emptyRecord(rival);
  if (!Array.isArray(attempts) || typeof rival !== 'string') return record;

  const counted: { at: number; id: string; node: string; result: RivalResult }[] = [];
  for (const attempt of attempts) {
    try {
      if (!attempt || typeof attempt !== 'object') continue;
      if (attempt.kind !== 'match') continue;
      if (attempt.outcome !== 'won' && attempt.outcome !== 'lost') continue;
      const detail = attempt.detail;
      if (!detail || typeof detail !== 'object' || detail.rival !== rival) continue;
      counted.push({
        at: timeOf(attempt),
        id: typeof attempt.attemptId === 'string' ? attempt.attemptId : '',
        node: typeof attempt.nodeId === 'string' ? attempt.nodeId : '',
        result: attempt.outcome === 'won' ? 'W' : 'L',
      });
    } catch {
      // A garbled entry is skipped, never thrown on.
    }
  }

  // Newest first; equal/invalid times fall back to attemptId (descending, so the order is stable).
  counted.sort((a, b) => (a.at === b.at ? (a.id < b.id ? 1 : a.id > b.id ? -1 : 0) : a.at > b.at ? -1 : 1));

  for (const entry of counted) {
    if (entry.result === 'W') record.wins += 1;
    else record.losses += 1;
  }
  record.recent = counted.slice(0, RIVAL_RECENT_LIMIT).map((entry) => entry.result);
  record.lastResult = record.recent[0] ?? null;
  if (nodeId) record.nodeLastResult = counted.find((entry) => entry.node === nodeId)?.result ?? null;
  return record;
}

export function loadRivalRecord(rival: string, nodeId?: string): RivalRecord {
  try {
    return summarizeRivalRecord(loadJourneyAttempts(), rival, nodeId);
  } catch {
    return emptyRecord(rival);
  }
}
