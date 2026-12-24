import type { Room } from '../rooms';
import { roomKind } from '../multiplayer/roomKind';

/**
 * Rated-game spectating (Tier C, L5 item B).
 *
 * A spectator of a rated room sees the game a fixed time behind, so what they see can not help a player in that game. The delay applies
 * to every room that is not private (matchmaking, scheduled tournament, legacy league); a private room that opted in to spectators is
 * between friends and is not delayed. SPECTATOR_RATED_DELAY_MS: default 60000, clamped to 0..600000, 0 turns the delay off (the rollback).
 */
export const DEFAULT_SPECTATOR_DELAY_MS = 60_000;
export const MAX_SPECTATOR_DELAY_MS = 600_000;
/** Pending delayed frames kept per spectator socket; past it the oldest non-final pending frame is dropped, so the newest frame and a finished game are never lost. */
const MAX_PENDING_FRAMES_PER_SOCKET = 200;

export function spectatorDelayMs(): number {
  const raw = process.env.SPECTATOR_RATED_DELAY_MS?.trim();
  if (!raw) return DEFAULT_SPECTATOR_DELAY_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) return DEFAULT_SPECTATOR_DELAY_MS;
  return Math.min(Math.floor(value), MAX_SPECTATOR_DELAY_MS);
}

export function isRatedSpectatorRoom(room: Pick<Room, 'config'> & Partial<Pick<Room, 'matchmakingMatchId' | 'scheduledTournamentMatchId'>>): boolean {
  return roomKind(room as Room) !== 'private';
}

type SpectatorSocketLike = { emit: (event: string, payload: unknown) => unknown; connected?: boolean; rooms?: Set<string>; data?: Record<string, unknown> };
type RoomLike = Parameters<typeof isRatedSpectatorRoom>[0] & { code?: string };
type PendingFrame = { timer: ReturnType<typeof setTimeout>; final: boolean };
type PendingState = { gen: number; frames: PendingFrame[] };

/** Starts a new spectating session on this socket; frames scheduled under an older one are dropped when they fire. */
export function beginSpectating(socket: { data?: Record<string, unknown> }, roomCode: string): void {
  const data = (socket.data ??= {});
  cancelSpectatorFrames(socket);
  data.spectateGen = (typeof data.spectateGen === 'number' ? data.spectateGen : 0) + 1;
  data.spectateRoom = roomCode;
  data.isSpectator = true;
}

/** Called when a socket leaves, switches rooms or sits down as a player: pending delayed frames are cancelled and the spectator marks cleared. */
export function endSpectating(socket: { data?: Record<string, unknown> }): void {
  const data = socket.data;
  if (!data) return;
  cancelSpectatorFrames(socket);
  data.spectateGen = (typeof data.spectateGen === 'number' ? data.spectateGen : 0) + 1;
  data.isSpectator = false;
  data.spectateRoom = undefined;
}

function cancelSpectatorFrames(socket: { data?: Record<string, unknown> }): void {
  const pending = socket.data?.spectatorPending as PendingState | undefined;
  if (pending) for (const f of pending.frames) clearTimeout(f.timer);
  if (socket.data) socket.data.spectatorPending = undefined;
}

const isFinalFrame = (payload: unknown): boolean => Boolean((payload as { state?: { gameOver?: boolean } } | null)?.state?.gameOver);

/**
 * Emits at once for an unrated room, or after the delay for a rated one. The payload must already be spectator-masked.
 * Only a socket that joined through room:spectate (`data.isSpectator === true`) is ever delayed: a player whose seat is not mapped yet is never held back.
 * A delayed frame is dropped when it fires if the socket has since left that room, switched rooms, or started a new spectating session.
 * At the per-socket cap the OLDEST non-final pending frame is dropped, so the newest frame and a finished game are never lost.
 */
export function emitToSpectatorSocket(socket: SpectatorSocketLike, event: string, payload: unknown, room: RoomLike): void {
  const delay = socket.data?.isSpectator === true && isRatedSpectatorRoom(room) ? spectatorDelayMs() : 0;
  if (delay <= 0) {
    socket.emit(event, payload);
    return;
  }
  scheduleSpectatorFrame(socket, event, payload, room, delay);
}

function scheduleSpectatorFrame(socket: SpectatorSocketLike, event: string, payload: unknown, room: RoomLike, delayMs: number): void {
  const data = (socket.data ??= {});
  const gen = typeof data.spectateGen === 'number' ? data.spectateGen : 0;
  let pending = data.spectatorPending as PendingState | undefined;
  if (!pending || pending.gen !== gen) {
    pending = { gen, frames: [] };
    data.spectatorPending = pending;
  }
  if (pending.frames.length >= MAX_PENDING_FRAMES_PER_SOCKET) {
    const idx = pending.frames.findIndex((f) => !f.final);
    const [dropped] = pending.frames.splice(idx === -1 ? 0 : idx, 1);
    clearTimeout(dropped.timer);
  }
  const frame: PendingFrame = { final: isFinalFrame(payload), timer: undefined as never };
  const state = pending;
  frame.timer = setTimeout(() => {
    const at = state.frames.indexOf(frame);
    if (at >= 0) state.frames.splice(at, 1);
    if (socket.connected === false) return;
    if ((typeof data.spectateGen === 'number' ? data.spectateGen : 0) !== gen || data.isSpectator !== true) return;
    if (room.code && socket.rooms && !socket.rooms.has(room.code)) return;
    socket.emit(event, payload);
  }, Math.max(0, delayMs));
  (frame.timer as { unref?: () => void }).unref?.();
  pending.frames.push(frame);
}

