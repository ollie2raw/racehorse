import type { Server, Socket } from 'socket.io';
import { childLogger } from '../logger';
import { peekRoom, type Room } from '../rooms';
import { roomKind } from './roomKind';
import { withRoomGameplayLock } from './roomGameplayLock';
import { accountIdOrNull } from './terminalCompletion';
import { isSeatConnected } from './disconnectGrace';
import { cancelProcessTimeout, processTimeout } from '../platform/processLifecycle';

const log = childLogger('mp:idle-forfeit');

/**
 * Idle forfeit for rated Quick Match. A player who is CONNECTED but makes no move on their own turn is warned at
 * IDLE_WARN_MS and forfeits at IDLE_FORFEIT_MS. The server clock is authoritative: the client only shows the warning.
 *
 * Reuse, not new machinery: the same one-decision-per-room arm/re-arm pattern, tokens and gameplay-lock re-check as
 * tournamentTurnClock.ts, and the same forfeit path (`applyActiveMatchForfeit`, reason `missed_turns`, a standard rated loss
 * with the stale-writer guard). Nothing plays a move for the idle player.
 *
 * Armed only for: a `matchmaking` room, a game in progress (not pre-game draw, hand over, game over or abandoned), two human
 * seats that are both real accounts (so the game is rated), and the seat to move having a live socket. A disconnected seat is
 * the disconnect grace's job, so this clock never runs for it. Each arm is keyed to the decision (match, hand, state
 * sequence, seat): any move changes the key and restarts the clock; a reconnect restarts it explicitly; re-arming for the same
 * key is a no-op (so repeated broadcasts never duplicate a warning or a timer). Never armed for bots, ghosts, guests, private
 * rooms or tournaments.
 */
export const IDLE_WARN_MS = 120_000;
export const IDLE_FORFEIT_MS = 180_000;
/** A forfeit the room could not apply yet (live-session ownership unproven, database down) is retried a few times. */
const FORFEIT_RETRY_MS = 30_000;
const FORFEIT_MAX_RETRIES = 3;

type Timings = { warnMs: number; forfeitMs: number; retryMs: number };
let timings: Timings = { warnMs: IDLE_WARN_MS, forfeitMs: IDLE_FORFEIT_MS, retryMs: FORFEIT_RETRY_MS };

type RosterEntry = { id: string; socketId: string; username: string; userId: string | null };
type Deps = { io: Server; getRoster: (roomCode: string) => RosterEntry[] };
let deps: Deps | null = null;

type Entry = {
  token: number;
  roomCode: string;
  seatId: string;
  turnKey: string;
  warnTimer: ReturnType<typeof processTimeout> | null;
  forfeitTimer: ReturnType<typeof processTimeout> | null;
  retries: number;
};

const entriesByRoom = new Map<string, Entry>();
let nextToken = 1;

/** Called once from initRoomSession. */
export function configureIdleForfeitClock(next: Deps): void {
  deps = next;
}

const isHumanSeat = (seatId: string): boolean => !seatId.startsWith('bot:') && !seatId.startsWith('ghost:');

/**
 * Kill switch: on unless IDLE_FORFEIT_ENABLED is exactly "false" (read on every call, so changing it and restarting, or the
 * next turn, takes effect; a turn already being timed stops at its next check). Off means nothing is warned or forfeited.
 */
export function isIdleForfeitEnabled(): boolean {
  return process.env.IDLE_FORFEIT_ENABLED !== 'false';
}

/** True only for a rated Quick Match: matchmaking room, two human seats, both real accounts. */
export function isIdleForfeitRoom(room: Room | undefined, roster: RosterEntry[]): room is Room {
  if (!room || roomKind(room) !== 'matchmaking' || room.players.length !== 2) return false;
  return room.players.every((seatId) => {
    if (!isHumanSeat(seatId)) return false;
    const seat = roster.find((p) => p.id === seatId);
    return Boolean(seat && accountIdOrNull(seat.userId));
  });
}

function turnKeyOf(room: Room, seatId: string): string {
  const s = room.state!;
  return `${room.matchId}|${s.handNumber}|${s.sequence}|${seatId}`;
}

