import type { Socket } from 'socket.io';
import { appendRoomEvent } from '../roomEvents';
import { getRoom, getRoomMatchEventMeta, type Room } from '../rooms';
import {
  clearSocketRematchReady,
  getHandCounts,
  getRoomRoster,
  maskStateForRecipient,
  type AckFn,
  type RoomJoinConfig,
  type RoomSessionHandlerDeps,
} from './roomSession';
import { failedRoomLookupLimiter, socketRateLimitKey } from '../rateLimit';
import { authUnavailableAckPayload, isAuthUnavailableError } from './authUnavailableAck';
import { roomKind } from './roomKind';
import { beginSpectating, emitToSpectatorSocket, frameForJoiningSpectator, isRatedSpectatorRoom, isVerifiedAccountId, spectateRoomVerifiedMode } from '../spectator/spectatorDelay';
import { childLogger } from '../logger';

const log = childLogger('spectate');
import type { LeaveExistingSocketRoomsFn } from './registerRoomLifecycleHandlers';

export type RegisterRoomSpectateHandlersParams = {
  handlerDeps: RoomSessionHandlerDeps;
  leaveExistingSocketRooms: LeaveExistingSocketRoomsFn;
};

export function registerRoomSpectateHandlers(
  socket: Socket,
  params: RegisterRoomSpectateHandlersParams,
): void {
  const { handlerDeps, leaveExistingSocketRooms } = params;

  socket.on('room:spectate', async (argCode: unknown, arg2?: unknown, arg3?: unknown) => {
    const cb = (
      typeof arg3 === 'function' ? arg3 : typeof arg2 === 'function' ? arg2 : undefined
    ) as AckFn | undefined;
    const config =
      arg2 && typeof arg2 === 'object' && !Array.isArray(arg2) ? (arg2 as RoomJoinConfig) : {};
    const code = String(argCode ?? '').trim().toUpperCase();
    try {
      const { username, userId } = await handlerDeps.resolveSocketIdentity(config);
      if (!code) return cb?.({ ok: false, error: 'missing_code' });
      // MP-G3: spectating must be authenticated, so every spectator is
      // attributable (the spectator_joined room event records actorUserId).
      if (!userId) return cb?.({ ok: false, error: 'auth_required' });
      clearSocketRematchReady((socket.data?.roomId as string | undefined) ?? undefined, socket.id);
      // S2: spectating is a viewing intent, not a leave. Detach from the old
      // room's broadcasts, but never forfeit a match this socket is mid-playing.
      await leaveExistingSocketRooms({ preserveLiveSeats: true });

      let room: Room | null = null;
      try {
        room = getRoom(code);
      } catch {
        const rateLimitKey = socketRateLimitKey(socket);
        const failedLookupsKey = `failed_lookups:${rateLimitKey}`;
        failedRoomLookupLimiter.increment(failedLookupsKey);
        return cb?.({ ok: false, error: 'not_found' });
      }
      if (room.abandonedAt) {
        return cb?.({ ok: false, error: 'match_abandoned' });
      }

      // MP-G3: room-kind gate. Private rooms are not spectatable without an
      // explicit opt-in — a private room with two logged-in players is a
      // *ranked* game, and the masked spectator view (board + scores + move
      // feed) is enough to assist a player. The intended spectator surfaces are
      // matchmaking (discoverable) and tournament (public bracket) rooms.
      // The failed-room-lookup limiter is deliberately NOT incremented here —
      // the room exists; only genuine misses (the getRoom catch above) feed
      // brute-force detection.
      const kind = roomKind(room);
      const spectatable =
        kind === 'matchmaking' ||
        kind === 'scheduled_tournament' ||
        kind === 'legacy_league' ||
        room.config?.spectatable === true;
      if (!spectatable) {
        return cb?.({ ok: false, error: 'not_spectatable' });
      }

      // L5-B: a rated game is watched by verified accounts only. A client-claimed id (no verified token) is not an identity here.
      if (isRatedSpectatorRoom(room) && !isVerifiedAccountId(userId)) {
        const mode = spectateRoomVerifiedMode();
        if (mode === 'enforce') return cb?.({ ok: false, error: 'auth_required' });
        if (mode === 'observe') log.warn({ event: 'spectate_unverified_would_refuse' }, 'spectate_unverified_would_refuse');
      }

      // Socket room only — DO NOT join the game engine.
      socket.join(code);
      socket.data.roomId = code;
      socket.data.username = username;
      socket.data.userId = userId;
      socket.data.playerId = socket.id;
      beginSpectating(socket, code);

      // Send roster snapshot
      const roster = getRoomRoster(code);
      socket.emit('room:update', { players: roster });

      // Send a spectator-safe snapshot to just this socket.
      if (room.state) {
        const specMasked = maskStateForRecipient(room.state, null);
        // The join snapshot obeys the same delay as every later frame: a rated spectator is shown the newest recorded frame that is at
        // least the delay old (the earliest one while the game is younger), so rejoining never shows a fresher view and never shows an empty board.
        const joinFrame = isRatedSpectatorRoom(room) ? frameForJoiningSpectator(code, room.matchId) : null;
        if (joinFrame) {
          socket.emit('state:update', { ...(joinFrame as object), legalMoves: [], canDraw: false, matchStarted: true });
        } else {
          emitToSpectatorSocket(socket, 'state:update', {
            state: { ...specMasked, handCounts: getHandCounts(room.state) },
            legalMoves: [],
            canDraw: false,
            eventMeta: getRoomMatchEventMeta(code),
            matchStarted: true,
          }, room);
        }
      }

      appendRoomEvent(room, {
        type: 'spectator_joined',
        actorSocketId: socket.id,
        actorUserId: userId,
        payload: {
          username,
        },
      });

      cb?.({
        ok: true,
        roomCode: code,
        players: roster,
        eventMeta: getRoomMatchEventMeta(code),
        matchStarted: Boolean(room.state),
      });
    } catch (e) {
      if (isAuthUnavailableError(e)) return cb?.(authUnavailableAckPayload(e));
      cb?.({ ok: false, error: 'spectate_failed' });
    }
  });
}