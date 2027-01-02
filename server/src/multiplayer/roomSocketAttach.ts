import { endSpectating } from '../spectator/spectatorDelay';
import { assertReservationNotExpiring } from '../matchmaking/reservationExpiryState';
import { resetIdleForfeitClock } from './idleForfeitClock';
import { shouldRefuseNewPrivateSeat } from '../moderation/privateRoomSeatBlocks';
import { schedulePersistLiveRoomSessionForRoom } from './roomLivePersistence';
import { isGuestSeatIdentity, issueGuestReconnectCapability, verifyGuestReconnectCapability } from './guestReconnectCapability';
import { roomKind } from './roomKind';
import { childLogger } from '../logger';
import type { Server, Socket } from 'socket.io';
import { appendRoomEvent } from '../roomEvents';
import {
  getRoom,
  getRoomCanDraw,
  getRoomLegalMoves,
  joinRoom,
  peekRoom,
  type Room,
} from '../rooms';
import { supabaseFetch } from '../supabaseUtils';
import { isTournamentRoomCode } from '../scheduledTournament/matchDispatch';
import { authorizeMatchParticipant, type MatchParticipantAuthz } from '../scheduledTournament/tournamentAuth';
import { ensureRoomHydrated } from './roomLivePersistence';
import {
  isTerminalHydrationError,
  MatchTerminalJoinError,
  resolveArchivedTerminalJoin,
  throwArchivedTerminalJoinOrError,
} from './matchTerminalJoin';
import { normalizeMatchmakingRoomShellHydrationResult } from '../matchmaking/roomShellHydration';
import { clearMatchedPair } from '../matchmaking/matchedPairRegistry';
import {
  beginSeatAttachInFlight,
  clearDisconnectGraceForSeat,
  hasActiveDisconnectGraceForSeat,
  onActivePlayerSocketDisconnect,
  onPlayerSocketRejoined,
} from './disconnectGrace';
import { markMatchStartReady, tryStartMatchIfReady } from './matchStartReady';
import { endTicketsForStartedRoom } from '../matchmaking/ticketBook';
import { assertRoomDurabilityOperationAllowed } from './roomDurabilityPolicy';
import { applyActiveMatchForfeit } from './roomForfeit';
import { isRatingCutoverQuiescedError } from '../ranking/ratingCutoverGate';
import {
  allocatePlayerSeatId,
  broadcastStateUpdate,
  buildHandEndedPayload,
  buildMatchStartDeps,
  clearReconnectSeatsForSocket,
  clearRoomMetadata,
  clearSocketRematchReady,
  cancelRoomCleanup,
  deleteRoomRoster,
  ensureSocketDataSeat,
  evaluateRoomLifecycle,
  getEngineSeatSocketIds,
  getHandCounts,
  getRoomPlayersWithFallback,
  getRoomRoster,
  isGuestSeat,
  getSeatIdForSocket,
  identityMatchesReconnectSeat,
  maskStateForRecipient,
  migrateRoomSeat,
  pruneReconnectSeats,
  releaseReconnectSeat,
  resolveActorSeatId,
  markGuestSeat,
  restoreUnrankedSeats,
  seatReconnectUserId,
  setGuestSeatAccount,
  setRoomRoster,
  unmarkGuestSeat,
  type RoomPlayer,
  type RoomSessionHandlerDeps,
} from './roomSession';
import type {
  LeaveExistingSocketRoomsFn,
  LeaveTrackedRoomFn,
} from './registerRoomLifecycleHandlers';

const log = childLogger('multiplayer:socket-attach');

export type AttachSocketToTrackedRoomFn = (params: {
  roomCode: string;
  username: string;
  userId: string | null;
  guestSession?: boolean;
  /** Verified id of a guest session. Only finds the seat it took; it is never the seat's or the socket's userId. */
  guestAccountId?: string;
  guestReconnectToken?: string | null;
  via: 'room:join' | 'tournament:attach_assigned_match';
  hydrateMatchmakingRoom: boolean;
  /** The tournament match being attached: another match's room or session under this code is refused. */
  tournamentMatchId?: string;
}) => Promise<{
  room: Room;
  joinedPlayerSeatId: string;
  roster: RoomPlayer[];
  guestReconnectToken?: string;
  stateWithCounts: ReturnType<typeof maskStateForRecipient> & { handCounts?: Record<string, number> } | null;
  rejoinLegalMoves: ReturnType<typeof getRoomLegalMoves>;
  rejoinCanDraw: boolean;
  hydrationOutcome: 'already_in_memory' | 'hydrated' | 'shell_only';
  tournamentMatchMeta: {
    tournamentId: string;
    matchId: string;
    round: 1 | 2 | 3;
    matchNumber: number;
    roomCode: string | null;
    opponentUserId: string | null;
    opponentUsername: string | null;
    opponentRating: number | null;
  } | null;
}>;

