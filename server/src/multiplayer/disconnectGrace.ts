import { processTimeout, cancelProcessTimeout } from '../platform/processLifecycle';
import type { Server, Socket } from 'socket.io';
import {
  act,
  captureRoomGameplaySnapshot,
  getRoom,
  rollbackRoomGameplayCommit,
  type Room,
  type RoomGameplaySnapshot,
} from '../rooms';
import { canDraw, getLegalMoves } from '../game/engine';
import { childLogger } from '../logger';
import { getRoomRoster, seatReconnectUserId, type RoomPlayer } from './roomSession';
import { isGuestSeatIdentity, verifyGuestReconnectCapability } from './guestReconnectCapability';
import { isRatingCutoverQuiescedError } from '../ranking/ratingCutoverGate';
import { evaluateRoomDurabilityOperation } from './roomDurabilityPolicy';
import {
  flushScheduledLiveRoomPersistence,
  getLiveRoomDurabilityState,
  isLiveRoomDurablyRecoverable,
} from './roomLivePersistence';
import { emitMpAuthorityFunnel } from './mpAuthorityTelemetry';
import { isAnyTournamentRoom, roomKind } from './roomKind';
import { withRoomGameplayLock } from './roomGameplayLock';
import { getTerminalOutcomeClaim } from './terminalOutcomeClaim';
import { socketsByUserId as presenceSocketsByUserId } from '../social/presenceRegistry';

const log = childLogger('disconnect-grace');

/** Initial grace: after this the seat is auto-passed/drawn if on turn. */
export const DISCONNECT_GRACE_MS = 30_000;
/**
 * Final grace (ordinary rooms only): armed after the initial grace expires, whether or not an auto-act happened.
 * If the seat is still absent when it ends AND the opponent is present, the absent seat forfeits. Nominal total 150s.
 */
export const DISCONNECT_FINAL_GRACE_MS = 120_000;
/** Re-check spacing when a final-phase forfeit is refused (null) while the match is still live (e.g. a winning act's flush failed and rolled back). */
export const DISCONNECT_FINAL_RECHECK_MS = 5_000;
/**
 * Authenticated-presence extension (final expiry only). If the absent seat's ACCOUNT still has a verified, connected socket anywhere
 * (e.g. a socket that identified via presence:identify but whose room:join was rejected / rate-limited and is never retried while the
 * transport stays up), the forfeit is deferred in steps of this length, at most DISCONNECT_PRESENCE_MAX_CHECKS times
 * (+120s; worst case 150s + 120s = 270s). When the budget is spent the forfeit PROCEEDS: never an indefinite loop.
 */
export const DISCONNECT_PRESENCE_RECHECK_MS = 30_000;
export const DISCONNECT_PRESENCE_MAX_CHECKS = 4;
/** Retry spacing after a durability-blocked or flush-failed auto-act. */
export const DISCONNECT_DURABILITY_RETRY_MS = 10_000;
/** Max durability retries after the initial grace expiry (6 × 10s = 60s). Then pause. */
export const DISCONNECT_DURABILITY_MAX_RETRIES = 6;

/** Seat B banner while durability retries are still scheduled (Path 1 and Path 2). */
export const DISCONNECT_STALL_RETRY_MESSAGE =
  "Opponent still disconnected. Auto-move couldn't be saved — waiting for server recovery…";

/** Seat B banner after retry ceiling — match paused, no forfeit, no more auto-act timers. */
export const DISCONNECT_STALL_PAUSED_MESSAGE =
  "We're having technical issues saving this match. The game is paused — hang tight.";

type GracePhase = 'initial' | 'final';

type GraceEntry = {
  timer: ReturnType<typeof setTimeout>;
  playerId: string;
  durabilityRetryCount: number;
  /** Monotonic per scheduling. A timer callback is stale (and must no-op) unless it still owns the entry. */
  token: number;
  phase: GracePhase;
  /** The match this window belongs to; a handler for another matchId (rematch reset) is stale and no-ops. */
  matchId: string | null;
};

let graceTokenCounter = 0;

const graceTimersByRoomSeat = new Map<string, GraceEntry>();

function normalizeRoomCode(roomCode: string): string {
  return roomCode.trim().toUpperCase();
}

function graceKey(roomCode: string, playerSeatId: string): string {
  return `${normalizeRoomCode(roomCode)}:${playerSeatId}`;
}

type SeatSocketResolver = (roomCode: string, playerSeatId: string) => string | null;

let resolveSeatSocket: SeatSocketResolver = () => null;

export function configureDisconnectGraceSeatResolver(resolver: SeatSocketResolver): void {
  resolveSeatSocket = resolver;
}

export function clearDisconnectGrace(roomCode: string): void {
  const code = normalizeRoomCode(roomCode);
  for (const [key, entry] of graceTimersByRoomSeat) {
    if (!key.startsWith(`${code}:`)) continue;
    cancelProcessTimeout(entry.timer);
    graceTimersByRoomSeat.delete(key);
  }
}

