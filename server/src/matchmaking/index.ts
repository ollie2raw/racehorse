import { secureCode } from '../security/secureRandom';
import { trackProcessWork, isProcessClosing, onProcessStop, processInterval, cancelProcessInterval } from '../platform/processLifecycle';
import { NEUTRAL_PLAYER_LABEL, displayNameFromProfileEnabled, guestDisplayLabel } from '../multiplayer/profileDisplayName';
import { childLogger } from '../logger';
import type { Server, Socket } from 'socket.io';
import * as rooms from '../rooms';
import { supabaseFetch } from '../supabaseUtils';
import { listBlockCounterpartiesOrNull } from '../moderation/blockStore';
import { QueueService, requeueTimeoutStartMs } from './queueService';
import type { MatchFoundPayload, QueuedPlayer } from './types';
import { recordMatchEnd, recordMatchStart } from './persistence';
import { markMatchmakingRoomAborted, resetAbortedMatchmakingRoomsForTests } from './abortedMatches';
import { withRoomGameplayLock } from '../multiplayer/roomGameplayLock';
import { clearRoomMetadata, getRoomRoster } from '../multiplayer/roomSession';
import { cancelScheduledLiveRoomPersistence, deleteLiveRoomSession } from '../multiplayer/roomLivePersistence';
import {
  OFFER_SEAT_DEADLINE_MS,
  endTicketsForStartedRoom,
  getTicketBook,
  resetTicketBookForTests,
  type Ticket,
} from './ticketBook';
import { isForbiddenMatchmakingPlayer } from './forbiddenQueuePlayer';
import { clearMatchmakingReservation, markMatchmakingReservation } from './reservedRoomCleanup';
import {
  clearMatchedPair,
  getMatchedPair,
  recordMatchedPair,
  resetMatchedPairsForTests,
} from './matchedPairRegistry';
import { emitMpAuthorityFunnel } from '../multiplayer/mpAuthorityTelemetry';

const log = childLogger('matchmaking');

/** A client can put anything in the ack position; only a real function may be called. */
const callable = (value: unknown): ((resp: unknown) => void) | undefined =>
  typeof value === 'function' ? (value as (resp: unknown) => void) : undefined;

const MATCH_FOUND_COUNTDOWN_MS = 3000;
export const NEVER_DEALT_MESSAGE = 'This match was cancelled before it started. Nothing was played and nothing was recorded.';
const ONLINE_BROADCAST_INTERVAL_MS = 2000;
const DEFAULT_RATING = 800;

export type QueueIdentityResolution =
  | { ok: true; userId: string; username: string; authenticated: boolean }
  | { ok: false; error: 'missing_identity' | 'not_authenticated' | 'user_mismatch' | 'synthetic_forbidden' };

function matchmakingDebugEnabled(): boolean {
  return process.env.MATCHMAKING_DEBUG === '1';
}

let serviceSingleton: QueueService | null = null;
let onlineBroadcastTimer: ReturnType<typeof setInterval> | null = null;
/** Last counts actually broadcast, so the tick can skip unchanged fan-outs. */
let lastBroadcastCounts: { online: number; queued: number } | null = null;

function makeRoomCode(): string {
  return `MM${secureCode('0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ', 5)}`;
}

async function fetchPlayerRating(userId: string): Promise<number> {
  try {
    const rows = await supabaseFetch<Array<{ glicko_rating: number | null }>>(
      `/rest/v1/profiles?select=glicko_rating&id=eq.${encodeURIComponent(userId)}&limit=1`,
    );
    const raw = rows[0]?.glicko_rating;
    const n = typeof raw === 'number' ? raw : Number(raw);
    return Number.isFinite(n) ? n : DEFAULT_RATING;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      log.warn({ err: err instanceof Error ? err.message : err }, 'fetchPlayerRating failed');
    }
    return DEFAULT_RATING;
  }
}

function isUuidLike(value: string | null | undefined): boolean {
  return Boolean(
    value &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value),
  );
}

