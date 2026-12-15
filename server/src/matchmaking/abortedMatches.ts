/**
 * Rooms whose match was aborted before it dealt. The abort deletes the room at once, but the matchmaking_matches row is
 * marked abandoned by a write that can lag or fail (it is retried a bounded number of times). Until it lands, a late
 * room:join would find an `in_progress` row and tryHydrateMatchmakingRoomShell would rebuild the very room that was just
 * cancelled. This remembers the codes so hydration refuses them, whatever happens to the row write.
 *
 * In memory and per process, like the rest of the queue: after a restart the memory is gone, and the only thing standing
 * between a late join and the stale row is the row write itself (see docs: a durable marker would need a schema change).
 * Bounded: FIFO eviction past MAX entries, and entries expire after TTL.
 */
const ABORTED_TTL_MS = 6 * 60 * 60_000;
const ABORTED_MAX = 2000;

const abortedRooms = new Map<string, number>(); // roomCode -> expiresAtMs

const normalize = (roomCode: string): string => String(roomCode ?? '').trim().toUpperCase();

export function markMatchmakingRoomAborted(roomCode: string, nowMs = Date.now()): void {
  const code = normalize(roomCode);
  if (!code) return;
  abortedRooms.delete(code);
  abortedRooms.set(code, nowMs + ABORTED_TTL_MS);
  while (abortedRooms.size > ABORTED_MAX) {
    const oldest = abortedRooms.keys().next().value;
    if (oldest === undefined) break;
    abortedRooms.delete(oldest);
  }
}

export function isMatchmakingRoomAborted(roomCode: string, nowMs = Date.now()): boolean {
  const code = normalize(roomCode);
  const expiresAt = abortedRooms.get(code);
  if (expiresAt === undefined) return false;
  if (expiresAt <= nowMs) {
    abortedRooms.delete(code);
    return false;
  }
  return true;
}

export function resetAbortedMatchmakingRoomsForTests(): void {
  abortedRooms.clear();
}