export function clearDisconnectGraceForSeat(roomCode: string, playerSeatId: string): boolean {
  const key = graceKey(roomCode, playerSeatId);
  const entry = graceTimersByRoomSeat.get(key);
  if (!entry) return false;
  cancelProcessTimeout(entry.timer);
  graceTimersByRoomSeat.delete(key);
  return true;
}

export function hasActiveDisconnectGrace(roomCode: string): boolean {
  const code = normalizeRoomCode(roomCode);
  for (const key of graceTimersByRoomSeat.keys()) {
    if (key.startsWith(`${code}:`)) return true;
  }
  return false;
}

export function getActiveDisconnectGracePlayerId(roomCode: string): string | null {
  const code = normalizeRoomCode(roomCode);
  for (const [key, entry] of graceTimersByRoomSeat) {
    if (key.startsWith(`${code}:`)) return entry.playerId;
  }
  return null;
}

export function hasActiveDisconnectGraceForSeat(roomCode: string, playerSeatId: string): boolean {
  return graceTimersByRoomSeat.has(graceKey(roomCode, playerSeatId));
}

export function listActiveDisconnectGraceSeats(roomCode: string): string[] {
  const prefix = `${normalizeRoomCode(roomCode)}:`;
  const seats: string[] = [];
  for (const key of graceTimersByRoomSeat.keys()) {
    if (!key.startsWith(prefix)) continue;
    seats.push(key.slice(prefix.length));
  }
  return seats.sort();
}

/** Test-only reset between vitest cases. */
export function resetDisconnectGraceForTests(): void {
  for (const entry of graceTimersByRoomSeat.values()) {
    cancelProcessTimeout(entry.timer);
  }
  graceTimersByRoomSeat.clear();
  graceTokenCounter = 0;
  attachInFlight.clear();
  resolveSeatSocket = () => null;
}

function emitDisconnectStall(
  io: Server,
  roomCode: string,
  playerSeatId: string,
  phase: 'retry' | 'paused',
  message: string,
): void {
  io.to(roomCode).emit('player:disconnect_stall', {
    playerId: playerSeatId,
    phase,
    message,
  });
}

/** Test accessor: the phase of the armed entry for a seat, or null. */
export function getDisconnectGracePhaseForSeat(roomCode: string, playerSeatId: string): GracePhase | null {
  return graceTimersByRoomSeat.get(graceKey(roomCode, playerSeatId))?.phase ?? null;
}

/**
 * Attach-in-flight markers. A rejoining player's seat stays "absent" (roster still holds the OLD socketId) through every await that
 * precedes the roster migration: token/identity resolution in the join handler, hydration, durability and seat-refusal checks in
 * roomSocketAttach. A marker, keyed by (room, socket.id), makes the seat that socket is claiming count as live meanwhile:
 *  - identity not resolved yet (userId undefined): protects any absent seat, unless a guest reconnect token was supplied, in which
 *    case only the seat that token verifies against;
 *  - account identity: the seat whose roster userId matches;
 *  - guest identity: only the seat the guest reconnect token verifies against (never "any guest seat").
 * Markers auto-expire after ATTACH_MARKER_TTL_MS so a leaked marker can never block a forfeit forever.
 */
export const ATTACH_MARKER_TTL_MS = 15_000;

type AttachMark = {
  userId: string | null | undefined;
  guestReconnectToken: string | null;
  expiresAt: number;
  refs: number;
};
const attachInFlight = new Map<string, Map<string, AttachMark>>();

export type AttachInFlightHandle = {
  /** Identity resolved (null = guest). */
  identify(userId: string | null): void;
  end(): void;
};

export function beginSeatAttachInFlight(
  roomCode: string,
  socketId: string,
  opts: { userId?: string | null; guestReconnectToken?: string | null } = {},
): AttachInFlightHandle {
  const code = normalizeRoomCode(roomCode);
  let marks = attachInFlight.get(code);
  if (!marks) {
    marks = new Map();
    attachInFlight.set(code, marks);
  }
  let mark = marks.get(socketId);
  if (!mark) {
    mark = { userId: undefined, guestReconnectToken: null, expiresAt: 0, refs: 0 };
    marks.set(socketId, mark);
  }
  mark.refs += 1;
  mark.expiresAt = Date.now() + ATTACH_MARKER_TTL_MS;
  if (opts.userId !== undefined) mark.userId = opts.userId;
  if (opts.guestReconnectToken) mark.guestReconnectToken = opts.guestReconnectToken;
  const owned = mark;
  let ended = false;
  return {
    identify(userId) {
      owned.userId = userId;
    },
    end() {
      if (ended) return;
      ended = true;
      owned.refs -= 1;
      if (owned.refs > 0) return;
      const current = attachInFlight.get(code);
      if (current?.get(socketId) === owned) current.delete(socketId);
      if (current && current.size === 0) attachInFlight.delete(code);
    },
  };
}