export function resolveQueueIdentity(
  socket: Pick<Socket, 'data'>,
  payload: { userId?: string; username?: string } | null | undefined,
): QueueIdentityResolution {
  const payloadUserId = typeof payload?.userId === 'string' ? payload.userId.trim() : '';
  const payloadUsername = typeof payload?.username === 'string' ? payload.username.trim() : '';
  const socketUserId = typeof socket.data?.userId === 'string' ? socket.data.userId.trim() : '';
  const socketUsername = typeof socket.data?.username === 'string' ? socket.data.username.trim() : '';
  const fromProfile = displayNameFromProfileEnabled();
  // Signed in: the verified socket name only. With the switch on, a missing one is the neutral label, never the payload.
  const username = fromProfile ? socketUsername : socketUsername || payloadUsername;

  if (socketUserId) {
    if (payloadUserId && payloadUserId !== socketUserId) {
      return { ok: false, error: 'user_mismatch' };
    }
    return { ok: true, userId: socketUserId, username: username || (fromProfile ? NEUTRAL_PLAYER_LABEL : 'player'), authenticated: true };
  }

  if (!payloadUserId || !payloadUsername) {
    return { ok: false, error: 'missing_identity' };
  }

  if (isUuidLike(payloadUserId)) {
    return { ok: false, error: 'not_authenticated' };
  }

  // The legacy sim-bot name is checked on the raw client name, before it is replaced by the guest label.
  if (isForbiddenMatchmakingPlayer({ userId: payloadUserId, username: payloadUsername, isSim: false })) {
    return { ok: false, error: 'synthetic_forbidden' };
  }

  const guestName = fromProfile ? guestDisplayLabel(payloadUserId, 'Guest') : payloadUsername;
  return { ok: true, userId: payloadUserId, username: guestName, authenticated: false };
}

export function getOnlineCount(io: Server): number {
  return io.sockets.sockets.size;
}

/**
 * Wire up matchmaking socket events for one client connection.
 * The first call to this function in the server lifetime also boots the
 * singleton QueueService and the online-count broadcast.
 *
 * `broadcastStateUpdate` is the callback used by the sim bot to push
 * game-state updates to real clients after each sim move. Passing it in
 * via this function (rather than importing it) avoids a circular dependency
 * between matchmaking/index.ts and server/src/index.ts.
 */