/** The human decision this room is waiting on, if the idle clock should time it. */
function awaitedSeat(room: Room | undefined, roomCode: string): { seatId: string; turnKey: string } | null {
  if (!deps || !isIdleForfeitEnabled()) return null;
  if (!isIdleForfeitRoom(room, deps.getRoster(roomCode))) return null;
  const state = room.state;
  if (!state || state.gameOver || state.handOver || room.preGameDraw || room.abandonedAt) return null;
  const seatId = state.playerIds[state.currentPlayerIndex];
  if (!seatId || !isHumanSeat(seatId)) return null;
  if (!isSeatConnected(deps.io, roomCode, seatId)) return null;
  return { seatId, turnKey: turnKeyOf(room, seatId) };
}

function clearEntry(entry: Entry): void {
  if (entry.warnTimer) cancelProcessTimeout(entry.warnTimer);
  if (entry.forfeitTimer) cancelProcessTimeout(entry.forfeitTimer);
  if (entriesByRoom.get(entry.roomCode) === entry) entriesByRoom.delete(entry.roomCode);
}

/** Bring the room's clock in line with its state: arm, re-arm, or clear. Idempotent per decision. */
export function syncIdleForfeitClock(roomCode: string): void {
  const code = roomCode.trim().toUpperCase();
  const awaited = awaitedSeat(peekRoom(code), code);
  const existing = entriesByRoom.get(code);
  if (existing && awaited && existing.turnKey === awaited.turnKey) return;
  if (existing) clearEntry(existing);
  if (!awaited) return;
  const entry: Entry = {
    token: nextToken++,
    roomCode: code,
    seatId: awaited.seatId,
    turnKey: awaited.turnKey,
    warnTimer: null,
    forfeitTimer: null,
    retries: 0,
  };
  // Process timers: not started once the server is closing, cancelled when it starts to close, and the work they run is
  // tracked so a shutdown drain waits for a forfeit that is already in flight (server replacement must not manufacture forfeits).
  entry.warnTimer = processTimeout('idle-forfeit-warn', () => onWarn(code, entry.token), timings.warnMs);
  entry.forfeitTimer = processTimeout('idle-forfeit', () => onForfeit(code, entry.token), timings.forfeitMs);
  entriesByRoom.set(code, entry);
}

/**
 * A seat (re)attached. If it is the seat being timed, its clock restarts from now. Another seat attaching (the opponent's flaky
 * connection) never touches it, so an opponent cannot keep restarting someone else's clock.
 */
export function resetIdleForfeitClock(roomCode: string, seatId: string): void {
  const code = roomCode.trim().toUpperCase();
  const existing = entriesByRoom.get(code);
  if (existing && existing.seatId === seatId) clearEntry(existing);
  syncIdleForfeitClock(code);
}

/** Stop timing this room (match finished, room latched or removed). */
export function disarmIdleForfeitClock(roomCode: string): void {
  const existing = entriesByRoom.get(roomCode.trim().toUpperCase());
  if (existing) clearEntry(existing);
}

/** Still the decision this timer was armed for? (Same entry, same room object, same turn, still eligible.) */
function stillCurrent(roomCode: string, token: number): { entry: Entry; room: Room } | null {
  const entry = entriesByRoom.get(roomCode);
  if (!entry || entry.token !== token) return null;
  const room = peekRoom(roomCode);
  const awaited = awaitedSeat(room, roomCode);
  if (!room || !awaited || awaited.turnKey !== entry.turnKey) {
    clearEntry(entry);
    return null;
  }
  return { entry, room };
}

async function onWarn(roomCode: string, token: number): Promise<void> {
  const current = stillCurrent(roomCode, token);
  if (!current || !deps) return;
  current.entry.warnTimer = null;
  deps.io.to(roomCode).emit('idle:warning', {
    roomCode,
    playerId: current.entry.seatId,
    forfeitInMs: Math.max(0, timings.forfeitMs - timings.warnMs),
    deadlineAt: new Date(Date.now() + Math.max(0, timings.forfeitMs - timings.warnMs)).toISOString(),
  });
  log.info({ roomCode, seatId: current.entry.seatId }, 'idle warning sent');
}