function seatAttachInFlight(roomCode: string, playerSeatId: string): boolean {
  const code = normalizeRoomCode(roomCode);
  const marks = attachInFlight.get(code);
  if (!marks || marks.size === 0) return false;
  let seatUserId: string | null = null;
  let returningUserId: string | null = null;
  try {
    const seat = getRoomRoster(roomCode).find((p) => p.id === playerSeatId);
    seatUserId = seat?.userId ?? null;
    returningUserId = seat ? seatReconnectUserId(roomCode, seat) : null;
  } catch {
    return false;
  }
  const now = Date.now();
  for (const [socketId, mark] of marks) {
    if (mark.expiresAt < now) {
      marks.delete(socketId);
      continue;
    }
    if (mark.guestReconnectToken && verifyGuestReconnectCapability(mark.guestReconnectToken, code, playerSeatId, seatUserId ?? '')) {
      return true;
    }
    if (mark.userId === undefined) {
      if (!mark.guestReconnectToken) return true;
    } else if (!isGuestSeatIdentity(mark.userId) && mark.userId === returningUserId) {
      return true;
    }
  }
  if (marks.size === 0) attachInFlight.delete(code);
  return false;
}

/** Connected socket resolved for the seat (does NOT include attach-in-flight). */
function seatHasConnectedSocket(io: Server, roomCode: string, playerSeatId: string): boolean {
  const connectionId = resolveSeatSocket(roomCode, playerSeatId);
  if (!connectionId) return false;
  return Boolean(io.sockets.sockets.get(connectionId)?.connected);
}

/** True when the seat has a connected socket right now (an attach in flight does not count). */
export function isSeatConnected(io: Server, roomCode: string, playerSeatId: string): boolean {
  return seatHasConnectedSocket(io, roomCode, playerSeatId);
}

function seatHasLiveSocket(io: Server, roomCode: string, playerSeatId: string): boolean {
  return seatHasConnectedSocket(io, roomCode, playerSeatId) || seatAttachInFlight(roomCode, playerSeatId);
}

/**
 * "Authenticated presence": the seat's roster userId is a real account id (UUID; guests / null / non-UUID ids are NEVER covered) AND
 * a currently connected socket exists whose socket.data.userId equals it. socket.data.userId is only ever set from server-verified
 * identity (presence:identify -> resolveSocketIdentity -> verified token; room attach/create/spectate use the same resolver; an
 * unverified client-claimed UUID resolves to null), so a client cannot fake it. O(1)-ish via the per-user presence registry.
 */
function hasAuthenticatedPresence(io: Server, seatUserId: string | null | undefined): boolean {
  const norm = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.trim().toLowerCase() : null);
  const wanted = norm(seatUserId);
  if (!wanted || isGuestSeatIdentity(wanted)) return false;
  const ids = presenceSocketsByUserId.get(String(seatUserId).trim()) ?? presenceSocketsByUserId.get(wanted);
  if (!ids || ids.size === 0) return false;
  for (const socketId of ids) {
    const s = io.sockets.sockets.get(socketId);
    if (s?.connected === true && norm(s.data?.userId) === wanted) return true;
  }
  return false;
}

function isCurrentGrace(code: string, seatId: string, token: number): boolean {
  return graceTimersByRoomSeat.get(graceKey(code, seatId))?.token === token;
}

/** Entry still owns the seat, belongs to the room's current match, and the room is not abandoned. */
function graceWindowOpen(code: string, seatId: string, token: number): boolean {
  const entry = graceTimersByRoomSeat.get(graceKey(code, seatId));
  if (!entry || entry.token !== token) return false;
  try {
    const room = getRoom(code);
    return !room.abandonedAt && (room.matchId ?? null) === entry.matchId;
  } catch {
    return false;
  }
}

function releaseGraceIfCurrent(code: string, seatId: string, token: number): void {
  if (isCurrentGrace(code, seatId, token)) graceTimersByRoomSeat.delete(graceKey(code, seatId));
}

/** Final-phase retry budgets kept apart so short re-checks (refused claim, attach pending) can never eat the error-backoff budget. */
type FinalCounters = { errors: number; rechecks: number; /** authenticated-presence deferrals taken (own budget) */ presence?: number };