export function registerMatchmakingHandlers(
  io: Server,
  socket: Socket,
  _broadcastStateUpdate: (roomCode: string) => void,
): void {
  void _broadcastStateUpdate; // reserved for future use; sim loop now started by index.ts
  ioSingleton = io;
  const service = getOrCreateService(io);

  const connected = (socketId: string): boolean => io.sockets.sockets.has(socketId);
  const refreshOnline = (): void => { io.emit('queue:online', { online: getOnlineCount(io), queued: service.size() }); };

  socket.on('queue:join', async (payload: { userId?: string; username?: string; searchId?: unknown }, ack?: (resp: unknown) => void) => {
    let ticket: Ticket | null = null;
    try {
      const identity = resolveQueueIdentity(socket, payload);
      if (!identity.ok) {
        callable(ack)?.({
          ok: false,
          error: identity.error,
          online: getOnlineCount(io),
          queued: service.size(),
        });
        return;
      }
      const searchId = typeof payload?.searchId === 'string' && payload.searchId.length > 0 && payload.searchId.length <= 64
        ? payload.searchId
        : undefined;
      const book = getTicketBook();
      // Synchronous, before any await: this is what makes every later step able to tell whether it is still wanted.
      const opened = book.open({
        userId: identity.userId,
        username: identity.username,
        authenticated: identity.authenticated,
        socketId: socket.id,
        ...(searchId !== undefined ? { searchId } : {}),
      });
      if (!opened.ok) {
        callable(ack)?.({ ok: false, error: opened.reason, online: getOnlineCount(io), queued: service.size() });
        return;
      }
      if (opened.recovered) {
        // The same verified account came back on a new socket while its match was being made: hand it the match.
        const t = opened.ticket;
        if (t.state === 'offered' && t.offer) io.to(socket.id).emit('queue:matched', offerFor(t));
        callable(ack)?.({ ok: true, recovered: true, queueSize: service.size(), online: getOnlineCount(io), queued: service.size(), ...(searchId ? { searchId } : {}) });
        return;
      }
      ticket = opened.ticket;
      if (opened.replaced) {
        // A search of this account is already running (another tab, a socket the network has silently dropped): this one
        // replaces it and keeps its place in line.
        service.leaveUser(identity.userId);
        if (opened.replaced.socketId !== socket.id && connected(opened.replaced.socketId)) {
          io.to(opened.replaced.socketId).emit('queue:ended', { reason: 'replaced' });
        }
      }
      const [rating, blockedUserIds]: [number, ReadonlySet<string> | null | undefined] = identity.authenticated
        ? await Promise.all([
            fetchPlayerRating(identity.userId),
            listBlockCounterpartiesOrNull(identity.userId, 'queue:join'),
          ])
        : [DEFAULT_RATING, undefined];
      // Whatever happened while we waited (cancel, disconnect, a newer search) already ended or replaced the ticket:
      // this continuation created nothing, so there is nothing to undo.
      if (!book.isCurrent(ticket) || ticket.state !== 'resolving' || !socket.connected) {
        if (book.isCurrent(ticket) && !socket.connected) book.end(ticket, 'disconnected');
        callable(ack)?.({ ok: false, error: 'cancelled', online: getOnlineCount(io), queued: service.size() });
        return;
      }
      // Fail closed: a signed-in player whose blocks can't be read is not
      // queued at all (nothing to deadlock or retry in a loop); the client
      // shows a generic try-again and the player can search again.
      if (blockedUserIds === null) {
        book.end(ticket, 'unavailable');
        callable(ack)?.({ ok: false, error: 'queue_unavailable', online: getOnlineCount(io), queued: service.size() });
        return;
      }
      // The ticket is the owner now: an entry the queue still holds for this account is stale by definition.
      service.leaveUser(identity.userId);
      const result = service.join({
        socketId: socket.id,
        userId: identity.userId,
        username: identity.username,
        rating,
        isSim: false,
        joinedAtMs: ticket.joinedAtMs,
        // A replaced search keeps its place in line; its give-up clock has a fresh window of at least 30s.
        timeoutStartMs: requeueTimeoutStartMs(ticket.joinedAtMs, Date.now()),
        ...(blockedUserIds && blockedUserIds.size > 0 ? { blockedUserIds } : {}),
      });
      if (!result.ok) {
        book.end(ticket, 'aborted');
        if (matchmakingDebugEnabled()) {
          log.info({ reason: result.reason, ticketId: ticket.ticketId, socketId: socket.id }, '[debug] queue:join rejected');
        }
        callable(ack)?.({
          ok: false,
          error: result.reason,
          online: getOnlineCount(io),
          queued: service.size(),
        });
        return;
      }
      book.transition(ticket, 'queued', { });
      ticket.player = result.player;
      if (matchmakingDebugEnabled()) {
        log.info({
          ticketId: ticket.ticketId,
          socketId: socket.id,
          rating,
          authenticated: identity.authenticated,
          queueSize: service.size(),
          online: getOnlineCount(io),
        }, '[debug] queue:join accepted');
      }
      callable(ack)?.({
        ok: true,
        rating,
        queueSize: service.size(),
        online: getOnlineCount(io),
        queued: service.size(),
        ...(searchId ? { searchId } : {}),
      });

      // One immediate sweep so two players who join milliseconds apart do not
      // always wait for the next interval tick.
      service.tick();

      // Broadcast an immediate online-count update so the joining client
      // sees their own contribution to the count without waiting for the
      // 2s interval tick.
      refreshOnline();
    } catch (err) {
      const book = getTicketBook();
      if (ticket && book.isCurrent(ticket) && ticket.state === 'resolving') book.end(ticket, 'aborted');
      log.warn({ err: err instanceof Error ? err.message : err }, 'queue:join failed');
      callable(ack)?.({
        ok: false,
        error: 'internal',
        online: getOnlineCount(io),
        queued: service.size(),
      });
    }
  });

  socket.on('queue:leave', (_payload: unknown, ack?: (resp: unknown) => void) => {
    const book = getTicketBook();
    const t = book.bySocket(socket.id);
    if (!t) {
      callable(ack)?.({ ok: false });
      return;
    }
    if (t.state === 'offered') {
      // Leaving the search screen to enter the matched room looks exactly like this: it must not cancel the match.
      // Refusing an offer is `queue:decline`.
      callable(ack)?.({ ok: false, error: 'offered' });
      return;
    }
    // resolving / queued / reserving: the search is cancelled. A continuation still awaiting (the join, the reservation)
    // finds its ticket ended and sends no offer.
    service.leave(socket.id);
    book.end(t, 'left');
    refreshOnline();
    callable(ack)?.({ ok: true });
  });

  socket.on('queue:decline', async (payload: { roomCode?: unknown } | undefined, ack?: (resp: unknown) => void) => {
    try {
      const code = typeof payload?.roomCode === 'string' ? payload.roomCode.trim().toUpperCase() : '';
      const t = getTicketBook().bySocket(socket.id);
      // Only a participant of a match that has not dealt can refuse it.
      if (!code || !t || t.roomCode !== code || (t.state !== 'offered' && t.state !== 'reserving')) {
        callable(ack)?.({ ok: false, error: 'not_participant' });
        return;
      }
      if (rooms.peekRoom(code)?.state) {
        callable(ack)?.({ ok: false, error: 'already_started' });
        return;
      }
      getTicketBook().end(t, 'declined');
      // The decliner may already be seated: they are out of that room now.
      socket.leave(code);
      if (socket.data.roomId === code) socket.data.roomId = undefined;
      const outcome = await abortOffer(io, code, 'opponent_declined', { skipSocketId: socket.id });
      callable(ack)?.({ ok: outcome !== 'already_started', ...(outcome === 'already_started' ? { error: 'already_started' } : {}) });
      refreshOnline();
    } catch (err) {
      log.warn({ err: err instanceof Error ? err.message : err }, 'queue:decline failed');
      callable(ack)?.({ ok: false, error: 'internal' });
    }
  });

  socket.on('queue:status', (_payload: unknown, ack?: (resp: unknown) => void) => {
    const status = service.getStatus(socket.id);
    callable(ack)?.({ ok: true, status });
  });

  socket.on('queue:online', (_payload: unknown, ack?: (resp: unknown) => void) => {
    callable(ack)?.({ ok: true, online: getOnlineCount(io), queued: service.size() });
  });

  socket.on('disconnect', () => {
    const book = getTicketBook();
    const t = book.bySocket(socket.id);
    if (!t) return;
    if (t.state === 'offered') {
      // They may come straight back (a network blip): the one seat deadline (30s from the offer) still applies, whether or
      // not they are connected; if it passes with the room undealt the match is aborted and the other player requeued.
      t.socketGone = true;
      return;
    }
    service.leave(socket.id);
    book.end(t, 'disconnected');
    refreshOnline();
  });
}

