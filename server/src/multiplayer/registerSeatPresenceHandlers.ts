import type { Server, Socket } from 'socket.io';
import { getRoom } from '../rooms';
import {
  clearSeatSocketAway,
  hasActiveDisconnectGraceForSeat,
  isSeatSocketAway,
  markSeatSocketAway,
  onActivePlayerSocketDisconnect,
  onPlayerSocketRejoined,
} from './disconnectGrace';
import { broadcastStateUpdate, getSeatIdForSocket, type AckFn } from './roomSession';

/**
 * A player who leaves the match screen in-app keeps their socket (and seat) but is no longer looking at the game.
 * `room:seat_away` makes the server treat that seat exactly like a disconnect: the same 30s + 120s grace, announced to the
 * opponent with the existing `player:disconnected` event. `room:seat_present` (or a rejoin) cancels it. A refresh or a closed
 * tab never sends either: the socket drops and the normal disconnect path runs. Both are idempotent and change no rule,
 * score, rating or timer length.
 */
export function registerSeatPresenceHandlers(io: Server, socket: Socket): void {
  const resolve = (roomCode: unknown): { code: string; seatId: string } | { error: string } => {
    const code = typeof roomCode === 'string' ? roomCode.trim().toUpperCase() : '';
    if (!code) return { error: 'missing_code' };
    const seatId = getSeatIdForSocket(code, socket.id);
    if (!seatId) return { error: 'not_seated' };
    return { code, seatId };
  };

  socket.on('room:seat_away', (roomCode: unknown, cb?: AckFn) => {
    const target = resolve(roomCode);
    if ('error' in target) { cb?.({ ok: false, error: target.error }); return; }
    const { code, seatId } = target;
    try {
      const room = getRoom(code);
      if (!room.state || room.state.gameOver || room.state.handOver || room.abandonedAt || !room.players.includes(seatId)) {
        cb?.({ ok: false, error: 'not_in_match' });
        return;
      }
    } catch {
      cb?.({ ok: false, error: 'room_not_found' });
      return;
    }
    if (!isSeatSocketAway(socket.id)) {
      markSeatSocketAway(socket.id);
      if (!hasActiveDisconnectGraceForSeat(code, seatId)) {
        onActivePlayerSocketDisconnect(code, seatId, io, (c) => broadcastStateUpdate(c));
      }
    }
    cb?.({ ok: true, roomCode: code });
  });

  socket.on('room:seat_present', (roomCode: unknown, cb?: AckFn) => {
    const target = resolve(roomCode);
    if ('error' in target) { cb?.({ ok: false, error: target.error }); return; }
    const { code, seatId } = target;
    if (clearSeatSocketAway(socket.id)) {
      onPlayerSocketRejoined(code, io, seatId, (c) => broadcastStateUpdate(c));
    }
    cb?.({ ok: true, roomCode: code });
  });
}