function scheduleDisconnectGraceTimer(
  roomCode: string,
  playerSeatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
  delayMs: number,
  durabilityRetryCount: number,
  phase: GracePhase = 'initial',
  finalCounters: FinalCounters = { errors: 0, rechecks: 0 },
): void {
  const code = normalizeRoomCode(roomCode);
  clearDisconnectGraceForSeat(code, playerSeatId);
  const token = ++graceTokenCounter;
  let matchId: string | null = null;
  try {
    matchId = getRoom(code).matchId ?? null;
  } catch {
    matchId = null;
  }
  const timer = processTimeout('room-timer', () => {
    return phase === 'final'
      ? handleFinalGraceExpired(code, playerSeatId, io, broadcast, token, finalCounters)
      : handleDisconnectGraceExpired(code, playerSeatId, io, broadcast, durabilityRetryCount, token);
  }, delayMs);
  graceTimersByRoomSeat.set(graceKey(code, playerSeatId), {
    timer,
    playerId: playerSeatId,
    durabilityRetryCount,
    token,
    phase,
    matchId,
  });
}

function handleDurabilityStall(
  roomCode: string,
  disconnectedPlayerSeatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
  durabilityRetryCount: number,
  failureCode: 'room_persistence_failed' | 'room_degraded' | 'room_failed',
  extra?: Record<string, unknown>,
): void {
  const nextRetry = durabilityRetryCount + 1;
  if (nextRetry > DISCONNECT_DURABILITY_MAX_RETRIES) {
    // Paused: release the seat's entry (no forfeit, no further timers).
    clearDisconnectGraceForSeat(roomCode, disconnectedPlayerSeatId);
    emitMpAuthorityFunnel('private_disconnect_auto_act_paused', {
      roomCode,
      seatId: disconnectedPlayerSeatId,
      failureCode,
      extra: {
        durabilityRetryCount,
        ...extra,
      },
    });
    emitDisconnectStall(
      io,
      roomCode,
      disconnectedPlayerSeatId,
      'paused',
      DISCONNECT_STALL_PAUSED_MESSAGE,
    );
    log.warn(
      { roomCode, disconnectedPlayerSeatId, durabilityRetryCount, failureCode, ...extra },
      'disconnect auto-act paused after durability retry ceiling',
    );
    return;
  }

  emitMpAuthorityFunnel('private_disconnect_auto_act_deferred', {
    roomCode,
    seatId: disconnectedPlayerSeatId,
    failureCode,
    extra: {
      durabilityRetryCount: nextRetry,
      maxRetries: DISCONNECT_DURABILITY_MAX_RETRIES,
      retryMs: DISCONNECT_DURABILITY_RETRY_MS,
      ...extra,
    },
  });
  emitDisconnectStall(
    io,
    roomCode,
    disconnectedPlayerSeatId,
    'retry',
    DISCONNECT_STALL_RETRY_MESSAGE,
  );
  scheduleDisconnectGraceTimer(
    roomCode,
    disconnectedPlayerSeatId,
    io,
    broadcast,
    DISCONNECT_DURABILITY_RETRY_MS,
    nextRetry,
  );
  log.warn(
    {
      roomCode,
      disconnectedPlayerSeatId,
      durabilityRetryCount: nextRetry,
      failureCode,
      ...extra,
    },
    'disconnect auto-act deferred; scheduled durability retry',
  );
}

/**
 * A game is in a state where an absent seat is held to the disconnect grace: a hand is in play, or the pre-game draw is
 * running (its placeholder state reports handOver, but the match has begun and the opponent is waiting on this seat).
 * Between hands (the hand-over screen) and after the game nothing is armed.
 */
function graceEligibleState(room: Room): boolean {
  const state = room.state;
  if (!state || state.gameOver) return false;
  return !state.handOver || Boolean(room.preGameDraw);
}

/** Seats the grace never applies to: server-driven bot or ghost seats, and every tournament room (turn clock instead). */
export function isGraceExemptSeat(room: Room, seatId: string): boolean {
  return seatId.startsWith('bot:') || seatId.startsWith('ghost:') || isAnyTournamentRoom(room);
}

/**
 * The game state was just created (the deal, or the pre-game draw): arm the ordinary disconnect grace for every seat that has
 * no live socket. A socket can drop after its seat is taken but before this point; the disconnect handler then finds no game
 * state and arms nothing. Idempotent (a seat with an armed grace is skipped), cancelled by a re-attach like any other grace,
 * and only ever called when a state is created, never when a restart rehydrates one.
 */
export function armGraceForAbsentSeats(roomCode: string, io: Server, broadcast: (roomCode: string) => void): void {
  let room: Room;
  try {
    room = getRoom(roomCode);
  } catch {
    return;
  }
  if (!graceEligibleState(room) || room.abandonedAt || room.players.length !== 2) return;
  const code = normalizeRoomCode(roomCode);
  for (const seatId of room.players) {
    if (isGraceExemptSeat(room, seatId)) continue;
    if (hasActiveDisconnectGraceForSeat(code, seatId)) continue;
    if (seatHasLiveSocket(io, code, seatId)) continue;
    onActivePlayerSocketDisconnect(code, seatId, io, broadcast);
  }
}