let ticketSweepTimer: ReturnType<typeof setInterval> | null = null;
const TICKET_SWEEP_INTERVAL_MS = 2000;

function getOrCreateService(io: Server): QueueService {
  if (serviceSingleton) return serviceSingleton;
  serviceSingleton = new QueueService({
    isClosing: isProcessClosing,
    onMatched: (a, b) => { if (!isProcessClosing()) void trackProcessWork('match-reservation', () => handleMatched(io, a, b)); },
    onTimeout: (socketId) => {
      if (matchmakingDebugEnabled()) {
        log.info({ socketId }, '[debug] queue:timeout');
      }
      const book = getTicketBook();
      const t = book.bySocket(socketId);
      if (t && t.state === 'queued') book.end(t, 'timeout');
      io.to(socketId).emit('queue:timeout', { fallbackOffered: true });
    },
  });
  serviceSingleton.start();
  onProcessStop(() => serviceSingleton?.stop());

  if (!ticketSweepTimer) {
    ticketSweepTimer = processInterval('matchmaking-tickets', () => sweepTickets(io), TICKET_SWEEP_INTERVAL_MS);
    onProcessStop(() => {
      if (ticketSweepTimer) cancelProcessInterval(ticketSweepTimer);
      ticketSweepTimer = null;
    });
  }

  if (!onlineBroadcastTimer) {
    onlineBroadcastTimer = processInterval('matchmaking-presence', () => {
      const online = getOnlineCount(io);
      const queued = serviceSingleton!.size();
      // io.emit reaches every connected socket on every screen, not just the
      // matchmaking ones. The counts are unchanged most ticks, so only fan out
      // when they actually move. Clients that connect between changes get their
      // initial values from the `queue:online` request/ack path instead.
      if (
        lastBroadcastCounts
        && lastBroadcastCounts.online === online
        && lastBroadcastCounts.queued === queued
      ) {
        return;
      }
      lastBroadcastCounts = { online, queued };
      io.emit('queue:online', { online, queued });
    }, ONLINE_BROADCAST_INTERVAL_MS);
  }

  return serviceSingleton;
}

/** Every ticket state has a bounded lifetime; this is what enforces it (and the 30s seat deadline after an offer). */
let abandonRetryInFlight = false;

export async function sweepTickets(io: Server): Promise<void> {
  const book = getTicketBook();
  const aborts: Promise<unknown>[] = [];
  const aborting = new Set<string>();
  for (const t of book.expired()) {
    // The list is a snapshot: an abort earlier in this loop may already have requeued or ended this ticket.
    if (!book.isExpired(t)) continue;
    if (t.state === 'resolving') {
      serviceSingleton?.leave(t.socketId);
      book.end(t, 'expired');
      continue;
    }
    const code = t.roomCode;
    if (!code) { book.end(t, 'expired'); continue; }
    if (rooms.peekRoom(code)?.state) {
      // It dealt and nothing told the book (any start path): the tickets are simply done.
      endTicketsForStartedRoom(code);
      clearMatchedPair(code);
      continue;
    }
    if (aborting.has(code)) continue;
    aborting.add(code);
    // Rooms are torn down independently: one room waiting on its gameplay lock must not hold up every other deadline.
    aborts.push(abortOffer(io, code, t.state === 'offered' ? 'seat_timeout' : 'server_error').catch((err) => {
      log.warn({ roomCode: code, err: err instanceof Error ? err.message : err }, 'ticket sweep abort failed');
    }));
  }
  await Promise.all(aborts);
  // Deadlines first; the (slow, retried) abandon writes never delay them, and two sweeps never retry at once.
  if (!abandonRetryInFlight) {
    abandonRetryInFlight = true;
    try { await retryPendingAbandons(); } finally { abandonRetryInFlight = false; }
  }
}