async function onForfeit(roomCode: string, token: number): Promise<void> {
  const current = stillCurrent(roomCode, token);
  if (!current || !deps) return;
  const { entry, room } = current;
  entry.forfeitTimer = null;
  const { getRoomRoster, getRoomPlayersWithFallback, broadcastStateUpdate, requireIo } = await import('./roomSession');
  const { applyActiveMatchForfeit } = await import('./roomForfeit');
  const rosterCached = getRoomRoster(roomCode);
  const roster = rosterCached.length > 0 ? rosterCached : getRoomPlayersWithFallback(roomCode, room.players);
  const player = roster.find((p) => p.id === entry.seatId) ?? { id: entry.seatId, socketId: '', username: 'Player', userId: null };
  // Same shape the disconnect-timeout and tournament forfeits use.
  const actingSocket = { id: player.socketId || '', data: { userId: player.userId, username: player.username } } as unknown as Socket;

  // Decide and start the forfeit inside the gameplay lock: a move queued ahead of us wins, and once started the forfeit's
  // synchronous prefix claims the match, which refuses any later action.
  let forfeit: Promise<unknown> | null = null;
  await withRoomGameplayLock(roomCode, async () => {
    if (!stillCurrent(roomCode, token) || peekRoom(roomCode) !== room) return;
    clearEntry(entry);
    // The guard is re-checked at the terminal claim, after any await inside the forfeit (the rating-cutover fence), so a move
    // that was queued behind this lock cannot be followed by a forfeit of the player who made it.
    const sameTurn = () => peekRoom(roomCode) === room && awaitedSeat(room, roomCode)?.turnKey === entry.turnKey;
    forfeit = applyActiveMatchForfeit(requireIo(), actingSocket, roomCode, player, 'missed_turns', sameTurn);
  });
  if (!forfeit) {
    log.info({ roomCode, seatId: entry.seatId }, 'idle forfeit superseded before it started; no forfeit');
    return;
  }
  log.info({ roomCode, seatId: entry.seatId }, 'idle forfeit: no move in time');
  try {
    await forfeit;
  } catch (err) {
    // Not applied (live-session ownership unproven, store down): the room was put back as it was. Try again a few times.
    log.warn({ err, roomCode, seatId: entry.seatId, retries: entry.retries }, 'idle forfeit could not be applied');
    if (entry.retries < FORFEIT_MAX_RETRIES && peekRoom(roomCode) === room && !room.abandonedAt) {
      const retry: Entry = { ...entry, token: nextToken++, retries: entry.retries + 1, warnTimer: null, forfeitTimer: null };
      retry.forfeitTimer = processTimeout('idle-forfeit-retry', () => onForfeit(roomCode, retry.token), timings.retryMs);
      const stale = entriesByRoom.get(roomCode);
      if (stale && stale !== entry) clearEntry(stale);
      entriesByRoom.set(roomCode, retry);
    }
    return;
  }
  if (peekRoom(roomCode)?.state) broadcastStateUpdate(roomCode);
}

/** Test-only: shorter timings. */
export function setIdleForfeitTimingsForTests(next: Partial<Timings> | null): void {
  timings = next ? { ...timings, ...next } : { warnMs: IDLE_WARN_MS, forfeitMs: IDLE_FORFEIT_MS, retryMs: FORFEIT_RETRY_MS };
}

/** Test-only. */
export function resetIdleForfeitClockForTests(): void {
  for (const entry of entriesByRoom.values()) {
    if (entry.warnTimer) cancelProcessTimeout(entry.warnTimer);
    if (entry.forfeitTimer) cancelProcessTimeout(entry.forfeitTimer);
  }
  entriesByRoom.clear();
  timings = { warnMs: IDLE_WARN_MS, forfeitMs: IDLE_FORFEIT_MS, retryMs: FORFEIT_RETRY_MS };
}
