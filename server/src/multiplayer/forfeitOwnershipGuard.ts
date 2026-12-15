import type { Room } from '../rooms';
import { supabaseFetch } from '../supabaseUtils';
import { getLiveRoomWriterEpoch } from './roomLivePersistence';

/**
 * Stale-instance guard for a rated forfeit (application side, NOT atomic).
 *
 * Deploys overlap an old and a new process on the same Supabase project and there is no room lease. The
 * room_live_sessions trigger rejects a lower writer epoch and terminal -> non-terminal, but not
 * game_over <-> abandoned, so an old process's late disconnect forfeit could otherwise win the ranked_games
 * insert for a seat the new process is finishing as a normal game over. This re-reads the stored row and
 * says whether this process may still treat the match as its own.
 *
 * It narrows the window to one database round trip; it cannot close it (read, then insert, are two
 * statements). The atomic fix is the claim table in docs/design/terminal-outcome-fence.md.
 */
export type ForfeitOwnership =
  | { kind: 'owned' }
  /** The stored row proves another writer/terminal outcome owns this match: abort the forfeit, write nothing. */
  | { kind: 'superseded'; reason: 'match_changed' | 'terminal_stored' | 'higher_epoch' }
  /** The row could not be read: ownership cannot be proven. Fail closed (the caller never rates on this). */
  | { kind: 'unprovable'; error: string };

/**
 * 'pre_intent': the forfeit has latched abandon but has not written anything. Any terminal stored row, or one
 *   from a newer epoch or another match, is somebody else's.
 * 'pre_ranked': this process's own write-ahead intent (status abandoned, our epoch) is expected to be stored;
 *   only game_over, a newer epoch, or a different match counts as superseded.
 */
export type ForfeitOwnershipPhase = 'pre_intent' | 'pre_ranked';

type StoredLiveRow = { match_id?: unknown; status?: unknown; room_shell?: { writerEpoch?: unknown } | null };

function isMissingTable(error: unknown): boolean {
  const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
  return message.includes('room_live_sessions') && (message.includes('does not exist') || message.includes('pgrst205'));
}

export async function verifyForfeitOwnership(
  room: Room,
  phase: ForfeitOwnershipPhase,
  myEpoch: number = getLiveRoomWriterEpoch(),
): Promise<ForfeitOwnership> {
  let rows: StoredLiveRow[] | undefined;
  try {
    rows = await supabaseFetch<StoredLiveRow[]>(
      `/rest/v1/room_live_sessions?select=match_id,status,room_shell&room_code=eq.${encodeURIComponent(room.code.trim().toUpperCase())}&limit=1`,
      { method: 'GET' },
    );
  } catch (error) {
    // No live-session table at all: nothing is persisted, so there is no second writer to be fenced by.
    if (isMissingTable(error)) return { kind: 'owned' };
    return { kind: 'unprovable', error: error instanceof Error ? error.message : String(error) };
  }
  const row = Array.isArray(rows) ? rows[0] : undefined;
  // No stored row: nothing contradicts this process. (A finished match whose row was deleted is covered by the
  // ranked_games idempotency key, which turns this forfeit's inserts into ignored duplicates.)
  if (!row) return { kind: 'owned' };

  if (typeof row.match_id === 'string' && row.match_id !== room.matchId) {
    return { kind: 'superseded', reason: 'match_changed' };
  }
  const storedEpoch = Number(row.room_shell?.writerEpoch ?? 0);
  if (Number.isFinite(storedEpoch) && storedEpoch > myEpoch) {
    return { kind: 'superseded', reason: 'higher_epoch' };
  }
  const status = typeof row.status === 'string' ? row.status : '';
  if (status === 'game_over') return { kind: 'superseded', reason: 'terminal_stored' };
  if (phase === 'pre_intent' && status === 'abandoned') return { kind: 'superseded', reason: 'terminal_stored' };
  return { kind: 'owned' };
}

/** Thrown from the pre-insert hook of completeRatedForfeit when the stored row proves another owner. */
export class ForfeitSupersededError extends Error {
  constructor(readonly reason: string) {
    super(`forfeit_superseded:${reason}`);
    this.name = 'ForfeitSupersededError';
  }
}
