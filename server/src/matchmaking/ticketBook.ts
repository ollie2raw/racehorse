import { randomUUID } from 'crypto';
import { childLogger } from '../logger';
import type { MatchFoundPayload, QueuedPlayer } from './types';

const log = childLogger('matchmaking:ticket');

/**
 * One ticket per account that is searching for, or has been given, a quick match. It is the single owner of "is this
 * player still looking, and on which socket": the queue, the in-flight join, the reserved room and the offer all hang
 * off it, so a stale continuation can ask one question (`isCurrent`) after any await and do nothing when it is false.
 *
 *   resolving -> queued -> reserving -> offered -> ended
 *        \_________\___________\___________\______/   (cancel, disconnect, replace, expiry, start)
 *
 * - resolving: queue:join accepted, rating / blocks being read (an await). Not in the queue yet.
 * - queued: in the pairing queue.
 * - reserving: paired; the room and the matchmaking_matches row are being created. NO offer has been sent.
 * - offered: queue:matched was sent. Ends when the room starts (both seated) or the offer is aborted.
 *
 * In-memory and per process by design (like the queue itself): a deploy overlap is not covered, see the module notes
 * in matchmaking/index.ts.
 */
export type TicketState = 'resolving' | 'queued' | 'reserving' | 'offered' | 'ended';

export type TicketEndReason =
  | 'left'
  | 'disconnected'
  | 'replaced'
  | 'expired'
  | 'timeout'
  | 'started'
  | 'declined'
  | 'aborted'
  | 'unavailable';

export type Ticket = {
  ticketId: string;
  userId: string;
  username: string;
  /** Verified account (true) or a client-asserted guest id (false). Only a verified account may take over a ticket. */
  authenticated: boolean;
  socketId: string;
  /** Echoed back to the client so it can tell which of its searches an offer belongs to. */
  searchId?: string;
  /** First time this account asked; kept across replacement and re-queue so a retry never resets the wait. */
  joinedAtMs: number;
  state: TicketState;
  stateSinceMs: number;
  /** The queue entry (rating, blocks) once resolved. */
  player?: QueuedPlayer;
  roomCode?: string;
  /** When an offered ticket is aborted if the room has not started. */
  deadlineMs?: number;
  /** The offer, kept so a same-account reconnect can be handed it again. */
  offer?: MatchFoundPayload;
  socketGone?: boolean;
};

export const TICKET_RESOLVE_TTL_MS = 30_000;
export const TICKET_RESERVE_TTL_MS = 45_000;
/** How long both players have, after an offer, to seat and start. */
export const OFFER_SEAT_DEADLINE_MS = 30_000;
/** After the offered player's socket drops, the room is aborted this soon unless they come back. */
export const OFFER_DISCONNECT_GRACE_MS = 10_000;

export type OpenInput = {
  userId: string;
  username: string;
  authenticated: boolean;
  socketId: string;
  searchId?: string;
};

export type OpenResult =
  | { ok: true; ticket: Ticket; replaced: Ticket | null; recovered: false }
  | { ok: true; ticket: Ticket; replaced: null; recovered: true }
  | { ok: false; reason: 'already_queued' };

export class TicketBook {
  private byUser = new Map<string, Ticket>();

  constructor(private readonly now: () => number = Date.now) {}

  size(): number {
    return this.byUser.size;
  }

  list(): Ticket[] {
    return [...this.byUser.values()];
  }

  get(userId: string): Ticket | undefined {
    return this.byUser.get(userId);
  }

  bySocket(socketId: string): Ticket | undefined {
    for (const t of this.byUser.values()) if (t.socketId === socketId) return t;
    return undefined;
  }

  byRoom(roomCode: string): Ticket[] {
    const code = roomCode.trim().toUpperCase();
    return [...this.byUser.values()].filter((t) => t.roomCode === code);
  }

  /** The one question every continuation asks after an await. */
  isCurrent(ticket: Ticket): boolean {
    return ticket.state !== 'ended' && this.byUser.get(ticket.userId) === ticket;
  }

  transition(ticket: Ticket, next: TicketState, extra?: Partial<Pick<Ticket, 'roomCode' | 'deadlineMs' | 'offer'>>): void {
    const from = ticket.state;
    ticket.state = next;
    ticket.stateSinceMs = this.now();
    if (extra) Object.assign(ticket, extra);
    log.info({ ticketId: ticket.ticketId, from, to: next, roomCode: ticket.roomCode }, 'ticket transition');
  }

