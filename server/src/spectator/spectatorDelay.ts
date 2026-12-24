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
/** Pending delayed frames kept per spectator socket; past it the oldest-scheduled keep their place and new ones are skipped (the next update carries the full state). */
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

type SpectatorSocketLike = { emit: (event: string, payload: unknown) => unknown; connected?: boolean; data?: Record<string, unknown> };

/**
 * Emits at once for an unrated room, or after the delay for a rated one. The payload must already be spectator-masked.
 * Only a socket that joined through room:spectate (`data.isSpectator === true`) is ever delayed: a player whose seat is not mapped yet is never held back.
 */
export function emitToSpectatorSocket(socket: SpectatorSocketLike, event: string, payload: unknown, room: Parameters<typeof isRatedSpectatorRoom>[0]): void {
  const delay = socket.data?.isSpectator === true && isRatedSpectatorRoom(room) ? spectatorDelayMs() : 0;
  if (delay <= 0) {
    socket.emit(event, payload);
    return;
  }
  const data = (socket.data ??= {});
  const pending = typeof data.spectatorPendingFrames === 'number' ? data.spectatorPendingFrames : 0;
  if (pending >= MAX_PENDING_FRAMES_PER_SOCKET) return;
  data.spectatorPendingFrames = pending + 1;
  const timer = setTimeout(() => {
    data.spectatorPendingFrames = Math.max(0, (typeof data.spectatorPendingFrames === 'number' ? data.spectatorPendingFrames : 1) - 1);
    if (socket.connected !== false) socket.emit(event, payload);
  }, delay);
  (timer as { unref?: () => void }).unref?.();
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A verified account id is a UUID; client-claimed legacy ids are not. */
export const isVerifiedAccountId = (value: unknown): value is string => typeof value === 'string' && UUID_RE.test(value);

export type VerifiedMode = 'off' | 'observe' | 'enforce';
function modeFrom(raw: string | undefined, fallback: VerifiedMode): VerifiedMode {
  const v = (raw ?? '').trim().toLowerCase();
  return v === 'off' || v === 'observe' || v === 'enforce' ? v : fallback;
}
/** room:spectate: default enforce (the client already sends its token). */
export const spectateRoomVerifiedMode = (): VerifiedMode => modeFrom(process.env.SPECTATE_ROOM_VERIFIED_MODE, 'enforce');
/** spectator:join: default observe (the Live Now screen does not send identity yet). */
export const spectatorFeedVerifiedMode = (): VerifiedMode => modeFrom(process.env.SPECTATOR_FEED_VERIFIED_MODE, 'observe');