/**
 * Past spectator frames per rated room, so a spectator who joins is shown the newest frame that is at least the delay old
 * (or the earliest frame while the game is younger than the delay) instead of an empty board.
 */
const FRAMES_PER_ROOM = 40;
const MAX_FRAME_ROOMS = 200;
const FRAME_ROOM_TTL_MS = 6 * 60 * 60_000;
type Frame = { at: number; matchId: string; payload: unknown };
const frameRing = new Map<string, Frame[]>();

export function recordSpectatorFrame(roomCode: string, payload: unknown, room: RoomLike & { matchId?: string }, now = Date.now()): void {
  if (!isRatedSpectatorRoom(room) || spectatorDelayMs() <= 0) return;
  let ring = frameRing.get(roomCode);
  if (!ring) {
    if (frameRing.size >= MAX_FRAME_ROOMS) {
      for (const [code, frames] of frameRing) if (now - (frames.length > 0 ? frames[frames.length - 1].at : 0) > FRAME_ROOM_TTL_MS) frameRing.delete(code);
      if (frameRing.size >= MAX_FRAME_ROOMS) frameRing.delete(frameRing.keys().next().value as string);
    }
    ring = [];
    frameRing.set(roomCode, ring);
  }
  // Cloned: the payload shares sub-objects with the live game state, and a stored frame must never change after the fact.
  ring.push({ at: now, matchId: room.matchId ?? '', payload: structuredClone(payload) });
  if (ring.length > FRAMES_PER_ROOM) ring.shift();
}

/**
 * What a joining spectator is sent: the newest recorded frame that is at least the delay old (or the earliest while the game is younger),
 * immediately, plus every later recorded frame scheduled to arrive when it turns the delay old. A finished game's last frame is among them.
 * Returns false when no frame was recorded for this match (the caller falls back to the delayed current state).
 */
export function sendJoinFramesToSpectator(socket: SpectatorSocketLike, roomCode: string, matchId: string | undefined, room: RoomLike, now = Date.now()): boolean {
  const delay = spectatorDelayMs();
  if (delay <= 0) return false;
  const ring = (frameRing.get(roomCode) ?? []).filter((f) => f.matchId === (matchId ?? ''));
  if (ring.length === 0) return false;
  const cutoff = now - delay;
  let current = 0;
  for (let i = ring.length - 1; i >= 0; i -= 1) if (ring[i].at <= cutoff) { current = i; break; }
  socket.emit('state:update', { ...(ring[current].payload as object), legalMoves: [], canDraw: false, matchStarted: true });
  for (let i = current + 1; i < ring.length; i += 1) {
    scheduleSpectatorFrame(socket, 'state:update', { ...(ring[i].payload as object), legalMoves: [], canDraw: false, matchStarted: true }, room, ring[i].at + delay - now);
  }
  return true;
}

/** The frame a joining spectator may see now, or null when none was recorded (kept for tests and callers that only need the immediate frame). */
export function frameForJoiningSpectator(roomCode: string, matchId: string | undefined, now = Date.now()): unknown | null {
  if (spectatorDelayMs() <= 0) return null;
  const ring = (frameRing.get(roomCode) ?? []).filter((f) => f.matchId === (matchId ?? ''));
  if (ring.length === 0) return null;
  const cutoff = now - spectatorDelayMs();
  for (let i = ring.length - 1; i >= 0; i -= 1) if (ring[i].at <= cutoff) return ring[i].payload;
  return ring[0].payload;
}

/** The room is gone: its recorded frames go with it. */
export function clearSpectatorFrames(roomCode: string): void { frameRing.delete(roomCode); }

export function resetSpectatorFramesForTests(): void { frameRing.clear(); }

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A verified account id is a UUID. */
export const isVerifiedAccountId = (value: unknown): value is string => typeof value === 'string' && UUID_RE.test(value);

export type VerifiedMode = 'off' | 'observe' | 'enforce';
function modeFrom(raw: string | undefined, fallback: VerifiedMode): VerifiedMode {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'off' || v === 'observe' || v === 'enforce' ? v : fallback;
}
/** room:spectate: default enforce (the client already sends its token). */
export const spectateRoomVerifiedMode = (): VerifiedMode => modeFrom(process.env.SPECTATE_ROOM_VERIFIED_MODE, 'enforce');
/** spectator:join: default observe. */
export const spectatorFeedVerifiedMode = (): VerifiedMode => modeFrom(process.env.SPECTATOR_FEED_VERIFIED_MODE, 'observe');