export function onActivePlayerSocketDisconnect(
  roomCode: string,
  playerSeatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
): void {
  let room;
  try {
    room = getRoom(roomCode);
  } catch {
    return;
  }
  if (!graceEligibleState(room)) return;
  if (!room.players.includes(playerSeatId)) return;

  // Tournament rooms: no reconnect grace timer. The tournament turn clock times
  // this seat's turns whether or not it is connected (a second auto-actor here
  // could resolve the same turn), so clients are told the policy, not a grace.
  if (roomKind(room) === 'scheduled_tournament') {
    io.to(roomCode).emit('player:disconnected', {
      playerId: playerSeatId,
      graceMs: null,
      policy: 'turn_clock',
    });
    return;
  }

  io.to(roomCode).emit('player:disconnected', {
    playerId: playerSeatId,
    graceMs: DISCONNECT_GRACE_MS,
  });

  scheduleDisconnectGraceTimer(roomCode, playerSeatId, io, broadcast, DISCONNECT_GRACE_MS, 0);
}

/**
 * A seat's socket (re)attached. Cancels that seat's grace entry (any phase), resets its strikes, and announces
 * `player:reconnected` if a timer was armed OR the seat had already been auto-acted for (strikes > 0).
 * Idempotent. When `broadcast` is given, an ordinary room whose OPPONENT seat is absent with no armed entry (e.g. after both
 * players were absent and the final phase no-opped) gets a fresh initial grace for the opponent: this is the only re-arm on attach.
 */
export function onPlayerSocketRejoined(
  roomCode: string,
  io: Server,
  playerSeatId: string,
  broadcast?: (roomCode: string) => void,
): void {
  const hadGrace = clearDisconnectGraceForSeat(roomCode, playerSeatId);
  let hadStrikes = false;
  let room;
  try {
    room = getRoom(roomCode);
    if (room.disconnectExpiries) {
      hadStrikes = (room.disconnectExpiries[playerSeatId] ?? 0) > 0;
      room.disconnectExpiries[playerSeatId] = 0;
    }
  } catch {
    // room already gone — the grace clear above is the only thing that mattered
    room = undefined;
  }
  if (hadGrace || hadStrikes) {
    io.to(roomCode).emit('player:reconnected', { playerId: playerSeatId });
  }

  if (!broadcast || !room || !graceEligibleState(room)) return;
  if (room.abandonedAt || isAnyTournamentRoom(room) || room.players.length !== 2) return;
  const opponentSeatId = room.players.find((seatId) => seatId !== playerSeatId);
  if (!opponentSeatId) return;
  if (hasActiveDisconnectGraceForSeat(roomCode, opponentSeatId)) return;
  if (seatHasLiveSocket(io, normalizeRoomCode(roomCode), opponentSeatId)) return;
  onActivePlayerSocketDisconnect(roomCode, opponentSeatId, io, broadcast);
}