  /**
   * Start (or take over, or recover) a ticket for an account.
   * - nothing held: a new `resolving` ticket.
   * - held while resolving/queued: a verified account replaces its own ticket (a second tab, a reconnect on a new
   *   socket, a half-open old socket) and KEEPS joinedAtMs. A guest id is client-asserted, so it never replaces
   *   anything and is refused: nobody can displace another socket's search by claiming its id.
   * - held while reserving/offered: only the same verified account may take it over, and only to recover that match:
   *   the ticket is rebound to the new socket and the offer is re-sent by the caller.
   */
  open(input: OpenInput): OpenResult {
    const existing = this.byUser.get(input.userId);
    const now = this.now();
    if (!existing) return { ok: true, ticket: this.create(input, now), replaced: null, recovered: false };
    if (!(input.authenticated && existing.authenticated)) return { ok: false, reason: 'already_queued' };
    if (existing.state === 'reserving' || existing.state === 'offered') {
      existing.socketId = input.socketId;
      existing.socketGone = false;
      if (input.searchId !== undefined) existing.searchId = input.searchId;
      if (existing.state === 'offered' && existing.deadlineMs !== undefined) {
        existing.deadlineMs = Math.max(existing.deadlineMs, now + OFFER_DISCONNECT_GRACE_MS);
      }
      log.info({ ticketId: existing.ticketId, state: existing.state }, 'ticket recovered on a new socket');
      return { ok: true, ticket: existing, replaced: null, recovered: true };
    }
    this.end(existing, 'replaced');
    return { ok: true, ticket: this.create(input, now, existing.joinedAtMs), replaced: existing, recovered: false };
  }

  private create(input: OpenInput, now: number, joinedAtMs = now): Ticket {
    const ticket: Ticket = {
      ticketId: randomUUID(),
      userId: input.userId,
      username: input.username,
      authenticated: input.authenticated,
      socketId: input.socketId,
      ...(input.searchId !== undefined ? { searchId: input.searchId } : {}),
      joinedAtMs,
      state: 'resolving',
      stateSinceMs: now,
    };
    this.byUser.set(ticket.userId, ticket);
    log.info({ ticketId: ticket.ticketId, from: null, to: 'resolving' }, 'ticket transition');
    return ticket;
  }

  /** A queue entry that was added without going through queue:join (tests, legacy callers): give it a ticket. */
  adopt(player: QueuedPlayer): Ticket {
    const existing = this.byUser.get(player.userId);
    if (existing && existing.state !== 'ended') return existing;
    const now = this.now();
    const ticket: Ticket = {
      ticketId: randomUUID(),
      userId: player.userId,
      username: player.username,
      authenticated: !player.isSim && /^[0-9a-f-]{36}$/i.test(player.userId),
      socketId: player.socketId,
      joinedAtMs: player.joinedAtMs,
      state: 'queued',
      stateSinceMs: now,
      player,
    };
    this.byUser.set(ticket.userId, ticket);
    return ticket;
  }

  end(ticket: Ticket, reason: TicketEndReason): boolean {
    if (ticket.state === 'ended') return false;
    const from = ticket.state;
    ticket.state = 'ended';
    ticket.stateSinceMs = this.now();
    if (this.byUser.get(ticket.userId) === ticket) this.byUser.delete(ticket.userId);
    log.info({ ticketId: ticket.ticketId, from, to: 'ended', reason, roomCode: ticket.roomCode }, 'ticket transition');
    return true;
  }

  /** End every ticket attached to a room (the room dealt). */
  endRoom(roomCode: string, reason: TicketEndReason): number {
    let n = 0;
    for (const t of this.byRoom(roomCode)) if (this.end(t, reason)) n += 1;
    return n;
  }

  /** Has this ticket outlived its state's bound right now? (Re-asked after every await: an abort may have changed it.) */
  isExpired(t: Ticket): boolean {
    const now = this.now();
    if (!this.isCurrent(t)) return false;
    if (t.state === 'resolving') return now - t.stateSinceMs >= TICKET_RESOLVE_TTL_MS;
    if (t.state === 'reserving') return now - t.stateSinceMs >= TICKET_RESERVE_TTL_MS;
    if (t.state === 'offered') return t.deadlineMs !== undefined && now >= t.deadlineMs;
    return false;
  }

  /** Tickets that have outlived their state's bound. The caller decides how to tear each one down. */
  expired(): Ticket[] {
    return [...this.byUser.values()].filter((t) => this.isExpired(t));
  }

  reset(): void {
    this.byUser.clear();
  }
}

let book: TicketBook = new TicketBook();

export function getTicketBook(): TicketBook {
  return book;
}

/** A matchmaking room dealt: its tickets are done. Safe to call for any room code. */
export function endTicketsForStartedRoom(roomCode: string): void {
  book.endRoom(roomCode, 'started');
}

export function resetTicketBookForTests(now?: () => number): TicketBook {
  book = new TicketBook(now);
  return book;
}