/**
 * The matchmaking_matches row of a match that never dealt is marked abandoned (no winner, no rating change). The reservation
 * reaper used to retry this; the abort path deletes the room first, so it keeps a bounded retry of its own.
 */
const pendingAbandons = new Map<string, { attempts: number; nextAtMs: number }>();
const ABANDON_RETRY_DELAY_MS = 10_000;
const ABANDON_MAX_ATTEMPTS = 6;

async function abandonRow(matchId: string): Promise<void> {
  const prior = pendingAbandons.get(matchId);
  const attempts = (prior?.attempts ?? 0) + 1;
  try {
    await recordMatchEnd({
      matchId,
      status: 'abandoned',
      winnerId: null,
      playerARatingChange: null,
      playerBRatingChange: null,
      throwOnError: true,
    });
    pendingAbandons.delete(matchId);
  } catch (err) {
    if (attempts >= ABANDON_MAX_ATTEMPTS) {
      pendingAbandons.delete(matchId);
      log.error({ matchId, attempts, err: err instanceof Error ? err.message : err }, 'giving up marking an aborted match abandoned');
      return;
    }
    pendingAbandons.set(matchId, { attempts, nextAtMs: Date.now() + ABANDON_RETRY_DELAY_MS });
    log.warn({ matchId, attempts, err: err instanceof Error ? err.message : err }, 'marking an aborted match abandoned failed; will retry');
  }
}

async function retryPendingAbandons(): Promise<void> {
  const now = Date.now();
  for (const [matchId, st] of [...pendingAbandons]) {
    if (st.nextAtMs <= now) await abandonRow(matchId);
  }
}

export type AbortReason = 'opponent_declined' | 'opponent_left' | 'seat_timeout' | 'sync_failed' | 'server_error';

function offerFor(t: Ticket): MatchFoundPayload & { searchId?: string } {
  return { ...(t.offer as MatchFoundPayload), ...(t.searchId !== undefined ? { searchId: t.searchId } : {}) };
}

export type MatchmakingMatchAbortOutcome =
  | 'requeued'
  | 'already_started'
  | 'no_pair_recorded';

/**
 * Every live socket of each member that is seated in `code`: in the room channel (with the member's verified userId), named
 * by the room roster for that member, or the member's own ticket socket when it carries the room. A socket that belongs to
 * someone else is never returned.
 */
function collectSeatedSockets(
  io: Server,
  code: string,
  memberIds: ReadonlySet<string>,
  tickets: ReadonlyMap<string, Ticket>,
  skipSocketId?: string,
): Map<string, Socket[]> {
  const out = new Map<string, Map<string, Socket>>();
  const add = (userId: string, id: string | undefined): void => {
    if (!id || id === skipSocketId) return;
    const sk = io.sockets.sockets.get(id) as Socket | undefined;
    if (!sk || sk.connected === false) return;
    const m = out.get(userId) ?? new Map<string, Socket>();
    m.set(sk.id, sk);
    out.set(userId, m);
  };
  const channel = io.sockets.adapter?.rooms?.get(code);
  if (channel) {
    for (const id of channel) {
      const owner = (io.sockets.sockets.get(id) as Socket | undefined)?.data?.userId;
      if (typeof owner === 'string' && memberIds.has(owner)) add(owner, id);
    }
  }
  for (const seat of getRoomRoster(code)) {
    if (seat.userId && memberIds.has(seat.userId)) add(seat.userId, seat.socketId);
  }
  for (const [userId, t] of tickets) {
    const sk = io.sockets.sockets.get(t.socketId) as Socket | undefined;
    if (sk && sk.data?.roomId === code && (sk.data?.userId === undefined || sk.data.userId === userId)) add(userId, sk.id);
  }
  return new Map([...out].map(([u, m]) => [u, [...m.values()]]));
}

