import type { Server, Socket } from 'socket.io';
import { appendRoomEvent } from '../roomEvents';
import { getRoom, type Room } from '../rooms';
import { authorizeMatchParticipant } from '../scheduledTournament/tournamentAuth';
import { applyMatchResult } from '../scheduledTournament/engine';
import { recordMatchEnd } from '../matchmaking/persistence';
import {
  clearReconnectSeatsForRoom,
  getRoomPlayersWithFallback,
  getRoomRoster,
  requireRoomSessionHandlerDeps,
} from './roomSession';
import type { RealtimeRatingResult } from '../ranking/periodService';
import { completeRatedForfeit } from './ratedForfeitCompletion';
import { getLiveRoomWriterEpoch, persistLiveRoomSessionNow } from './roomLivePersistence';
import { ForfeitSupersededError, verifyForfeitOwnership } from './forfeitOwnershipGuard';
import { markRoomDurabilityPending } from './roomDurability';
import { childLogger } from '../logger';
import {
  GAME_OVER_PERSIST_MAX_ATTEMPTS,
  GAME_OVER_PERSIST_RETRY_DELAYS_MS,
  TOURNAMENT_FORFEIT_RESULT_PERSIST_FAILED_MESSAGE,
} from './gameOverPersistPolicy';
import { emitMpAuthorityFunnel } from './mpAuthorityTelemetry';
import { withRatingCompletion } from '../ranking/ratingCutoverGate';
import { isAnyTournamentRoom } from './roomKind';
import {
  claimTerminalOutcome,
  emitTerminalClaimRefused,
  getTerminalOutcomeClaim,
  releaseTerminalOutcomeClaim,
  type TerminalOutcomeClaim,
} from './terminalOutcomeClaim';

const log = childLogger('room-forfeit');

export type ForfeitLeavingPlayer = {
  id: string;
  username: string;
  userId: string | null;
};

/**
 * The write-ahead intent was refused by the room_live_sessions database fence (this process is a
 * stale writer, or the stored row is already terminal / owes its completion). Mirrors
 * FENCED_LIVE_SESSION_WRITE in roomLivePersistence.ts, whose failure text is what lands in
 * `room.durability.lastError` for a fenced write.
 */
const LIVE_SESSION_FENCE_ERROR =
  /room_live_session_(?:stale_writer|stale_write|stale_generation|retired_match|terminal_regression|owes_completion)(?![a-z_])/;

