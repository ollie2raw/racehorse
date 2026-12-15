/**
 * Live-room save retry scheduler.
 *
 * Design note
 * -----------
 * Problem: persistLiveRoomSessionNow makes ONE attempt. A failed write marks the room `degraded`, which blocks join /
 * reconnect / start / new hand / rematch, and a degraded room only recovers when a later commit writes a full snapshot.
 * An idle degraded room therefore stays unwritten (and a restart loses everything after the last good write).
 *
 * Contract:
 *  - One RetryState per room code; at most ONE timer OR one in-flight attempt. A failure while either exists is a no-op.
 *  - Backoff: delay_n = min(30_000, 1_000 * 2^n) with +/-20% jitter (injectable random). At most MAX_ATTEMPTS (20, about
 *    9 minutes) retries; then `live_room_save_retry_exhausted` is reported and the room stays degraded. The state is
 *    dropped, so the next failing commit starts a fresh budget.
 *  - Newest state only: the scheduler holds no snapshot. Each attempt calls the injected `attempt()`, which is the same
 *    persistLiveRoomSessionNow path (reads the CURRENT room, loops while the room keeps changing, and runs the existing
 *    success/failure durability transitions: no duplicated recovery logic).
 *  - A successful write from ANY path (debounce, flush, shutdown) calls noteLiveSaveSuccess -> timer cancelled, state reset.
 *  - Never retried: DB fence refusals (status `failed`), a room whose durability is `failed`, a stale writer epoch (it is a
 *    fence refusal). cancelLiveSaveRetry is called when the state turns failed.
 *  - Disposal: deleteRoom, terminal finalize, test resets, persistenceShuttingDown cancel the timer. Each attempt also
 *    re-checks that the room is still the registered object with the same matchId.
 *  - Timers are unref'd. Moves, acks, the 75 ms debounce and rollback are untouched.
 */
import { childLogger } from '../logger';
import { recordOperationalFailure } from '../operationalTelemetry';
import type { Room } from '../rooms';
import { emitMpAuthorityFunnel, resolveMpAuthoritySourceType } from './mpAuthorityTelemetry';

const log = childLogger('live-save-retry');

export const LIVE_SAVE_RETRY_BASE_MS = 1_000;
export const LIVE_SAVE_RETRY_MAX_DELAY_MS = 30_000;
export const LIVE_SAVE_RETRY_MAX_ATTEMPTS = 20;
export const LIVE_SAVE_RETRY_JITTER = 0.2;

export type LiveSaveRetryDeps = {
  /** Persist the CURRENT room (persistLiveRoomSessionNow). Resolves true when the room is durable. */
  attempt: () => Promise<boolean>;
  isShuttingDown: () => boolean;
  /** True while `room` is still the live, registered room object. */
  isRoomCurrent: (room: Room) => boolean;
};

type RetryState = {
  room: Room;
  matchId: string | null;
  deps: LiveSaveRetryDeps;
  /** Retries already made (0 before the first retry). */
  attempts: number;
  timer: ReturnType<typeof setTimeout> | null;
  inFlight: boolean;
};

const stateByRoomCode = new Map<string, RetryState>();
/** Room objects removed from the registry (deleteRoom). A write for one must never land, mark durability or retry. */
const disposedRooms = new WeakSet<Room>();

export function markLiveRoomDisposed(room: Room): void {
  disposedRooms.add(room);
  cancelLiveSaveRetry(room.code);
}

export function isLiveRoomDisposed(room: Room): boolean {
  return disposedRooms.has(room);
}
let random: () => number = Math.random;

export function setLiveSaveRetryRandomForTests(fn: (() => number) | null): void {
  random = fn ?? Math.random;
}

export function liveSaveRetryDelayMs(attemptIndex: number, rand: () => number = random): number {
  const base = Math.min(LIVE_SAVE_RETRY_MAX_DELAY_MS, LIVE_SAVE_RETRY_BASE_MS * 2 ** attemptIndex);
  const jitter = 1 + (rand() * 2 - 1) * LIVE_SAVE_RETRY_JITTER;
  return Math.max(0, Math.round(base * jitter));
}