/**
 * The one teardown for a match that was reserved but must not deal: the reserved room is deleted, the
 * matchmaking_matches row is marked abandoned (no winner, no rating change: nothing was dealt), and every player of the
 * pair whose ticket is still live, on a socket that is still connected, goes back in the queue with their ORIGINAL wait
 * (never a reset clock, never an old socket id) and is told when they had already been given the offer. A player who is
 * gone, cancelled or declined is not requeued.
 *
 * Runs under the room's gameplay lock and re-checks `room.state` inside it, so a start that already began can never be
 * torn down half way, and an abort that won can never be followed by a deal. It does not tick() afterwards: a persist
 * outage would otherwise re-pair the same two players in a tight loop.
 */
async function abortOffer(
  io: Server,
  roomCode: string,
  reason: AbortReason,
  opts: { skipSocketId?: string } = {},
): Promise<MatchmakingMatchAbortOutcome> {
  const code = roomCode.trim().toUpperCase();
  return withRoomGameplayLock(code, async () => {
    const room = rooms.peekRoom(code);
    if (room?.state) {
      // The M3 start lock already dealt this room; requeueing now would pull two players out of a live game.
      log.warn({ roomCode: code, reason }, 'matchmaking abort ignored: match already started');
      clearMatchedPair(code);
      return 'already_started';
    }
    const book = getTicketBook();
    const pair = getMatchedPair(code);
    const tickets = new Map<string, Ticket>();
    for (const t of book.byRoom(code)) tickets.set(t.userId, t);
    if (!pair && tickets.size === 0) {
      // Hydrated shell (restart) or already consumed: the M5 reservation sweep owns it.
      log.warn({ roomCode: code, reason }, 'matchmaking abort: no pair recorded for room');
      return 'no_pair_recorded';
    }
    const matchId = room?.matchmakingMatchId;
    // Who is seated, found BEFORE the teardown clears the roster: a player who reconnected on a new socket and took the seat
    // through room:join never re-sent queue:join, so the ticket may still name a dead socket.
    const memberIds = new Set<string>([
      ...tickets.keys(),
      ...(pair ? [pair[0].userId, pair[1].userId] : []),
      ...(room?.matchmakingParticipantUserIds ?? []),
    ]);
    const seatedSockets = collectSeatedSockets(io, code, memberIds, tickets, opts.skipSocketId);
    // From here on the room must never be rebuilt from its (possibly still in_progress) row by a late room:join.
    markMatchmakingRoomAborted(code);
    // Drop the M5 tracking entry first: once the room is deleted the sweeper must never act on this code again.
    clearMatchmakingReservation(code);
    clearMatchedPair(code);
    if (room) {
      rooms.deleteRoom(code);
      // The room never dealt: drop its pending debounce and any row an earlier persist left, so a restart-time hydration can't
      // resurrect it. (A write already in flight cleans up after itself: see persistLiveRoomSessionNow.)
      cancelScheduledLiveRoomPersistence(code);
      void deleteLiveRoomSession(code);
    }
    clearRoomMetadata(code);

    const told = new Set<string>();
    // Every seated socket of every member: leave the deleted room, forget the seat, and say the match is void. A socket is
    // told once however many rules matched it, and only ever for the account it belongs to.
    for (const sockets of seatedSockets.values()) {
      for (const sk of sockets) {
        sk.leave(code);
        if (sk.data?.roomId === code) sk.data.roomId = undefined;
        if (sk.data) sk.data.playerId = undefined;
        if (told.has(sk.id)) continue;
        told.add(sk.id);
        io.to(sk.id).emit('queue:offer_cancelled', { roomCode: code, reason, requeued: false });
        // The live match screen already knows how to leave a room whose match is over (clear the saved room, go back to the
        // multiplayer lobby, show a notice), old clients included: it is the existing abandoned-match event, sent for a
        // match that never dealt, so no winner, forfeit or rating is implied.
        io.to(sk.id).emit('room:match_abandoned', {
          roomCode: code,
          abandonedUserId: null,
          winnerId: null,
          // A match that never dealt: no winner, no forfeit, no rating. `neverDealt` lets a current client say so in its own
          // title; a client that predates it shows this message under its fixed 'Opponent left the game' title.
          neverDealt: true,
          message: NEVER_DEALT_MESSAGE,
          isTournament: false,
        });
      }
    }
    for (const userId of memberIds) {
      const t = book.get(userId);
      if (!t || t.roomCode !== code) continue;
      const hadOffer = t.offer !== undefined;
      const sk = io.sockets.sockets.get(t.socketId);
      // A player with a seated socket has left the search screen for the room and is NOT requeued (they search again from
      // the lobby); their ticket socket, if it is a different live one, is only told the offer is over.
      if ((seatedSockets.get(userId)?.length ?? 0) > 0) {
        book.end(t, 'aborted');
        if (sk && !told.has(sk.id)) {
          told.add(sk.id);
          sk.leave(code);
          io.to(sk.id).emit('queue:offer_cancelled', { roomCode: code, reason, requeued: false });
        }
        continue;
      }
      if (sk) sk.leave(code);
      if (t.state === 'ended' || !t.player || t.socketGone || !sk) {
        book.end(t, 'aborted');
        continue;
      }
      if (reason === 'seat_timeout' && hadOffer) {
        // They were offered a match 30s ago and never seated: the server cannot tell whether they are still on the search
        // screen (a client that accepted and moved on listens to nothing). Requeueing them could pair a ghost over and over;
        // they are told and search again if they are still here.
        book.end(t, 'aborted');
        io.to(t.socketId).emit('queue:offer_cancelled', { roomCode: code, reason, requeued: false });
        continue;
      }
      book.transition(t, 'queued');
      t.roomCode = undefined;
      t.offer = undefined;
      t.deadlineMs = undefined;
      serviceSingleton?.leaveUser(userId);
      serviceSingleton?.join({
        socketId: t.socketId,
        userId: t.userId,
        username: t.username,
        rating: t.player.rating,
        isSim: false,
        joinedAtMs: t.joinedAtMs,
        timeoutStartMs: requeueTimeoutStartMs(t.joinedAtMs, Date.now()),
        ...(t.player.blockedUserIds ? { blockedUserIds: t.player.blockedUserIds } : {}),
      });
      if (hadOffer) io.to(t.socketId).emit('queue:offer_cancelled', { roomCode: code, reason, requeued: true });
      log.info({ ticketId: t.ticketId, roomCode: code, reason }, 'requeued after aborted match');
    }
    if (matchId) await abandonRow(matchId);
    return 'requeued';
  });
}

