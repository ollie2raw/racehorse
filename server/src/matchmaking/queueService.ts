import { processInterval, cancelProcessInterval } from '../platform/processLifecycle';
import { childLogger } from '../logger';
import type { MatchedPair, QueuedPlayer, QueueStatusEvent } from './types';
import { findPairs, ratingWindowMsAt } from './pairing';
import { isForbiddenMatchmakingPlayer } from './forbiddenQueuePlayer';

const log = childLogger('matchmaking:queue');

export type QueueServiceOptions = {
  onMatched: (a: QueuedPlayer, b: QueuedPlayer) => void;
  onTimeout: (socketId: string) => void;
  tickIntervalMs?: number;
  timeoutAfterMs?: number;
  /** While true the process is shutting down: nobody is paired (a pair removed from the queue and then dropped would be silently lost). */
  isClosing?: () => boolean;
};

/** `joinedAtMs` lets a re-queue (an aborted match, a replaced search) keep the player's original wait. */
export type JoinInput = Omit<QueuedPlayer, 'joinedAtMs'> & { joinedAtMs?: number };

export type JoinResult =
  | { ok: true; player: QueuedPlayer }
  | { ok: false; reason: 'already_queued' | 'synthetic_forbidden' };

/**
 * In-memory matchmaking queue. Single instance per server process.
 *
 * Lifecycle:
 *   const svc = new QueueService({ onMatched, onTimeout });
 *   svc.start();   // begins the 1s sweep
 *   svc.join({ socketId, userId, username, rating, isSim });
 *   svc.leave(socketId);
 *   svc.stop();    // tests should always call this in afterEach
 */
export class QueueService {
  private players = new Map<string, QueuedPlayer>(); // by socketId
  private byUserId = new Map<string, string>();      // userId -> socketId
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly opts: Required<QueueServiceOptions>;

  constructor(opts: QueueServiceOptions) {
    this.opts = {
      isClosing: opts.isClosing ?? (() => false),
      tickIntervalMs: opts.tickIntervalMs ?? 2000,
      timeoutAfterMs: opts.timeoutAfterMs ?? 90_000,
      onMatched: opts.onMatched,
      onTimeout: opts.onTimeout,
    };
  }

  start(): void {
    if (this.timer) return;
    this.timer = processInterval('matchmaking', () => this.tick(), this.opts.tickIntervalMs);
  }

  stop(): void {
    if (this.timer) {
      cancelProcessInterval(this.timer);
      this.timer = null;
    }
  }

  size(): number {
    return this.players.size;
  }

  list(): QueuedPlayer[] {
    return Array.from(this.players.values());
  }

  join(input: JoinInput): JoinResult {
    if (isForbiddenMatchmakingPlayer(input)) {
      return { ok: false, reason: 'synthetic_forbidden' };
    }
    if (this.byUserId.has(input.userId)) {
      return { ok: false, reason: 'already_queued' };
    }
    const player: QueuedPlayer = { ...input, joinedAtMs: input.joinedAtMs ?? Date.now() };
    this.players.set(player.socketId, player);
    this.byUserId.set(player.userId, player.socketId);
    return { ok: true, player };
  }

  leave(socketId: string): boolean {
    const p = this.players.get(socketId);
    if (!p) return false;
    this.players.delete(socketId);
    this.byUserId.delete(p.userId);
    return true;
  }

  /** Drop whatever entry an account holds, whichever socket it is on (a replaced search, a half-open old socket). */
  leaveUser(userId: string): boolean {
    const socketId = this.byUserId.get(userId);
    return socketId !== undefined && this.leave(socketId);
  }

  getStatus(socketId: string): QueueStatusEvent | null {
    const p = this.players.get(socketId);
    if (!p) return null;
    const elapsedMs = Date.now() - p.joinedAtMs;
    return {
      state: 'searching',
      elapsedMs,
      windowWidth: ratingWindowMsAt(elapsedMs),
      queueSize: this.players.size,
    };
  }

  /** Exposed for test-driving; production code calls this on the interval. */
  tick(): void {
    const now = Date.now();
    for (const socketId of [...this.players.keys()]) {
      const p = this.players.get(socketId);
      if (p && isForbiddenMatchmakingPlayer(p)) {
        this.leave(socketId);
      }
    }
    const players = Array.from(this.players.values());
    if (process.env.MATCHMAKING_DEBUG === '1' && players.length > 0) {
      log.info({
        queueSize: players.length,
        players: players.map((p) => ({
          socketId: p.socketId,
          userId: p.userId,
          rating: p.rating,
          waitedMs: now - p.joinedAtMs,
        })),
      }, '[debug] tick');
    }
    const pairs: MatchedPair[] = this.opts.isClosing() ? [] : findPairs(players, now);
    for (const pair of pairs) {
      this.leave(pair.a.socketId);
      this.leave(pair.b.socketId);
      this.opts.onMatched(pair.a, pair.b);
    }
    // Timeout players who have waited past the threshold and have not yet been matched.
    const stragglers = Array.from(this.players.values());
    for (const p of stragglers) {
      if (now - p.joinedAtMs >= this.opts.timeoutAfterMs) {
        this.leave(p.socketId);
        this.opts.onTimeout(p.socketId);
      }
    }
  }
}
