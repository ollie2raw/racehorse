/**
 * Actions that arrive right after a server restart.
 *
 * After a restart the rooms are gone from memory and every client reconnects on a NEW socket and re-joins by itself (`room:join`, saved-room
 * auto-join). A tile played in that first second reaches `game:action` before either has happened and used to be refused at once with
 * "Room not found." (room not restored yet) or "Player seat not found for socket." (restored, but this socket not yet bound to its old seat);
 * the player's tile snapped back with that text. Measured on the local load stack (docs/CAPACITY_2026-12.md section 11): 17-32 and 26-151 such
 * acks per restart at 1,600 players with S1 on, none before the restart.
 *
 * This waits, boundedly, for the two things the client is already doing, instead of failing:
 *   1. the room: `ensureRoomHydrated` (the same single-flight, fenced restore `room:join` uses), one wait per socket and room at a time, shared by its later actions;
 *   2. the seat: polls the in-memory roster until `resolveActorSeatId` succeeds for this socket, only for a room this process restored from the
 *      database within the window (an unseated socket in a room created live is a spectator or a forged claim and is refused at once).
 * It only applies in the first RESTORE_WINDOW_MS after the process started (that is when "not restored yet" is the likely reason); later, and with
 * the kill switch off, the old immediate answers are unchanged. A room that does not exist is refused at once (hydration answers `not_found`), so
 * a wrong code is never delayed. On timeout the ack is a clear, retryable error ("The game is still restoring. Try again in a moment.", code
 * `not_active`), never a silent hang.
 *
 * Kill switch: GAME_ACTION_RESTORE_WAIT=false (default on). Bound: GAME_ACTION_RESTORE_WAIT_MS (default 4000, clamped 250 to 15000).
 */
import type { Socket } from 'socket.io';
import { peekRoom } from '../rooms';
import { ensureRoomHydrated, roomWasRestoredWithin } from './roomLivePersistence';
import { resolveActorSeatId } from './roomSession';

export const DEFAULT_RESTORE_WAIT_MS = 4_000;
/** After this long the process is no longer "just restarted": the old immediate answers apply. */
export const RESTORE_WINDOW_MS = 120_000;
const SEAT_POLL_MS = 25;
export const ROOM_RESTORING_MESSAGE = 'The game is still restoring. Try again in a moment.';

/** One wait per socket at a time; a second action from the same socket shares it (so it cannot start a second hydration). */
const waitBySocket = new Map<string, Promise<void>>();

export function restoreWaitEnabled(): boolean {
  return process.env.GAME_ACTION_RESTORE_WAIT !== 'false';
}

export function restoreWaitBoundMs(): number {
  const raw = Number(process.env.GAME_ACTION_RESTORE_WAIT_MS);
  if (!Number.isFinite(raw) || raw <= 0) return DEFAULT_RESTORE_WAIT_MS;
  return Math.min(15_000, Math.max(250, Math.round(raw)));
}

const seatResolves = (roomCode: string, socket: Socket): boolean => {
  try {
    resolveActorSeatId(roomCode, socket);
    return true;
  } catch {
    return false;
  }
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Returns when the room is in memory and this socket owns a seat in it, or as soon as waiting cannot help (unknown room, switch off, outside the
 * restore window): the caller then runs its normal path, which gives the old answer. Throws
 * ROOM_RESTORING_MESSAGE only when the bound runs out while a restore was plausibly in progress.
 */
export async function awaitRoomAndSeatAfterRestart(roomCode: string, socket: Socket): Promise<void> {
  if (!restoreWaitEnabled()) return;
  if (process.uptime() * 1000 > RESTORE_WINDOW_MS) return;
  if (peekRoom(roomCode)) {
    if (seatResolves(roomCode, socket)) return;
    // A room created live in this process (not restored from the database) has no seat "still on its way back": an unseated socket there is a spectator or a
    // forged claim and gets the immediate answer. Only a room this process restored recently can be waiting for its players' new sockets.
    if (!roomWasRestoredWithin(roomCode, RESTORE_WINDOW_MS)) return;
  }
  const key = `${socket.id}|${roomCode}`;
  const running = waitBySocket.get(key);
  if (running) return running;
  const wait = waitForRoomAndSeat(roomCode, socket).finally(() => {
    if (waitBySocket.get(key) === wait) waitBySocket.delete(key);
  });
  waitBySocket.set(key, wait);
  return wait;
}

async function waitForRoomAndSeat(roomCode: string, socket: Socket): Promise<void> {
  const deadline = Date.now() + restoreWaitBoundMs();
  if (!peekRoom(roomCode)) {
    const hydration = ensureRoomHydrated(roomCode);
    hydration.catch(() => undefined);
    const outcome = await Promise.race([
      hydration.then((result) => result.kind),
      sleep(Math.max(0, deadline - Date.now())).then(() => 'timeout' as const),
    ]);
    if (outcome === 'timeout') throw new Error(ROOM_RESTORING_MESSAGE);
    if (outcome !== 'hydrated' && outcome !== 'already_in_memory') return; // not found, stale, unavailable...: the normal path answers as before
  }
  while (!seatResolves(roomCode, socket)) {
    if (Date.now() >= deadline) throw new Error(ROOM_RESTORING_MESSAGE);
    await sleep(SEAT_POLL_MS);
  }
}