/**
 * M6: abort a matchmaking match that was created but must not be dealt (the socket-sync timeout, or a seat that never
 * came). Same teardown as every other abort; see abortOffer.
 */
export async function abortMatchmakingMatchAndRequeue(
  roomCode: string,
  reason: string,
): Promise<MatchmakingMatchAbortOutcome> {
  if (!serviceSingleton) return 'no_pair_recorded';
  const abortReason: AbortReason = reason === 'match_sync_failed' ? 'sync_failed' : 'server_error';
  return abortOffer(ioSingleton!, roomCode, abortReason);
}

let ioSingleton: Server | null = null;

export async function handleMatched(io: Server, a: QueuedPlayer, b: QueuedPlayer): Promise<void> {
  ioSingleton = io;
  const book = getTicketBook();
  const ta = book.adopt(a);
  const tb = book.adopt(b);
  const requeueHuman = (t: Ticket, p: QueuedPlayer): void => {
    // A pair that never became a room: put whoever is still searching back, with their original wait.
    if (!book.isCurrent(t) || t.state === 'ended' || !io.sockets.sockets.has(t.socketId)) { book.end(t, 'aborted'); return; }
    book.transition(t, 'queued');
    t.roomCode = undefined;
    serviceSingleton?.leaveUser(t.userId);
    serviceSingleton?.join({
      socketId: t.socketId, userId: t.userId, username: t.username, rating: p.rating, isSim: false,
      joinedAtMs: t.joinedAtMs, timeoutStartMs: requeueTimeoutStartMs(t.joinedAtMs, Date.now()),
      ...(p.blockedUserIds ? { blockedUserIds: p.blockedUserIds } : {}),
    });
  };
  if (isForbiddenMatchmakingPlayer(a) || isForbiddenMatchmakingPlayer(b)) {
    log.warn({
      a: { userId: a.userId, username: a.username, isSim: a.isSim },
      b: { userId: b.userId, username: b.username, isSim: b.isSim },
    }, 'aborted quick match: synthetic seat in pair (humans-only queue)');
    if (!isForbiddenMatchmakingPlayer(a)) requeueHuman(ta, a); else book.end(ta, 'aborted');
    if (!isForbiddenMatchmakingPlayer(b)) requeueHuman(tb, b); else book.end(tb, 'aborted');
    serviceSingleton?.tick();
    return;
  }

  let code: string | null = null;
  try {
    // Both must still be searching, on a live socket, at this instant (the queue removed them a moment ago).
    const stillHere = (t: Ticket): boolean => book.isCurrent(t) && io.sockets.sockets.has(t.socketId);
    if (!stillHere(ta) || !stillHere(tb)) {
      requeueHuman(ta, a);
      requeueHuman(tb, b);
      return;
    }
    code = makeRoomCode();
    // The pair and the tickets are bound to the code BEFORE anything can throw, so every failure from here on goes through
    // the one abort path and puts both players back (an unrecorded pair would strand them).
    // M6: keep the pair until the match actually deals, so any later start failure can requeue these two.
    recordMatchedPair(code, a, b);
    book.transition(ta, 'reserving', { roomCode: code });
    book.transition(tb, 'reserving', { roomCode: code });
    ta.player = a;
    tb.player = b;
    rooms.createReservedRoom(code, { winningScore: 60 });
    // M5: from this instant the room is an empty reservation — track it so it
    // cannot leak if neither player ever seats.
    markMatchmakingReservation(code);

    // Throws after bounded retries when the matchmaking_matches row cannot be written (M2).
    const record = await recordMatchStart({ roomCode: code, a, b });
    const room = rooms.peekRoom(code);
    if (!room) {
      // An abort (the reserving-ticket expiry, a decline) won while the row was being written: the room is gone and the
      // players already handled, but the row it never knew about is still in_progress.
      await abandonRow(record.id);
      return;
    }
    if (room) {
      room.matchmakingMatchId = record.id;
      // M4: only these two identities may attach to this quick-match shell.
      room.matchmakingParticipantUserIds = [a.userId, b.userId];
      emitMpAuthorityFunnel('private_lobby_created', {
        roomCode: code,
        sourceType: 'quick',
        extra: { matchmakingMatchId: record.id },
      });
    }

    // Whatever happened during the await (a cancel, a disconnect, a replaced search, the process closing) is decided
    // HERE, before anything is sent: an offer goes to two players who are both still here, or to nobody.
    const reserved = (t: Ticket): boolean => book.isCurrent(t) && t.state === 'reserving' && t.roomCode === code;
    if (!reserved(ta) || !reserved(tb) || !stillHere(ta) || !stillHere(tb) || !room || isProcessClosing()) {
      await abortOffer(io, code, 'opponent_left');
      return;
    }

    const deadlineMs = Date.now() + OFFER_SEAT_DEADLINE_MS;
    const aPayload: MatchFoundPayload = {
      roomCode: code,
      opponent: { userId: b.userId, username: b.username, rating: b.rating, isSim: b.isSim },
      yourRating: a.rating,
      countdownMs: MATCH_FOUND_COUNTDOWN_MS,
    };
    const bPayload: MatchFoundPayload = {
      roomCode: code,
      opponent: { userId: a.userId, username: a.username, rating: a.rating, isSim: a.isSim },
      yourRating: b.rating,
      countdownMs: MATCH_FOUND_COUNTDOWN_MS,
    };
    book.transition(ta, 'offered', { offer: aPayload, deadlineMs });
    book.transition(tb, 'offered', { offer: bPayload, deadlineMs });
    io.to(ta.socketId).emit('queue:matched', offerFor(ta));
    io.to(tb.socketId).emit('queue:matched', offerFor(tb));
    if (matchmakingDebugEnabled()) {
      log.info({ roomCode: code, tickets: [ta.ticketId, tb.ticketId] }, '[debug] queue:matched emitted');
    }
    // The sim move loop is started by the auto-start hook in room:join once
    // the game state actually exists. Nothing to do here for sim cases —
    // handleMatched only prepares the room + DB record.
  } catch (err) {
    log.warn({ roomCode: code, err: err instanceof Error ? err.message : err }, 'handleMatched failed — tearing down partial room and requeueing');
    if (code) {
      await abortOffer(io, code, 'server_error').catch(() => undefined);
    } else {
      requeueHuman(ta, a);
      requeueHuman(tb, b);
    }
  }
}

/** Test-only: stop queue singleton / online broadcast between vitest cases. */
export function resetMatchmakingRuntimeForTests(): void {
  if (serviceSingleton) {
    serviceSingleton.stop();
    serviceSingleton = null;
  }
  if (onlineBroadcastTimer) {
    cancelProcessInterval(onlineBroadcastTimer);
    onlineBroadcastTimer = null;
    lastBroadcastCounts = null;
  }
  if (ticketSweepTimer) {
    cancelProcessInterval(ticketSweepTimer);
    ticketSweepTimer = null;
  }
  ioSingleton = null;
  pendingAbandons.clear();
  resetAbortedMatchmakingRoomsForTests();
  resetTicketBookForTests();
  resetMatchedPairsForTests();
}

/** Test-only: queue singleton after `registerMatchmakingHandlers` / `ensureMatchmakingServiceForTests`. */
export function getMatchmakingQueueServiceForTests(): QueueService | null {
  return serviceSingleton;
}

/** Test-only: boot the queue singleton without needing a full socket session. */
export function ensureMatchmakingServiceForTests(io: Server): QueueService {
  ioSingleton = io;
  return getOrCreateService(io);
}