async function handleDisconnectGraceExpired(
  roomCode: string,
  disconnectedPlayerSeatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
  durabilityRetryCount: number,
  token: number,
): Promise<void> {
  const code = normalizeRoomCode(roomCode);
  // The entry stays in the map for the whole handler so a rejoin/clear/reschedule invalidates `token`.
  // `valid()` is re-checked after every await and before every side effect.
  const valid = (): boolean =>
    graceWindowOpen(code, disconnectedPlayerSeatId, token) &&
    !seatHasLiveSocket(io, code, disconnectedPlayerSeatId);
  if (!isCurrentGrace(code, disconnectedPlayerSeatId, token)) return;
  try {
    const room = getRoom(code);
    if (!room.state || room.state.gameOver || room.abandonedAt) {
      releaseGraceIfCurrent(code, disconnectedPlayerSeatId, token);
      return;
    }
    if (!valid()) {
      releaseGraceIfCurrent(code, disconnectedPlayerSeatId, token);
      return;
    }

    const currentId = room.state.playerIds[room.state.currentPlayerIndex];
    const onTurn = currentId === disconnectedPlayerSeatId && !room.state.handOver;
    if (!onTurn) {
      // Off turn (or between hands): nothing to auto-act, but the final phase must still be armed.
      armFinalGrace(room, code, disconnectedPlayerSeatId, io, broadcast, token);
      return;
    }

    const durabilityDecision = evaluateRoomDurabilityOperation(room, 'gameplay_action');
    if (!durabilityDecision.allowed) {
      handleDurabilityStall(
        code,
        disconnectedPlayerSeatId,
        io,
        broadcast,
        durabilityRetryCount,
        durabilityDecision.error === 'room_degraded' ? 'room_degraded' : 'room_persistence_failed',
        { phase: 'pre_act', reason: durabilityDecision.reason },
      );
      return;
    }

    const legalMoves = getLegalMoves(room.state, disconnectedPlayerSeatId);
    const canPass = legalMoves.some((move) => move.type === 'pass');
    const canDrawNow = canDraw(room.state, disconnectedPlayerSeatId);

    const snapshot: RoomGameplaySnapshot | null = captureRoomGameplaySnapshot(room);
    if (!snapshot) return;

    // act() takes the room gameplay lock itself, so it cannot be nested in one here; the reconnect check below
    // (after act and after flush) is what keeps a mid-await rejoin from earning a strike or an event.
    if (canPass) {
      await act(code, disconnectedPlayerSeatId, { type: 'PASS' }, io, broadcast);
    } else if (canDrawNow) {
      await act(code, disconnectedPlayerSeatId, { type: 'DRAW' }, io, broadcast);
    } else {
      log.warn(
        {
          roomCode: code,
          disconnectedPlayerSeatId,
          legalMoveTypes: legalMoves.map((m) => m.type),
        },
        'no legal auto-action for disconnected turn',
      );
      armFinalGrace(room, code, disconnectedPlayerSeatId, io, broadcast, token);
      return;
    }

    await flushScheduledLiveRoomPersistence(code);
    const durability = getLiveRoomDurabilityState(room);
    const committed = isLiveRoomDurablyRecoverable(room);
    if (!committed) {
      rollbackRoomGameplayCommit(room, snapshot);
      if (!valid()) return;
      handleDurabilityStall(
        code,
        disconnectedPlayerSeatId,
        io,
        broadcast,
        durabilityRetryCount,
        durability.status === 'degraded' ? 'room_degraded' : 'room_persistence_failed',
        {
          phase: 'post_flush',
          durabilityStatus: durability.status,
          sequence: room.state?.sequence ?? null,
        },
      );
      return;
    }

    // Reconnected (or superseded) while act/flush were in flight: the move is already committed, so it MUST still be broadcast
    // (act() never broadcasts; this is what shows the opponent the pass/draw and lets a game-ending auto-act be finalized).
    // It is not a strike, no timeout is announced and no final window is armed.
    if (!valid()) {
      if (!room.abandonedAt) {
        try {
          broadcast(code);
        } catch (notifyError) {
          log.error({ err: notifyError, roomCode: code, disconnectedPlayerSeatId }, 'post-auto-act broadcast failed');
        }
      }
      return;
    }

    if (!room.disconnectExpiries) {
      room.disconnectExpiries = {};
    }
    room.disconnectExpiries[disconnectedPlayerSeatId] =
      (room.disconnectExpiries[disconnectedPlayerSeatId] || 0) + 1;

    // The move is committed: arm the final phase first, and never let a notification failure re-enter the durability-stall path.
    armFinalGrace(room, code, disconnectedPlayerSeatId, io, broadcast, token);
    try {
      io.to(code).emit('player:reconnect_timeout', { playerId: disconnectedPlayerSeatId });
      broadcast(code);
    } catch (notifyError) {
      log.error({ err: notifyError, roomCode: code, disconnectedPlayerSeatId }, 'post-auto-act notify failed');
    }
  } catch (error) {
    log.error({ err: error, roomCode: code, disconnectedPlayerSeatId }, 'grace expiry failed');
    if (!valid()) return;
    try {
      handleDurabilityStall(
        code,
        disconnectedPlayerSeatId,
        io,
        broadcast,
        durabilityRetryCount,
        'room_persistence_failed',
        {
          phase: 'exception',
          error: error instanceof Error ? error.message : String(error),
        },
      );
    } catch (stallError) {
      log.error(
        { err: stallError, roomCode: code, disconnectedPlayerSeatId },
        'disconnect stall emit failed after grace expiry error',
      );
    }
  }
}

/**
 * After the initial phase ends for an ordinary room, arm the final phase (replacing the initial entry). No-op (entry released)
 * for tournament rooms, finished rooms, or when the token went stale / the seat is back.
 */
function armFinalGrace(
  room: ReturnType<typeof getRoom>,
  code: string,
  seatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
  token: number,
): void {
  if (!isCurrentGrace(code, seatId, token) || seatHasLiveSocket(io, code, seatId)) {
    releaseGraceIfCurrent(code, seatId, token);
    return;
  }
  if (isAnyTournamentRoom(room) || room.abandonedAt || room.state?.gameOver) {
    releaseGraceIfCurrent(code, seatId, token);
    return;
  }
  scheduleDisconnectGraceTimer(code, seatId, io, broadcast, DISCONNECT_FINAL_GRACE_MS, 0, 'final');
}

/** Escalating backoff for a final-phase forfeit that threw (e.g. rating cutover quiesced): 10s, 30s, then 60s, ~10 minutes total. */
const FINAL_ERROR_BACKOFF_MS = [10_000, 30_000];
const FINAL_ERROR_BACKOFF_STEADY_MS = 60_000;
export const DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS = 11;
export function disconnectFinalErrorBackoffMs(attempt: number): number {
  return FINAL_ERROR_BACKOFF_MS[attempt] ?? FINAL_ERROR_BACKOFF_STEADY_MS;
}