const keyOf = (roomCode: string) => roomCode.trim().toUpperCase();

export function hasLiveSaveRetry(roomCode: string): boolean {
  return stateByRoomCode.has(keyOf(roomCode));
}

export function cancelLiveSaveRetry(roomCode: string): void {
  const key = keyOf(roomCode);
  const state = stateByRoomCode.get(key);
  if (!state) return;
  if (state.timer) clearTimeout(state.timer);
  state.timer = null;
  stateByRoomCode.delete(key);
}

export function cancelAllLiveSaveRetries(): void {
  for (const code of [...stateByRoomCode.keys()]) cancelLiveSaveRetry(code);
}

/** A durable write landed (any path): drop the pending retry and the budget. */
export function noteLiveSaveSuccess(roomCode: string): void {
  cancelLiveSaveRetry(roomCode);
}

function arm(key: string, state: RetryState): void {
  const delayMs = liveSaveRetryDelayMs(state.attempts);
  state.timer = setTimeout(() => {
    state.timer = null;
    void run(key, state, delayMs);
  }, delayMs);
  state.timer.unref?.();
}

async function run(key: string, state: RetryState, delayMs: number): Promise<void> {
  const { room } = state;
  const stillOurs = () => stateByRoomCode.get(key) === state;
  if (
    !stillOurs() ||
    state.deps.isShuttingDown() ||
    room.durability.status === 'failed' ||
    room.matchId !== state.matchId ||
    disposedRooms.has(room) ||
    !state.deps.isRoomCurrent(room)
  ) {
    if (stillOurs()) cancelLiveSaveRetry(key);
    return;
  }
  state.attempts += 1;
  state.inFlight = true;
  emitMpAuthorityFunnel('private_durability_retry_attempt', {
    roomCode: room.code,
    sourceType: resolveMpAuthoritySourceType(room),
    extra: { attempt: state.attempts, delayMs },
  });
  let ok = false;
  try {
    ok = await state.deps.attempt();
  } catch (error) {
    log.warn({ roomCode: room.code, attempt: state.attempts, err: String(error) }, 'live save retry attempt threw');
  }
  state.inFlight = false;
  if (!stillOurs()) return; // success path, fence refusal or disposal already settled it
  if (ok) {
    cancelLiveSaveRetry(key);
    return;
  }
  if (state.deps.isShuttingDown() || room.durability.status !== 'degraded') {
    cancelLiveSaveRetry(key);
    return;
  }
  if (state.attempts >= LIVE_SAVE_RETRY_MAX_ATTEMPTS) {
    cancelLiveSaveRetry(key);
    recordOperationalFailure('live_room_save_retry_exhausted', new Error('live room save retry budget exhausted'), {
      roomCode: room.code,
      attempts: state.attempts,
    });
    return;
  }
  const nextDelay = liveSaveRetryDelayMs(state.attempts);
  log.warn(
    { roomCode: room.code, attempt: state.attempts, nextDelayMs: nextDelay },
    'live room save retry failed; will retry',
  );
  arm(key, state);
}

/**
 * Called after a degraded persist failure. Idempotent: a room with a timer or an in-flight attempt is left alone.
 * Never schedules for a `failed` room, during shutdown, or for a room that is no longer current.
 */
export function scheduleLiveSaveRetry(room: Room, deps: LiveSaveRetryDeps): void {
  const key = keyOf(room.code);
  if (deps.isShuttingDown() || room.durability.status !== 'degraded') return;
  if (disposedRooms.has(room) || !deps.isRoomCurrent(room)) return;
  const existing = stateByRoomCode.get(key);
  if (existing) {
    if (existing.room === room && existing.matchId === room.matchId) return; // timer or in flight: never a second
    cancelLiveSaveRetry(key); // a different room object / match inherits nothing
  }
  const state: RetryState = {
    room,
    matchId: room.matchId,
    deps,
    attempts: 0,
    timer: null,
    inFlight: false,
  };
  stateByRoomCode.set(key, state);
  arm(key, state);
}