function intentWriteWasFenced(room: Room): boolean {
  const { status, lastError } = room.durability;
  return status === 'failed' && typeof lastError === 'string' && LIVE_SESSION_FENCE_ERROR.test(lastError);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function emitTournamentForfeitApplyFailed(
  io: Server,
  room: Room,
  err: unknown,
): void {
  const errorMessage = err instanceof Error ? err.message : String(err);
  emitMpAuthorityFunnel('private_game_over_persist_failed', {
    roomCode: room.code,
    failureCode: 'room_persistence_failed',
    sequence: room.state?.sequence ?? null,
    extra: {
      matchId: room.matchId,
      scheduledTournamentMatchId: room.scheduledTournamentMatchId ?? null,
      attempts: GAME_OVER_PERSIST_MAX_ATTEMPTS,
      error: errorMessage,
      kind: 'tournament_forfeit_apply',
    },
  });
  io.to(room.code).emit('match:result_persist_failed', {
    roomCode: room.code,
    matchId: room.matchId,
    sourceMatchId: room.matchId,
    sequence: room.state?.sequence ?? null,
    message: TOURNAMENT_FORFEIT_RESULT_PERSIST_FAILED_MESSAGE,
  });
  log.warn(
    {
      roomCode: room.code,
      matchId: room.matchId,
      scheduledTournamentMatchId: room.scheduledTournamentMatchId ?? null,
      error: errorMessage,
    },
    'tournament forfeit apply gave up after retries',
  );
}

/**
 * Marks a match as forfeited. No-op when already abandoned, game over, or a
 * tournament forfeit apply is already pending/failed.
 *
 * Terminal arbitration: the first synchronous guard+claim wins (see terminalOutcomeClaim.ts); a
 * forfeit and the normal game over, or two forfeits, can never both finalize one matchId in this
 * process. Callers need not hold the room gameplay lock for this: the claim is taken before any
 * await, and act() refuses once `abandonedAt` is latched.
 *
 * Cross-instance (there is NO room lease; ops assumes one instance), what is and is not true:
 *  - at-most-once RATING holds even if two instances both forfeit the same room: ranked_games is
 *    unique on (player_id, source_match_id), insertRankedGameIdempotent ignores duplicates, and
 *    commit_glicko_game_update locks FOR UPDATE and answers ranked_already_processed.
 *  - the write-ahead intent below is fenced by the writer epoch, so a stale instance cannot
 *    terminalize the room row; we abort before ranked rows and the client event in that case.
 *  - NOT guaranteed: a single authoritative expiry across instances. Sockets are per instance, so
 *    each instance runs its own timers and can emit its own room:match_abandoned to its own
 *    sockets; only a lease or a shared claim row (a migration) would make that exactly-once.
 *  - guest-vs-account (unrated) forfeits write no intent, so they are not fenced.
 * Does not remove the seat — leaveTrackedRoom does that after forfeit.
 *
 * Tournament (G2): `abandonedAt` is latched only after durable applyMatchResult.
 */
function accountId(id: string | null): string | null {
  return id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
}

export async function applyActiveMatchForfeit(
  ...args: Parameters<typeof applyActiveMatchForfeitOnce>
): Promise<{ winnerUserId: string | null } | null> {
  const room = getRoom(args[2]);
  const roster = getRoomRoster(room.code);
  const rated = room.players.length === 2 && room.players.every((seatId) =>
    accountId(roster.find((player) => player.id === seatId)?.userId ?? null));
  if (
    !isAnyTournamentRoom(room) &&
    rated &&
    !room.abandonedAt &&
    !room.state?.gameOver &&
    !getTerminalOutcomeClaim(room)
  ) {
    // Forfeit is also a completion. Enter before latching abandon state or
    // inserting ranked rows, so drain cannot miss an active legacy writer.
    return withRatingCompletion('room_forfeit', () => applyActiveMatchForfeitOnce(...args));
  }
  return applyActiveMatchForfeitOnce(...args);
}

async function applyActiveMatchForfeitOnce(
  io: Server,
  socket: Socket,
  roomCode: string,
  abandoningPlayer: ForfeitLeavingPlayer,
  forfeitReason: 'manual' | 'disconnect_timeout' | 'missed_turns' = 'manual',
  /**
   * Optional liveness re-check for 'disconnect_timeout' and (non-tournament) 'missed_turns' callers (ignored for manual and
   * tournaments). Called synchronously, no await, immediately before the terminal claim and the
   * non-tournament abandon latch; false means the premise of the forfeit no longer holds (e.g.
   * the seat reconnected during the rating-cutover fence await) and nothing is claimed/latched.
   */
  guard?: () => boolean,
): Promise<{ winnerUserId: string | null } | null> {
  const handlerDeps = requireRoomSessionHandlerDeps();
  const room = getRoom(roomCode);

  // TERMINAL ARBITRATION. Everything from this guard to the claim below is synchronous (no await),
  // so exactly one terminal path wins per match, decided in-process and not by the database:
  //  - game over already flipped in memory  -> the normal game over owns the match;
  //  - abandoned / tournament apply pending -> another forfeit owns it;
  //  - any claim for this matchId           -> whoever took it owns it.
  const refusedAs = (why: string, held?: TerminalOutcomeClaim | null) => {
    emitTerminalClaimRefused(room, { kind: 'forfeit', reason: forfeitReason }, why, held);
    return null;
  };
  if (room.state?.gameOver) return refusedAs('game_over');
  if (room.abandonedAt) return refusedAs('already_abandoned');
  if (
    room.tournamentForfeitApplyStatus === 'pending' ||
    room.tournamentForfeitApplyStatus === 'failed'
  ) {
    return refusedAs('tournament_forfeit_apply_blocking');
  }
  if (
    guard &&
    (forfeitReason === 'disconnect_timeout' || forfeitReason === 'missed_turns') &&
    !room.scheduledTournamentMatchId &&
    !guard()
  ) {
    return refusedAs('guard_failed');
  }
  const taken = claimTerminalOutcome(room, 'forfeit', forfeitReason);
  if (!taken.claimed) return refusedAs('claim_held', taken.held);
  const claim = taken.claim;

  // Everything between the claim and the abandon latch is synchronous. If any of it throws, the
  // claim must not stay held (every later attempt would read claim_held forever): release it and
  // rethrow so the caller's existing error handling runs. After a successful latch nothing here applies.
  let authenticatedUserId: string | null;
  let roster: ReturnType<typeof getRoomRoster>;
  let opponentSeatId: string | null;
  let opponentPlayer: { userId: string | null } | null;
  try {
    authenticatedUserId =
      handlerDeps.normalizeUserId(abandoningPlayer.userId ?? socket.data?.userId);
    const rosterCached = getRoomRoster(roomCode);
    roster =
      rosterCached.length > 0 ? rosterCached : getRoomPlayersWithFallback(roomCode, room.players);

    opponentSeatId = room.players.find((seatId) => seatId !== abandoningPlayer.id) ?? null;
    opponentPlayer =
      opponentSeatId
        ? roster.find((player) => player.id === opponentSeatId)
          ?? { id: opponentSeatId, socketId: '', username: 'Opponent', userId: null }
        : null;
  } catch (err) {
    releaseTerminalOutcomeClaim(room, claim);
    throw err;
  }

  const nowIso = new Date().toISOString();
  let winnerUserId = opponentPlayer?.userId ?? null;

  if (room.scheduledTournamentMatchId) {
    room.tournamentForfeitApplyStatus = 'pending';

    // Who left decides who wins, so an unresolved leaver cannot be allowed to
    // fall through to a default: a null userId (guest seat, or an identity lost
    // on the disconnect-timeout path) or anyone who reached this room without
    // being assigned to the match must forfeit nothing — not hand player1 the
    // win. The participant gate (§1.4.5) reads the match fresh and answers this.
    // `allowCompleted` so a race with the real game-over still flows through
    // (the RPC is idempotent); the not-a-participant branch is preserved below.
    let authz;
    try {
      authz = await authorizeMatchParticipant(
        authenticatedUserId,
        { matchId: room.scheduledTournamentMatchId },
        { allowCompleted: true },
      );
    } catch (err) {
      room.tournamentForfeitApplyStatus = 'failed';
      releaseTerminalOutcomeClaim(room, claim);
      emitTournamentForfeitApplyFailed(io, room, err);
      return null;
    }

    if (!authz.ok) {
      if (authz.code === 'match_not_found') {
        room.tournamentForfeitApplyStatus = 'failed';
        releaseTerminalOutcomeClaim(room, claim);
        emitTournamentForfeitApplyFailed(io, room, new Error('match_not_found'));
        return null;
      }
      // not_authenticated / not_a_participant: leaving forfeits nothing. Leave
      // the row alone for the real players, or for the no-show reconciler.
      room.tournamentForfeitApplyStatus = 'idle';
      releaseTerminalOutcomeClaim(room, claim);
      log.warn(
        {
          roomCode: room.code,
          matchId: room.scheduledTournamentMatchId,
          leavingUserId: authenticatedUserId,
          authzCode: authz.code,
        },
        'tournament forfeit ignored — leaver is not a participant of this match',
      );
      return null;
    }

    const match = authz.match;
    if (!match.player1_id || !match.player2_id) {
      room.tournamentForfeitApplyStatus = 'failed';
      releaseTerminalOutcomeClaim(room, claim);
      emitTournamentForfeitApplyFailed(io, room, new Error('match_not_found'));
      return null;
    }

    const abandonerIsPlayer1 = match.player1_id === authenticatedUserId;
    winnerUserId = abandonerIsPlayer1 ? match.player2_id : match.player1_id;
    const winTarget =
      typeof room.config.winningScore === 'number' && Number.isFinite(room.config.winningScore)
        ? room.config.winningScore
        : 30;
    const statusReason =
      forfeitReason === 'missed_turns'
        ? 'missed_turns'
        : abandonerIsPlayer1 ? 'player1_forfeit' : 'player2_forfeit';

    let lastError: unknown = null;
    let applied = false;
    for (let attempt = 0; attempt < GAME_OVER_PERSIST_MAX_ATTEMPTS; attempt += 1) {
      const delayMs = GAME_OVER_PERSIST_RETRY_DELAYS_MS[attempt] ?? 0;
      if (delayMs > 0) {
        await sleep(delayMs);
      }
      try {
        await applyMatchResult(io, {
          matchId: match.id,
          winnerId: winnerUserId,
          player1Score: match.player1_id === winnerUserId ? winTarget : 0,
          player2Score: match.player2_id === winnerUserId ? winTarget : 0,
          winnerSource: 'forfeit',
          statusReason,
          forfeitUserId: authenticatedUserId,
        });
        applied = true;
        break;
      } catch (err) {
        lastError = err;
        log.warn(
          {
            err,
            roomCode: room.code,
            matchId: match.id,
            attempt: attempt + 1,
            maxAttempts: GAME_OVER_PERSIST_MAX_ATTEMPTS,
          },
          'tournament forfeit apply attempt failed',
        );
      }
    }

    if (!applied) {
      room.tournamentForfeitApplyStatus = 'failed';
      // Intentionally leave abandonedAt unset — bracket did not advance.
      releaseTerminalOutcomeClaim(room, claim);
      emitTournamentForfeitApplyFailed(io, room, lastError ?? new Error('tournament_apply_failed'));
      return null;
    }

    // Durable apply succeeded — now latch local abandon state.
    room.abandonedAt = nowIso;
    room.abandonedByUserId = authenticatedUserId;
    room.abandonedReason = 'forfeit';
    room.abandonedForfeitReason = forfeitReason;
    room.tournamentForfeitApplyStatus = 'succeeded';
    log.info(
      {
        matchId: match.id,
        tournamentId: match.tournament_id,
        loserId: authenticatedUserId,
        winnerId: winnerUserId,
      },
      'tournament forfeit applied',
    );
  } else {
    // Private / matchmaking: latch abandon immediately (unchanged).
    try {
      room.abandonedAt = nowIso;
      room.abandonedByUserId = authenticatedUserId;
      room.abandonedReason = 'forfeit';
      room.abandonedForfeitReason = forfeitReason;
    } catch (err) {
      room.abandonedAt = undefined;
      room.abandonedByUserId = null;
      room.abandonedReason = undefined;
      room.abandonedForfeitReason = undefined;
      releaseTerminalOutcomeClaim(room, claim);
      throw err;
    }
  }

  // Calculate forfeit scores and run Glicko-2 updates for ranked multiplayer games
  let ratingResult: RealtimeRatingResult | null = null;
  const isPrivate = !room.scheduledTournamentMatchId && !room.scheduledTournamentId;
  const aId = room.players[0];
  const bId = room.players[1];
  const a = roster.find((p) => p.id === aId) ?? { id: aId, socketId: '', username: 'Guest', userId: null };
  const b = roster.find((p) => p.id === bId) ?? { id: bId, socketId: '', username: 'Guest', userId: null };

  // Glicko writes on forfeit use the actual room.state scores at the moment of
  // forfeit — never a synthesized/inflated number. The scores are the record of
  // where the match stood; they do NOT decide the rating result.
  const loserActualScore = room.state?.players[abandoningPlayer.id]?.score ?? 0;
  const winnerActualScore = opponentSeatId ? (room.state?.players[opponentSeatId]?.score ?? 0) : 0;

  const abandonerIsSeatA = abandoningPlayer.id === aId;
  const scoreA = abandonerIsSeatA ? loserActualScore : winnerActualScore;
  const scoreB = abandonerIsSeatA ? winnerActualScore : loserActualScore;

  // Every forfeit is rated. There is deliberately no minimum-score threshold:
  // one was here before and it meant a player who quit early recorded nothing
  // at all, which is a free way to dodge a bad deal. A forfeit at 5-0 is a real
  // loss; Glicko already scales the delta by how expected that result was, so a
  // short match does not need a separate escape hatch.
  const ratedForfeit =
    isPrivate && a.userId && b.userId && accountId(a.userId) && accountId(b.userId);
  if (ratedForfeit) {
    // Stale-instance guard (not atomic; see forfeitOwnershipGuard.ts). A disconnect-timeout forfeit is the one
    // path an old process can fire on its own timers after a newer process took the room over.
    const guarded = forfeitReason !== 'manual';
    const myEpoch = getLiveRoomWriterEpoch();
    const unlatch = () => {
      room.abandonedAt = undefined;
      room.abandonedByUserId = null;
      room.abandonedReason = undefined;
      room.abandonedForfeitReason = undefined;
      releaseTerminalOutcomeClaim(room, claim);
    };
    const abortSuperseded = (reason: string, phase: string) => {
      unlatch();
      log.error(
        { roomCode: room.code, matchId: room.matchId, forfeitReason, reason, phase },
        'forfeit aborted: the stored live session shows another writer or a terminal outcome owns this match',
      );
      emitMpAuthorityFunnel('private_forfeit_fenced_abort', {
        roomCode: room.code,
        failureCode: 'session_superseded',
        sequence: room.state?.sequence ?? null,
        extra: { matchId: room.matchId, forfeitReason, reason, phase },
      });
      return null;
    };
    if (guarded) {
      const owner = await verifyForfeitOwnership(room, 'pre_intent', myEpoch);
      if (owner.kind === 'superseded') return abortSuperseded(owner.reason, 'pre_intent');
      if (owner.kind === 'unprovable') {
        // Fail closed: never rate on an unproven claim. Nothing is written yet, so put the room back and throw:
        // the disconnect-grace caller retries a thrown final forfeit with bounded backoff (10s, 30s, 60s x9),
        // after which the next attach re-arms the seat. A wrong rated result is impossible; at worst the
        // forfeit is late or (database down that long) never happens.
        unlatch();
        log.warn({ roomCode: room.code, matchId: room.matchId, error: owner.error }, 'forfeit deferred: live session unreadable, ownership unproven');
        throw new Error(`forfeit_ownership_unproven: ${owner.error}`);
      }
    }
    // Write-ahead intent (terminal-completion R1): the abandoned snapshot, carrying
    // `completionPending` and the forfeit reason, is durable BEFORE any ranked row is
    // written, so a crash anywhere below leaves a replayable owner instead of a row that
    // still says "playing". If the write fails we still try the completion in-process.
    // Make the durability target current (the abandon latch is a durable change) so a fenced
    // refusal is recorded on room.durability and intentWriteWasFenced can see it.
    markRoomDurabilityPending(room);
    const intentDurable = await persistLiveRoomSessionNow(room, [
      ...roster.map((p) => ({ seatId: p.id, userId: p.userId, username: p.username })),
    ]).catch(() => false);
    if (!intentDurable) {
      if (intentWriteWasFenced(room)) {
        // This process was fenced out of the room's durable row (a newer writer epoch, or the row
        // is already terminal / owes its completion): another instance owns this match. Abort
        // BEFORE any ranked row, rating, client event or visible terminal state, and put the
        // in-memory room back exactly as it was. room.durability stays 'failed' on purpose: it
        // blocks gameplay in this stale process until it restarts (intended). A transient (non-fenced) failure does NOT come
        // here: it keeps the owed-completion semantics below.
        room.abandonedAt = undefined;
        room.abandonedByUserId = null;
        room.abandonedReason = undefined;
        room.abandonedForfeitReason = undefined;
        releaseTerminalOutcomeClaim(room, claim);
        log.error(
          { roomCode: room.code, matchId: room.matchId, forfeitReason, error: room.durability.lastError },
          'forfeit aborted: write-ahead intent refused by the live-session fence (stale writer)',
        );
        emitMpAuthorityFunnel('private_forfeit_fenced_abort', {
          roomCode: room.code,
          failureCode: 'session_superseded',
          sequence: room.state?.sequence ?? null,
          extra: { matchId: room.matchId, forfeitReason, error: room.durability.lastError },
        });
        return null;
      }
      log.warn({ roomCode: room.code }, 'forfeit completion intent could not be made durable before rating');
    }
    try {
      const completion = await completeRatedForfeit({
        roomCode: room.code,
        sourceMatchId: room.matchId ?? `forfeit-${room.code}-${Date.now()}`,
        a: { seatId: a.id, userId: a.userId! },
        b: { seatId: b.id, userId: b.userId! },
        scoreA,
        scoreB,
        abandonerSeatId: abandoningPlayer.id,
        forfeitReason,
        playedAt: nowIso,
        matchmakingMatchId: room.matchmakingMatchId ?? null,
        winnerUserId,
        beforeRankedInsert: guarded
          ? async () => {
              // Second look, after the intent write and the profile reads (both awaited): the last read
              // before the ranked inserts. Still not atomic with them.
              const owner = await verifyForfeitOwnership(room, 'pre_ranked', myEpoch);
              if (owner.kind === 'superseded') throw new ForfeitSupersededError(owner.reason);
              if (owner.kind === 'unprovable') throw new Error(`forfeit_ownership_unproven: ${owner.error}`);
            }
          : undefined,
      });
      ratingResult = completion.status === 'logged' ? completion.ratingResult : null;
      // Logged (or deliberately unrated): nothing is owed, so cleanup may delete the row.
      room.matchLogged = true;
    } catch (err) {
      if (err instanceof ForfeitSupersededError) {
        // Another writer's terminal outcome owns the match: write nothing more, no event, no archive.
        return abortSuperseded(err.reason, 'pre_ranked');
      }
      // Completion stays owed: matchLogged remains false, the abandoned row is retained at
      // cleanup, and the restart-time sweep replays it idempotently.
      log.error({ err }, 'forfeit rating update failed; completion left pending for replay');
    }
  } else if (room.matchmakingMatchId) {
    // Best effort: the abandon is already latched, so a throw here must not skip the
    // client event below (a retry would be refused as already_abandoned).
    try {
      await recordMatchEnd({
        matchId: room.matchmakingMatchId,
        status: 'forfeit',
        winnerId: winnerUserId,
        playerARatingChange: null,
        playerBRatingChange: null,
        isSim: false,
      });
    } catch (err) {
      log.error({ err, roomCode, matchId: room.matchId }, 'unrated forfeit matchmaking end write failed; abandon event still emitted');
    }
  }

  room.abandonedWinnerUserId = winnerUserId;
  clearReconnectSeatsForRoom(roomCode);
  appendRoomEvent(room, {
    type: 'player_left',
    actorSocketId: socket.id,
    actorUserId: authenticatedUserId,
    payload: {
      preserveSeat: false,
      playerSeatId: abandoningPlayer.id,
      abandoned: true,
    },
  });
  try {
    await handlerDeps.persistRoomMatchLog(room, 'abandoned');
  } catch (err) {
    // Same reason: never let the archive write swallow room:match_abandoned.
    log.error({ err, roomCode, matchId: room.matchId }, 'forfeit match log write failed; abandon event still emitted');
  }
  io.to(roomCode).emit('room:match_abandoned', {
    roomCode,
    abandonedUserId: authenticatedUserId,
    abandonedUsername: abandoningPlayer.username,
    winnerId: winnerUserId,
    message: `${abandoningPlayer.username} left the game`,
    tournamentId: room.scheduledTournamentId ?? null,
    scheduledTournamentMatchId: room.scheduledTournamentMatchId ?? null,
    isTournament: Boolean(room.scheduledTournamentMatchId),
    // Additive: why the forfeit happened ('manual' | 'disconnect_timeout' | 'missed_turns').
    abandonedForfeitReason: forfeitReason,
  });

  return { winnerUserId };
}