export type RoomSocketAttachContext = {
  io: Server;
  socket: Socket;
  handlerDeps: RoomSessionHandlerDeps;
};

export type RoomSocketAttachFns = {
  leaveTrackedRoom: LeaveTrackedRoomFn;
  leaveExistingSocketRooms: LeaveExistingSocketRoomsFn;
  attachSocketToTrackedRoom: AttachSocketToTrackedRoomFn;
};

/**
 * The seat is in a match that is actually running — i.e. leaving without
 * preserving it forfeits a live game. Shared by the forfeit decision and by the
 * spectate seat guard so the two can never drift apart.
 */
function isLiveSeat(room: Room, playerSeatId: string | null | undefined): playerSeatId is string {
  return Boolean(
    playerSeatId &&
      room.players.includes(playerSeatId) &&
      room.state != null &&
      !room.state.gameOver &&
      !room.abandonedAt &&
      room.tournamentForfeitApplyStatus !== 'pending' &&
      room.tournamentForfeitApplyStatus !== 'failed',
  );
}

export function createRoomSocketAttach(ctx: RoomSocketAttachContext): RoomSocketAttachFns {
  const { io, socket, handlerDeps } = ctx;

  const leaveTrackedRoom: LeaveTrackedRoomFn = async (
    roomCode: string | undefined,
    options: { preserveSeat?: boolean } = {},
  ): Promise<void> => {
    if (!roomCode) return;
    const code = roomCode.trim().toUpperCase();
    if (!code) return;

    const preserveSeat = Boolean(options.preserveSeat);

    let room: Room | null = null;
    try {
      room = getRoom(code);
    } catch {
      clearRoomMetadata(code);
      cancelRoomCleanup(code);
      socket.leave(code);
      if (socket.data.roomId === code) {
        socket.data.roomId = undefined;
      }
      return;
    }

    const playerSeatId = getSeatIdForSocket(code, socket.id);
    const wasPlayer = playerSeatId ? room.players.includes(playerSeatId) : false;
    clearSocketRematchReady(code, socket.id);

    const shouldForfeit = !preserveSeat && isLiveSeat(room, playerSeatId);

    if (shouldForfeit) {
      const rosterCached = getRoomRoster(code);
      const roster =
        rosterCached.length > 0 ? rosterCached : getRoomPlayersWithFallback(code, room.players);
      const abandoningPlayer =
        roster.find((player) => player.id === playerSeatId)
        ?? {
          id: playerSeatId,
          socketId: socket.id,
          username: handlerDeps.normalizeUsername(socket.data?.username),
          userId: handlerDeps.normalizeUserId(socket.data?.userId),
        };

      try {
        await applyActiveMatchForfeit(io, socket, code, abandoningPlayer, 'manual');
      } catch (err) {
        // A maintenance rejection must keep the seat and be retryable, rather
        // than acknowledge a leave that silently discarded its rated result.
        if (isRatingCutoverQuiescedError(err)) throw err;
        log.error({
          roomCode: code,
          playerSeatId,
          error: err instanceof Error ? err.message : err,
        }, 'forfeit failed');
      }
      room = getRoom(code);
    }

    socket.leave(code);
    if (socket.data.roomId === code) {
      socket.data.roomId = undefined;
    }

    if (!preserveSeat && wasPlayer && playerSeatId) {
      if (!room.abandonedAt) {
        appendRoomEvent(room, {
          type: 'player_left',
          actorSocketId: socket.id,
          actorUserId: handlerDeps.normalizeUserId(socket.data?.userId),
          payload: {
            preserveSeat,
            playerSeatId,
          },
        });
      }
      room.players = room.players.filter((pid) => pid !== playerSeatId);
      unmarkGuestSeat(code, playerSeatId);
      const nextRoster = getRoomRoster(code).filter((player) => player.id !== playerSeatId);
      if (nextRoster.length > 0) {
        setRoomRoster(code, nextRoster);
      } else {
        deleteRoomRoster(code);
      }

      clearReconnectSeatsForSocket(code, socket.id);
      // The seat is gone (explicit leave already forfeited): no grace/final timer may outlive it.
      clearDisconnectGraceForSeat(code, playerSeatId);

      io.to(code).emit('room:update', { players: nextRoster });
    }

    evaluateRoomLifecycle(code);
  };

  (socket as Socket & { __leaveTrackedRoom: typeof leaveTrackedRoom }).__leaveTrackedRoom = leaveTrackedRoom;

  /** True when this socket currently occupies a seat in a running match in `code`. */
  const socketHoldsLiveSeat = (code: string): boolean => {
    let room: Room;
    try {
      room = getRoom(code);
    } catch {
      return false;
    }
    return isLiveSeat(room, getSeatIdForSocket(code, socket.id));
  };

  const leaveExistingSocketRooms: LeaveExistingSocketRoomsFn = async (options = {}) => {
    const keep = options.exceptRoomCode?.trim().toUpperCase();
    // Any frames still waiting out the spectator delay belong to the room being left.
    endSpectating(socket);
    const previousRooms = [...socket.rooms].filter(
      (roomId) => roomId !== socket.id && roomId.trim().toUpperCase() !== keep,
    );
    // Sequential + awaited (P4): each old room's forfeit/roster teardown must
    // finish before the caller attaches anywhere new.
    for (const roomId of previousRooms) {
      const preserveSeat = Boolean(options.preserveLiveSeats) && socketHoldsLiveSeat(roomId);
      await leaveTrackedRoom(roomId, { preserveSeat });
    }
    const currentRoomId =
      typeof socket.data.roomId === 'string' ? socket.data.roomId.trim().toUpperCase() : undefined;
    if (!keep || currentRoomId !== keep) {
      socket.data.roomId = undefined;
    }
  };

  const attachSocketToTrackedRoomInner: AttachSocketToTrackedRoomFn = async (params) => {
    const { roomCode, username, userId, guestSession, guestAccountId, guestReconnectToken, via, hydrateMatchmakingRoom, tournamentMatchId } = params;
    // Tournament attaches pass their match so another match's session, room
    // or archive under this code is never used; other calls are unchanged.
    const resolveTerminalJoin = () =>
      tournamentMatchId ? resolveArchivedTerminalJoin(roomCode, { tournamentMatchId }) : resolveArchivedTerminalJoin(roomCode);
    // Defence in depth: an identity-less attach must never blank a verified identity this socket already holds
    // (a verification outage must not turn an authenticated player into an anonymous attach).
    if (!userId) {
      const held = handlerDeps.normalizeUserId(socket.data?.userId);
      if (held && !isGuestSeatIdentity(held)) throw new Error('auth_identity_required');
    }
    clearSocketRematchReady((socket.data?.roomId as string | undefined) ?? undefined, socket.id);
    // Re-attaching to the room this socket already occupies is a reconnect —
    // leaving it first would forfeit the very match being rejoined.
    await leaveExistingSocketRooms({ exceptRoomCode: roomCode });

    const hydrated = tournamentMatchId
      ? await ensureRoomHydrated(roomCode, { expectedTournamentMatchId: tournamentMatchId })
      : await ensureRoomHydrated(roomCode);
    if (hydrated.kind === 'foreign_tournament_session') {
      throw new Error(hydrated.error);
    }
    if (hydrated.kind === 'hydrated' && hydrated.restoredRoster.length > 0) {
      restoreUnrankedSeats(roomCode, hydrated.restoredRoster, Boolean(hydrated.room.state) && roomKind(hydrated.room) === 'private');
      setRoomRoster(
        roomCode,
        hydrated.restoredRoster.map((entry) => ({
          id: entry.seatId,
          socketId: '',
          username: entry.username,
          userId: entry.userId,
        })),
      );
      // Hydration itself queues a write before any roster exists. Replace it, or a second restart finds a room with no seats.
      schedulePersistLiveRoomSessionForRoom(hydrated.room);
      log.info({ roomCode, seats: hydrated.restoredRoster.length, via }, 'live-session roster restored');
      // A crash fires no disconnect event for anyone: every seat's socket died with the old process and the roster above has none. Start the
      // grace period for each restored seat, as an ordinary disconnect would. The seat that is rejoining right now clears its own below
      // (onPlayerSocketRejoined), so what is left running is exactly the seats whose player has not come back. Without this a player who never
      // returns freezes the match, because nothing else would ever time their turn out. Tournament rooms are skipped inside (their turn clock
      // already times every turn, connected or not).
      // A restart/hydration therefore grants each absent seat a FRESH initial+final window (30s + 120s) — a deliberate grace extension;
      // nothing is persisted. Seats that already have an armed entry (repeat attach) are skipped so windows never overlap, and the seat
      // identified by this attach's userId is skipped (it is rejoining right now).
      for (const entry of hydrated.restoredRoster) {
        const returning = userId ?? guestAccountId;
        if (returning && (!guestAccountId || isGuestSeat(roomCode, entry.seatId)) &&
            seatReconnectUserId(roomCode, { id: entry.seatId, userId: entry.userId }) === returning) continue;
        if (hasActiveDisconnectGraceForSeat(roomCode, entry.seatId)) continue;
        onActivePlayerSocketDisconnect(roomCode, entry.seatId, io, (code) => broadcastStateUpdate(code));
      }
    }
    if (hydrated.kind === 'persistence_unavailable') {
      throw new Error('room_persistence_unavailable');
    }
    if (hydrated.kind === 'snapshot_freshness_unknown') {
      throw new Error('room_snapshot_uncommitted');
    }
    if (hydrated.kind === 'snapshot_invalid' || hydrated.kind === 'snapshot_stale') {
      if (isTerminalHydrationError(hydrated.error)) {
        if (tournamentMatchId) {
          await throwArchivedTerminalJoinOrError(roomCode, hydrated.error, { tournamentMatchId });
        } else {
          await throwArchivedTerminalJoinOrError(roomCode, hydrated.error);
        }
      }
      throw new Error(hydrated.error);
    }

    const shellHydrationResult =
      (hydrated.kind === 'not_found' || hydrated.kind === 'shell_only') &&
      hydrateMatchmakingRoom &&
      !peekRoom(roomCode)
        ? normalizeMatchmakingRoomShellHydrationResult(
            await handlerDeps.tryHydrateMatchmakingRoomShell(roomCode, userId ?? null),
            roomCode,
          )
        : { kind: 'skipped' as const };
    if (shellHydrationResult.kind === 'persistence_unavailable') {
      throw new Error('room_persistence_unavailable');
    }
    if (shellHydrationResult.kind === 'forbidden') {
      // M4: hydrating an MM shell seats you into a live ranked match — only the
      // two players the match was created for may do it.
      log.info(
        { roomCode, userId: userId ?? null, via },
        'join rejected: not a matchmaking participant',
      );
      throw new Error('not_match_participant');
    }
    if (hydrated.kind === 'shell_only' && shellHydrationResult.kind !== 'shell_only') {
      throw new Error('room_shell_only');
    }

    const existingRoom = peekRoom(roomCode);
    if (!existingRoom) {
      const archivedTerminal = await resolveTerminalJoin();
      if (archivedTerminal) {
        log.info(
          { roomCode, matchId: archivedTerminal.terminal.matchId, via },
          'join rejected: archived terminal match',
        );
        throw archivedTerminal;
      }
      const message = 'Room not found.';
      log.info(
        `[${via}] ERROR: ${message} live=${hydrated.kind} shell=${shellHydrationResult.kind}`,
      );
      throw new Error(message);
    }
    if (
      tournamentMatchId &&
      existingRoom.scheduledTournamentMatchId &&
      existingRoom.scheduledTournamentMatchId !== tournamentMatchId
    ) {
      // Another match's room under this code (a legacy room-code collision).
      throw new Error('tournament_room_session_mismatch');
    }
    if (existingRoom.abandonedAt) {
      const archivedTerminal = await resolveTerminalJoin();
      if (archivedTerminal) throw archivedTerminal;
      throw new Error('match_abandoned');
    }
    // M4: same ACL for an MM shell that is already in memory. Without this the
    // hydrate check would only hold until a legitimate participant restored the
    // shell, after which a stranger could take the still-empty second seat.
    const matchmakingParticipants = existingRoom.matchmakingParticipantUserIds;
    if (
      matchmakingParticipants &&
      matchmakingParticipants.length > 0 &&
      (!userId || !matchmakingParticipants.includes(userId))
    ) {
      log.info(
        { roomCode, userId: userId ?? null, via },
        'join rejected: not a matchmaking participant',
      );
      throw new Error('not_match_participant');
    }
    if (existingRoom.tournamentForfeitApplyStatus === 'pending') {
      throw new Error('tournament_forfeit_pending');
    }
    if (existingRoom.tournamentForfeitApplyStatus === 'failed') {
      throw new Error('tournament_forfeit_failed');
    }
    if (existingRoom.state?.gameOver) {
      const archivedTerminal = await resolveTerminalJoin();
      if (archivedTerminal) {
        log.info(
          { roomCode, matchId: archivedTerminal.terminal.matchId, via },
          'join rejected: archived terminal match',
        );
        throw archivedTerminal;
      }
      log.info({ roomCode }, 'rejected completed room');
      throw new Error('match_completed');
    }
    // Same ACL as the matchmaking one above, for scheduled-tournament rooms.
    // Their seats belong to exactly the two players the bracket assigned, and
    // the codes are derivable from the public bracket API
    // (makeTournamentRoomCode is a pure function of the match id + round +
    // match number), so an unassigned client can reach this room by guessing.
    // tournament:attach_assigned_match enforces assignment before calling us;
    // room:join does not, and without this check a stranger takes the empty
    // seat and their user id becomes the winner the bracket advances.
    //
    // Deliberately placed after the abandoned/forfeit/game-over checks so a
    // finished room still reports its terminal state (recovery routing depends
    // on `match_completed`), and before any seat is allocated or migrated.
    //
    // scheduledTournamentMatchId is not part of the persisted room shell, so a
    // rehydrated room after a restart carries no marker — hence the fallback
    // lookup by room code, gated on the code shape so ordinary private joins
    // never pay for it. Both lookups fail closed: a match that cannot be read
    // refuses the join rather than admitting it.
    if (via === 'room:join') {
      const knownTournamentMatchId = existingRoom.scheduledTournamentMatchId ?? null;
      if (knownTournamentMatchId || isTournamentRoomCode(roomCode)) {
        // A read failure here is treated as "couldn't resolve the match" — same
        // as #91's `.catch(() => null)`: fail closed when we have a match-id
        // marker, fall through otherwise.
        const authz = await authorizeMatchParticipant(
          userId ?? null,
          knownTournamentMatchId ? { matchId: knownTournamentMatchId } : { roomCode },
          { allowCompleted: true },
        ).catch((): MatchParticipantAuthz => ({ ok: false, code: 'match_not_found' }));
        // Fail closed when we know this is a tournament room (a match id marker,
        // or a resolved bracket row). A bare code-shape match with no row is not
        // a tournament room — let the ordinary private join proceed.
        //
        // A regex-shaped code with no backing match row falls through to
        // "treat as ordinary private room" (unchanged from #91): an intentional
        // tradeoff accepting the ambiguity between a coincidental code collision
        // and a stale/deleted tournament match, rather than locking out a real
        // private room that happens to match the pattern.
        const codeShapeOnlyMiss =
          !authz.ok && authz.code === 'match_not_found' && !knownTournamentMatchId;
        if (!authz.ok && !codeShapeOnlyMiss) {
          log.info(
            { roomCode, userId: userId ?? null, via, authzCode: authz.code },
            'join rejected: not a tournament participant',
          );
          throw new Error('not_match_participant');
        }
      }
    }
    let room: Room | null = null;
    let roster: RoomPlayer[] = [];
    let migratedSeatId: string | null = null;
    // The roster's socketId is the seat authority, and this attach awaits
    // (tournament authz, block lookup, the supersede sleep) between reading and
    // writing it. So `roster` is only a decision snapshot: every write goes
    // through upsertOwnSeat, which re-reads the CURRENT roster and patches only
    // this attach's own seat (no await between that read and the write), so a
    // concurrent attach's seat/socket update is never overwritten by a stale copy.
    const readFreshRoster = (): RoomPlayer[] =>
      (
        getRoomRoster(roomCode).length > 0 ? getRoomRoster(roomCode) :
        getRoomPlayersWithFallback(roomCode, existingRoom.players)
      ).slice();
    const upsertOwnSeat = (entry: RoomPlayer): { roster: RoomPlayer[]; existed: boolean } => {
      const fresh = readFreshRoster();
      const idx = fresh.findIndex((player) => player.id === entry.id);
      if (idx >= 0) {
        if (existingRoom.state && roomKind(existingRoom) === 'private' && isGuestSeatIdentity(fresh[idx].userId)) {
          markGuestSeat(roomCode, entry.id);
        }
        // Before setRoomRoster below takes the id off the seat.
        const learned = Boolean(existingRoom.state) && !isGuestSeatIdentity(entry.userId) &&
          setGuestSeatAccount(roomCode, entry.id, entry.userId!);
        fresh[idx] = entry;
        setRoomRoster(roomCode, fresh);
        // Stored now, not at the next move, so a restart in between keeps it.
        if (learned) schedulePersistLiveRoomSessionForRoom(existingRoom);
      } else {
        fresh.push(entry);
      }
      setRoomRoster(roomCode, fresh);
      return { roster: fresh, existed: idx >= 0 };
    };
    roster = readFreshRoster();
    const returningId = userId ?? guestAccountId;
    if (existingRoom && returningId) {
      // A guest session only ever matches an unranked seat, never one an account took.
      const own = guestAccountId ? roster.filter((player) => isGuestSeat(roomCode, player.id)) : roster;
      const existingPlayer = own.find((player) => player.userId === returningId)
        ?? own.find((player) => seatReconnectUserId(roomCode, player) === returningId);
      if (existingPlayer) {
        if (roomKind(existingRoom) === 'private' && !guestAccountId && isGuestSeatIdentity(userId) &&
            existingPlayer.socketId !== socket.id &&
            !verifyGuestReconnectCapability(guestReconnectToken, roomCode, existingPlayer.id, userId ?? '')) {
          throw new Error('guest_reconnect_denied');
        }
        // An account claiming a guest's seat before the first game is a new player here: same block check as a new seat.
        if (!guestSession && !existingRoom.state && isGuestSeat(roomCode, existingPlayer.id) &&
            await shouldRefuseNewPrivateSeat(existingRoom, roster.filter((p) => p.id !== existingPlayer.id), userId)) {
          throw new Error('Room not found.');
        }
        assertRoomDurabilityOperationAllowed(existingRoom, 'reconnect_existing_player', {
          attachSource: hydrated.kind === 'hydrated' ? 'hydrated' : 'already_in_memory',
        });
        const oldSocket = existingPlayer.socketId
          ? io.sockets.sockets.get(existingPlayer.socketId)
          : undefined;
        const oldSocketId = oldSocket && oldSocket.id !== socket.id ? oldSocket.id : null;

        // Migrate seat authority to the new socket BEFORE disconnecting the old
        // one. Seat ownership (roomSession's roster.socketId + socket.data.playerId)
        // is what resolveActorSeatId trusts to authorize gameplay/recovery actions.
        // If we disconnected the old socket first and migrated afterward, any
        // action the old socket sends while its transport is still tearing down
        // (disconnect(true) is not instantaneous) would still resolve to this
        // seat and be accepted as authoritative — a duplicate-tab race. Doing the
        // migration first closes that window: the moment we hand off, the old
        // socket can no longer resolve to this seat by any path.
        log.info(`[${via}] RECONNECT: migrating seat ${existingPlayer.id} socket -> ${socket.id} for userId=${userId ?? 'guest'}`);
        migrateRoomSeat(roomCode, existingPlayer.id, socket.id);
        roster = upsertOwnSeat({ id: existingPlayer.id, socketId: socket.id, username, userId }).roster;
        socket.data.roomId = roomCode;
        ensureSocketDataSeat(socket, existingPlayer.id);
        room = existingRoom;
        migratedSeatId = existingPlayer.id;
        appendRoomEvent(room, {
          type: 'player_reconnected',
          actorSocketId: socket.id,
          actorUserId: userId,
          payload: {
            previousSocketId: existingPlayer.socketId,
            playerSeatId: existingPlayer.id,
            username,
          },
        });

        if (oldSocket && oldSocketId && oldSocket.connected) {
          log.info(`[${via}] SUPERSEDE: old socket ${oldSocket.id} for userId=${userId}, new socket ${socket.id} taking over`);
          // Order matters: invalidate cached seat identity and leave the
          // room's channel BEFORE disconnecting, so resolveActorSeatId
          // already rejects this socket even in the brief window before the
          // transport actually tears down (a resend racing the disconnect
          // gets an explicit ack rejection, not just a dropped connection).
          if (oldSocket.data?.playerId === existingPlayer.id) {
            oldSocket.data.playerId = undefined;
          }
          if (oldSocket.data?.roomId === roomCode) {
            oldSocket.data.roomId = undefined;
          }
          oldSocket.leave(roomCode);
          oldSocket.emit('room:session:superseded', { reason: 'new_session', newSocketId: socket.id });
          // Leaving a superseded socket connected is a real resource leak:
          // socket.io's ping/pong keepalive (pingTimeout/pingInterval in
          // index.ts) only reaps genuinely dead connections — a merely-open
          // stale tab keeps answering pings forever with zero application
          // code involved, so an unclosed old tab (or repeated
          // refreshes/second-tabs) would accumulate live connections
          // indefinitely. Force-disconnect once the seat is safely
          // reassigned; correctness no longer depends on this (that's
          // resolveActorSeatId's job now), this is purely resource cleanup.
          // A brief delay before the actual teardown gives an in-flight
          // client reaction to the supersede notice (e.g. its own stale
          // action attempt) a real round trip to land and be rejected by an
          // explicit ack, rather than the transport already being gone by
          // the time it arrives — disconnect(true) alone closes immediately
          // with no such window.
          await new Promise((resolve) => setTimeout(resolve, 150));
          oldSocket.disconnect(true);
        }
      }
    }
    let joinedPlayerSeatId: string | null = migratedSeatId;
    if (!migratedSeatId) {
      // Reclaim a reconnect hold for this identity first — whether or not the
      // room is currently full. Allocating a fresh seat when a hold exists
      // (common solo-host reconnect while waiting for a friend) forks a zombie
      // seat and falsely fills the room.
      const reconnectCandidate = pruneReconnectSeats(roomCode).find((seat) =>
        identityMatchesReconnectSeat(seat, {
          username,
          userId,
        }),
      );
      if (reconnectCandidate) {
        if (roomKind(existingRoom) === 'private' && isGuestSeatIdentity(userId) &&
            !verifyGuestReconnectCapability(guestReconnectToken, roomCode, reconnectCandidate.seatId, userId ?? '')) {
          throw new Error('guest_reconnect_denied');
        }
        // An account claiming a guest's seat before the first game is a new player here: same block check as a new seat.
        if (userId && !existingRoom?.state && isGuestSeat(roomCode, reconnectCandidate.seatId) &&
            await shouldRefuseNewPrivateSeat(existingRoom, roster.filter((p) => p.id !== reconnectCandidate.seatId), userId)) {
          throw new Error('Room not found.');
        }
        assertRoomDurabilityOperationAllowed(existingRoom, 'reconnect_existing_player', {
          attachSource: hydrated.kind === 'hydrated' ? 'hydrated' : 'already_in_memory',
        });
        joinedPlayerSeatId = reconnectCandidate.seatId;
        migrateRoomSeat(roomCode, reconnectCandidate.seatId, socket.id);
        releaseReconnectSeat(roomCode, reconnectCandidate.seatId);
        roster = upsertOwnSeat({ id: reconnectCandidate.seatId, socketId: socket.id, username, userId }).roster;
        room = getRoom(roomCode);
      } else {
        assertRoomDurabilityOperationAllowed(existingRoom, 'join_new_player', {
          attachSource: hydrated.kind === 'hydrated' ? 'hydrated' : 'already_in_memory',
        });
        // A new seat only: refused across a block (or if block state can't be
        // read), with the same answer as a wrong code. See privateRoomSeatBlocks.ts.
        if (await shouldRefuseNewPrivateSeat(existingRoom, roster, userId)) {
          log.info({ roomCode, via }, 'new seat refused: block between joiner and a seated player');
          throw new Error('Room not found.');
        }
        joinedPlayerSeatId = allocatePlayerSeatId();
        assertReservationNotExpiring(roomCode);
        room = joinRoom(roomCode, joinedPlayerSeatId);
      }
    }
    if (!room) throw new Error('Room not found.');
    if (!joinedPlayerSeatId) {
      joinedPlayerSeatId = resolveActorSeatId(room.code, socket);
    }
    const issuedGuestReconnectToken = roomKind(room) === 'private' && isGuestSeatIdentity(userId)
      ? issueGuestReconnectCapability(room.code, joinedPlayerSeatId, userId ?? '')
      : undefined;
    // Defence in depth: an identity-less attach never writes over a seat that belongs to an identified player.
    if (!userId) {
      const seatOwner = getRoomRoster(room.code).find((player) => player.id === joinedPlayerSeatId)?.userId;
      if (seatOwner) throw new Error('auth_identity_required');
    }
    socket.join(room.code);
    socket.data.roomId = room.code;
    socket.data.username = username;
    socket.data.userId = userId;
    ensureSocketDataSeat(socket, joinedPlayerSeatId);
    if (guestSession) markGuestSeat(room.code, joinedPlayerSeatId, guestAccountId);
    else if (userId && !room.state) unmarkGuestSeat(room.code, joinedPlayerSeatId);
    const written = upsertOwnSeat({ id: joinedPlayerSeatId, socketId: socket.id, username, userId });
    roster = written.roster;
    // A reconnect migration that finds its seat gone (removed during the supersede
    // sleep) re-adds it silently, as before: that is not a new join.
    if (!written.existed && !migratedSeatId) {
      appendRoomEvent(room, {
        type: 'player_joined',
        actorSocketId: socket.id,
        actorUserId: userId,
        payload: {
          username,
          via,
        },
      });
    }
    io.to(room.code).emit('room:update', { players: roster });
    log.info(`[${via}] joined room=${room.code}, players=${room.players.length}`);

    if (room.matchmakingMatchId && !room.state) {
      markMatchStartReady(room.code, joinedPlayerSeatId);

      const mmRoomCode = room.code;
      const mmSeatSockets = getEngineSeatSocketIds(mmRoomCode, [...room.players]);
      if (mmSeatSockets.length >= 2) {
        let syncFailed = false;
        try {
          const sync = await handlerDeps.waitUntilMatchmakingRoomSocketsReady(
            io,
            mmRoomCode,
            mmSeatSockets,
            // Re-resolved each poll: a client that reconnects inside the window
            // comes back on a new socket id and must still count as synced.
            () => getEngineSeatSocketIds(mmRoomCode, [...(peekRoom(mmRoomCode)?.players ?? [])]),
          );
          if (sync === 'timeout') {
            // M6: never deal into a seat whose socket has not synced — that
            // player would be live in a game their client never received.
            syncFailed = true;
          } else {
            const startResult = await tryStartMatchIfReady(mmRoomCode, io, buildMatchStartDeps(io));
            if (startResult.started) {
              room = getRoom(mmRoomCode);
              clearMatchedPair(mmRoomCode);
              endTicketsForStartedRoom(mmRoomCode);
              log.info({ roomCode: mmRoomCode, socketId: socket.id, via }, 'matchmaking auto-started');
            }
          }
        } catch (startErr) {
          log.warn({ err: startErr, via }, 'matchmaking auto-start failed');
          // The room was aborted (an M6 abort from the other seat, a decline, the seat deadline) while this attach waited
          // for the start lock: it must not report a successful join to a room that no longer exists.
          if (!peekRoom(mmRoomCode)) syncFailed = true;
        }
        if (syncFailed) {
          // Reuses the M1/M2 abort path: teardown + requeue both players. The
          // M3 lock never ran, so there is no half-dealt state to unwind.
          log.warn(
            { roomCode: mmRoomCode, socketId: socket.id, via },
            'matchmaking start aborted: socket sync timed out',
          );
          await handlerDeps.abortMatchmakingMatchOnStartFailure?.(mmRoomCode, 'match_sync_failed');
          socket.leave(mmRoomCode);
          if (socket.data.roomId === mmRoomCode) {
            socket.data.roomId = undefined;
          }
          throw new Error('match_sync_failed');
        }
      }
    }

    const recipientId = joinedPlayerSeatId;
    const stateWithCounts = room.state
      ? (() => {
          const m = maskStateForRecipient(room.state!, recipientId);
          return { ...m, handCounts: getHandCounts(room.state!) };
        })()
      : null;

    const rejoinLegalMoves = room.state ? getRoomLegalMoves(room.code, joinedPlayerSeatId) : [];
    const rejoinCanDraw = room.state ? getRoomCanDraw(room.code, joinedPlayerSeatId) : false;

    let tournamentMatchMeta:
      | {
          tournamentId: string;
          matchId: string;
          round: 1 | 2 | 3;
          matchNumber: number;
          roomCode: string | null;
          opponentUserId: string | null;
          opponentUsername: string | null;
          opponentRating: number | null;
        }
      | null = null;
    if (room.scheduledTournamentMatchId && room.scheduledTournamentId) {
      try {
        const matchRows = await supabaseFetch<Array<{
          id: string;
          tournament_id: string;
          round: 1 | 2 | 3;
          match_number: number;
          room_code: string | null;
          player1_id: string | null;
          player2_id: string | null;
        }>>(
          `/rest/v1/scheduled_tournament_matches` +
            `?select=id,tournament_id,round,match_number,room_code,player1_id,player2_id` +
            `&id=eq.${encodeURIComponent(room.scheduledTournamentMatchId)}&limit=1`,
        );
        const match = matchRows[0];
        if (match) {
          const opponentUserId =
            userId && match.player1_id === userId
              ? match.player2_id
              : userId && match.player2_id === userId
                ? match.player1_id
                : null;
          let opponentUsername: string | null = null;
          let opponentRating: number | null = null;
          if (opponentUserId) {
            try {
              const profiles = await supabaseFetch<Array<{
                username: string | null;
                glicko_rating: number | null;
              }>>(
                `/rest/v1/profiles?select=username,glicko_rating&id=eq.${encodeURIComponent(opponentUserId)}&limit=1`,
              );
              opponentUsername = profiles[0]?.username ?? null;
              opponentRating = profiles[0]?.glicko_rating ?? null;
            } catch {
              /* profile lookup is best-effort */
            }
          }
          tournamentMatchMeta = {
            tournamentId: match.tournament_id,
            matchId: match.id,
            round: match.round,
            matchNumber: match.match_number,
            roomCode: match.room_code,
            opponentUserId,
            opponentUsername,
            opponentRating,
          };
        }
      } catch {
        /* tournament metadata is best-effort — never block attach on this */
      }
    }

    if (room.state && !room.preGameDraw) {
      if (room.state.handOver && !room.state.gameOver) {
        const payload = buildHandEndedPayload(room, joinedPlayerSeatId);
        if (payload) {
          socket.emit('hand:ended', payload);
        }
      }
    }

    onPlayerSocketRejoined(room.code, io, joinedPlayerSeatId, (code) => broadcastStateUpdate(code));
    // A reconnect restarts the idle forfeit clock from now.
    resetIdleForfeitClock(room.code, joinedPlayerSeatId);
    evaluateRoomLifecycle(room.code);

    const hydrationOutcome =
      shellHydrationResult.kind === 'shell_only'
        ? 'shell_only'
        : hydrated.kind === 'hydrated'
          ? 'hydrated'
          : 'already_in_memory';

    return {
      room,
      joinedPlayerSeatId,
      roster,
      guestReconnectToken: issuedGuestReconnectToken,
      stateWithCounts,
      rejoinLegalMoves,
      rejoinCanDraw,
      hydrationOutcome,
      tournamentMatchMeta,
    };
  };

  // The seat's roster socketId is only migrated after several awaits inside the attach; until then the grace module would read the
  // seat as absent. The marker (userId-keyed, cleared in finally) makes a seat whose player is mid-attach count as live.
  const attachSocketToTrackedRoom: AttachSocketToTrackedRoomFn = async (params) => {
    const attachMark = beginSeatAttachInFlight(params.roomCode, socket.id, {
      userId: params.userId ?? null,
      guestReconnectToken: params.guestReconnectToken,
    });
    try {
      return await attachSocketToTrackedRoomInner(params);
    } finally {
      attachMark.end();
    }
  };

  return { leaveTrackedRoom, leaveExistingSocketRooms, attachSocketToTrackedRoom };
}