async function handleFinalGraceExpired(
  roomCode: string,
  absentSeatId: string,
  io: Server,
  broadcast: (roomCode: string) => void,
  token: number,
  counters: FinalCounters,
): Promise<void> {
  const code = normalizeRoomCode(roomCode);
  if (!isCurrentGrace(code, absentSeatId, token)) return;
  let refused = false;
  let attachPending = false;
  let presenceDeferred = false;
  try {
    await withRoomGameplayLock(code, async () => {
      // Re-validate inside the lock: a rejoin/clear/duplicate invocation while we waited for it makes this a no-op.
      if (!isCurrentGrace(code, absentSeatId, token)) return;
      const room = getRoom(code);
      const entry = graceTimersByRoomSeat.get(graceKey(code, absentSeatId));
      // The entry is kept (not deleted) until the forfeit settles, so a rejoin during the apply invalidates the token the guard checks.
      const giveUp = () => releaseGraceIfCurrent(code, absentSeatId, token);
      if (entry && entry.matchId !== (room.matchId ?? null)) return giveUp();
      if (isAnyTournamentRoom(room)) return giveUp();
      if (room.abandonedAt || !room.state) return giveUp();
      if (room.state.gameOver) {
        // gameOver is set in memory BEFORE a winning act's flush completes; if that flush fails the commit is rolled back and the game
        // resumes. With no terminal claim held it may still be reversed, so look again (bounded by the re-check cap) instead of giving up.
        if (!getTerminalOutcomeClaim(room) && counters.rechecks < DISCONNECT_DURABILITY_MAX_RETRIES) {
          giveUp();
          refused = true;
          return;
        }
        return giveUp();
      }
      if (room.players.length !== 2 || !room.players.includes(absentSeatId)) return giveUp();
      if (seatHasConnectedSocket(io, code, absentSeatId)) return giveUp();
      if (seatAttachInFlight(code, absentSeatId)) {
        // Its new socket is attaching right now (roster not yet migrated): do not forfeit, look again shortly.
        attachPending = true;
        return;
      }
      const opponentSeatId = room.players.find((seatId) => seatId !== absentSeatId);
      // Both players absent: nobody to award the win to, so no forfeit and no timers; the next attach re-arms (onPlayerSocketRejoined).
      if (!opponentSeatId || !seatHasLiveSocket(io, code, opponentSeatId)) return giveUp();

      const { getRoomPlayersWithFallback } = await import('./roomSession');
      const { applyActiveMatchForfeit } = await import('./roomForfeit');

      const rosterCached = getRoomRoster(code);
      const roster =
        rosterCached.length > 0 ? rosterCached : getRoomPlayersWithFallback(code, room.players);
      const abandoningPlayer: RoomPlayer = roster.find((p) => p.id === absentSeatId) ?? {
        id: absentSeatId,
        socketId: '',
        username: 'Opponent',
        userId: null,
      };
      // Authenticated-presence deferral. Honest limit: the client does not retry room:join while its transport is up, so for a
      // stale-token join rejection this only buys time (a token refresh + presence:identify can still happen, but no seat re-attach
      // follows without a client change); it is NOT sufficient on its own. Guests/null userIds are not covered. When the budget is
      // spent the forfeit proceeds below, never an indefinite wait and never a silent give-up.
      const presenceUsed = counters.presence ?? 0;
      const presenceHeld = (): boolean =>
        hasAuthenticatedPresence(io, abandoningPlayer.userId) && presenceUsed < DISCONNECT_PRESENCE_MAX_CHECKS;
      if (presenceHeld()) {
        presenceDeferred = true;
        emitMpAuthorityFunnel('private_disconnect_auto_act_deferred', {
          roomCode: code,
          seatId: absentSeatId,
          failureCode: 'room_persistence_failed',
          extra: {
            phase: 'final_forfeit_deferred_authenticated_presence',
            presenceCheck: presenceUsed + 1,
            maxChecks: DISCONNECT_PRESENCE_MAX_CHECKS,
            retryMs: DISCONNECT_PRESENCE_RECHECK_MS,
          },
        });
        return;
      }

      const mockSocket = {
        id: abandoningPlayer.socketId || '',
        data: {
          userId: abandoningPlayer.userId,
          username: abandoningPlayer.username,
        },
      } as unknown as Socket;

      // Called synchronously by the forfeit just before it claims the terminal outcome / latches abandonedAt, i.e. AFTER its own
      // awaits (rating-cutover fence): a reattach in that window cancels the forfeit (false => null, no claim, no latch).
      const guard = (): boolean => {
        if (!isCurrentGrace(code, absentSeatId, token)) return false;
        const fresh = getRoom(code);
        return (
          !fresh.abandonedAt &&
          !fresh.state?.gameOver &&
          !seatHasLiveSocket(io, code, absentSeatId) &&
          seatHasLiveSocket(io, code, opponentSeatId) &&
          // an account socket that identified during the cutover-fence await cancels the forfeit (budget permitting)
          !presenceHeld()
        );
      };

      const outcome = await applyActiveMatchForfeit(io, mockSocket, code, abandoningPlayer, 'disconnect_timeout', guard);
      releaseGraceIfCurrent(code, absentSeatId, token);
      // null = another terminal path owns the match, the guard cancelled it, or this process was fenced out: stop (no strike).
      if (outcome === null) refused = true;
      // No broadcast here: the forfeit emits room:match_abandoned itself and nothing may follow it.
    });
    if (attachPending) {
      if (isCurrentGrace(code, absentSeatId, token)) {
        if (counters.rechecks < DISCONNECT_DURABILITY_MAX_RETRIES) {
          scheduleDisconnectGraceTimer(
            code, absentSeatId, io, broadcast, DISCONNECT_FINAL_RECHECK_MS, 0, 'final',
            { ...counters, rechecks: counters.rechecks + 1 },
          );
        } else if (counters.errors < DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS) {
          // Re-checks exhausted while the marker is still held: fall through to the ordinary error backoff (the marker's TTL
          // guarantees it eventually lapses), never drop the seat unforfeited.
          scheduleDisconnectGraceTimer(
            code, absentSeatId, io, broadcast, disconnectFinalErrorBackoffMs(counters.errors), 0, 'final',
            { ...counters, errors: counters.errors + 1 },
          );
        } else {
          releaseGraceIfCurrent(code, absentSeatId, token);
        }
      }
    }
    if (presenceDeferred && isCurrentGrace(code, absentSeatId, token)) {
      scheduleDisconnectGraceTimer(
        code, absentSeatId, io, broadcast, DISCONNECT_PRESENCE_RECHECK_MS, 0, 'final',
        { ...counters, presence: (counters.presence ?? 0) + 1 },
      );
    }
    if (refused) {
      // One edge: a winning act is mid-flush (gameOver true in memory, NO terminal claim yet) and its flush later fails and rolls
      // back, resuming the game. So whenever no claim is held (and not abandoned) keep guarding the absent seat with a short bounded
      // re-check regardless of gameOver; the re-check re-reads fresh state and stops on a held claim / abandonedAt, and gives up when
      // gameOver persists past the cap.
      const room = getRoom(code);
      const opponentSeatId = room.players.find((seatId) => seatId !== absentSeatId);
      if (
        !getTerminalOutcomeClaim(room) &&
        !room.abandonedAt &&
        counters.rechecks < DISCONNECT_DURABILITY_MAX_RETRIES &&
        !graceTimersByRoomSeat.has(graceKey(code, absentSeatId)) &&
        !seatHasLiveSocket(io, code, absentSeatId) &&
        opponentSeatId &&
        seatHasLiveSocket(io, code, opponentSeatId)
      ) {
        scheduleDisconnectGraceTimer(
          code, absentSeatId, io, broadcast, DISCONNECT_FINAL_RECHECK_MS, 0, 'final',
          { ...counters, rechecks: counters.rechecks + 1 },
        );
      }
    }
  } catch (error) {
    log.error({ err: error, roomCode: code, absentSeatId }, 'final grace forfeit failed');
    // Transient failure (rating cutover quiesced, persistence): retry with escalating backoff unless the seat came back,
    // the match ended, or something else re-armed the seat meanwhile.
    const mine = isCurrentGrace(code, absentSeatId, token);
    const unclaimed = !graceTimersByRoomSeat.has(graceKey(code, absentSeatId));
    let matchLive = false;
    try {
      const room = getRoom(code);
      matchLive = Boolean(room.state) && !room.state?.gameOver && !room.abandonedAt;
    } catch {
      matchLive = false;
    }
    if (!(mine || unclaimed) || !matchLive || seatHasLiveSocket(io, code, absentSeatId)) {
      releaseGraceIfCurrent(code, absentSeatId, token);
      return;
    }
    if (counters.errors >= DISCONNECT_FINAL_ERROR_MAX_ATTEMPTS) {
      // Gave up: leave NO entry so the next attach (onPlayerSocketRejoined re-arms absent seats without an entry) starts a fresh window.
      releaseGraceIfCurrent(code, absentSeatId, token);
      emitMpAuthorityFunnel('private_disconnect_auto_act_paused', {
        roomCode: code,
        seatId: absentSeatId,
        failureCode: 'room_persistence_failed',
        extra: {
          phase: 'final_forfeit_gave_up',
          attempts: counters.errors,
          quiesced: isRatingCutoverQuiescedError(error),
          error: error instanceof Error ? error.message : String(error),
        },
      });
      return;
    }
    scheduleDisconnectGraceTimer(
      code, absentSeatId, io, broadcast, disconnectFinalErrorBackoffMs(counters.errors), 0, 'final',
      { ...counters, errors: counters.errors + 1 },
    );
  }
}
