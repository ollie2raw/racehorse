import { trackProcessWork } from '../platform/processLifecycle';
import * as Sentry from '@sentry/node';
import { childLogger } from '../logger';
import { countRecentMoveLogVerificationFailuresForUser } from '../multiplayer/mpAuthorityEventStore';
import type { Server } from 'socket.io';
import { completeGhostGame } from '../ghost/service';
import { verifyPlayerMoveLog } from '../ghost/verifier';
import { appendMatch } from '../stats/matchLog';
import { recordPublicOnlineMatch } from '../stats/recordPublicMatch';
import { writeMatchActivity } from '../social/activityWriter';
import { supabaseFetch } from '../supabaseUtils';
import { FRITZ_SYSTEM_ID } from '../ranking/glicko2';
import { processRealtimeMultiplayerGame, type Profile } from '../ranking/periodService';
import { insertRankedGameIdempotent } from '../ranking/insertRankedGameIdempotent';
import { recordMatchEnd } from '../matchmaking/persistence';
import {
  applyTournamentGameOverFromRoom,
  findTournamentMatchByRoom,
} from '../scheduledTournament';
import { isTournamentRoomCode } from '../scheduledTournament/tournamentRoomCode';
import {
  formatFritzActivityOpponentLabel,
  getPendingFritzMatchContext,
  resolvePendingFritzMatch,
} from '../shared/fritzMatchLifecycle';
import type { GameOverPersistInput } from '../multiplayer/roomSession';
import { emitMpAuthorityFunnel } from '../multiplayer/mpAuthorityTelemetry';
import { saveMultiplayerGameRecords } from '../gameRecords/saveMultiplayerRecord';
import { recordOperationalFailure } from '../operationalTelemetry';
import { isRatingCutoverQuiescedError, withRatingCompletion } from '../ranking/ratingCutoverGate';
import { isAnyTournamentRoom } from '../multiplayer/roomKind';
import type { GhostMoveLogEntry } from '../ghost/service';
import type { GhostMoveLogVerificationResult } from '../ghost/verifier';
import {
  rankingOutcomeApplied,
  rankingOutcomeDuplicate,
  rankingOutcomeEligibleNotApplied,
  rankingOutcomeNotRanked,
  rankingOutcomeVerificationSkipped,
} from '../multiplayer/rankingOutcome';
import {
  GAME_OVER_PERSIST_MAX_ATTEMPTS,
  GAME_OVER_PERSIST_RETRY_DELAYS_MS,
  MATCH_RESULT_PERSIST_FAILED_MESSAGE,
  TOURNAMENT_RESULT_PERSIST_FAILED_MESSAGE,
  markGameOverPersistFailed,
  markGameOverPersistSucceeded,
  type GameOverPersistOutcome,
} from '../multiplayer/gameOverPersistPolicy';
import type { Room } from '../rooms';
import { markTerminalCompletionLogged } from '../multiplayer/terminalCompletionStore';
import { isTournamentLikeRoom } from '../multiplayer/terminalCompletion';
import { emitTerminalClaimRefused, getTerminalOutcomeClaim } from '../multiplayer/terminalOutcomeClaim';

const log = childLogger('realtime:game-over');

/** Thrown inside persistGameOverOnce so the shared 4-attempt ceiling can give up cleanly. */
export const TOURNAMENT_MISSING_WINNER_ERROR = 'tournament_missing_winner_user_id';
export const TOURNAMENT_APPLY_FAILED_ERROR = 'tournament_apply_failed';

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function verifySeatMoveLog(moveLog: GhostMoveLogEntry[]): GhostMoveLogVerificationResult {
  if (moveLog.length === 0) return { ok: true };
  return verifyPlayerMoveLog(moveLog, { strictHandContinuity: true });
}

/**
 * A live-room move log failing verification is recorded (funnel row) but not
 * blocked — the result stands, Glicko is suppressed. An honest client
 * effectively never produces one, so a run of failures for one account is a
 * tamper pattern rather than a string of one-offs. Mirrors DF-G2: the Sentry
 * alert is fingerprinted by user so repeats collapse into a single issue, and
 * escalates `warning → error` + a `_repeat` tag past the threshold.
 */
export const MOVE_LOG_VERIFICATION_REPEAT_OFFENDER_THRESHOLD = 3;

function reportMoveLogVerificationFailure(params: {
  userId: string | null;
  roomCode: string;
  sourceMatchId: string;
  seatId: string;
  reason: string;
  entryIndex: number;
  opponentIsFritz: boolean;
}): void {
  emitMpAuthorityFunnel('private_move_log_verification_failed', {
    roomCode: params.roomCode,
    seatId: params.seatId,
    failureCode: 'move_log_verification_failed',
    extra: {
      sourceMatchId: params.sourceMatchId,
      reason: params.reason,
      entryIndex: params.entryIndex,
      opponent: params.opponentIsFritz ? 'fritz' : 'human',
      ...(params.userId ? { userId: params.userId } : {}),
    },
  });

  // Best-effort alert — never block or throw on the game-over path.
  void (async () => {
    const recentFailures = params.userId
      ? await countRecentMoveLogVerificationFailuresForUser(params.userId)
      : 0;
    const repeat = recentFailures >= MOVE_LOG_VERIFICATION_REPEAT_OFFENDER_THRESHOLD;
    Sentry.captureMessage('[mp] live-room move log failed verification — recorded without Glicko', {
      level: repeat ? 'error' : 'warning',
      fingerprint: ['mp-move-log-verification-failed', params.userId ?? params.seatId],
      tags: {
        mp_alert: repeat ? 'move_log_verification_failed_repeat' : 'move_log_verification_failed',
        opponent: params.opponentIsFritz ? 'fritz' : 'human',
      },
      extra: {
        roomCode: params.roomCode,
        sourceMatchId: params.sourceMatchId,
        seatId: params.seatId,
        userId: params.userId,
        reason: params.reason,
        entryIndex: params.entryIndex,
        userRecentMoveLogFailures: recentFailures,
        repeatOffenderThreshold: MOVE_LOG_VERIFICATION_REPEAT_OFFENDER_THRESHOLD,
      },
    });
  })().catch(() => { /* alerting is best-effort */ });
}

type HumanMoveLogVerificationFailure = {
  seatId: string;
  reason: string;
  entryIndex: number;
};

function evaluateHumanMoveLogVerification(
  roomCode: string,
  sourceMatchId: string,
  seats: Array<{ id: string; userId: string | null }>,
  ghostMoveLogs: Record<string, GhostMoveLogEntry[]>,
): { eligible: true } | { eligible: false; failure: HumanMoveLogVerificationFailure } {
  for (const seat of seats) {
    if (!seat.userId) continue;
    const moveLog = ghostMoveLogs[seat.id] ?? [];
    if (moveLog.length === 0) continue;
    const verification = verifySeatMoveLog(moveLog);
    if (!verification.ok) {
      const failure = {
        seatId: seat.id,
        reason: verification.reason,
        entryIndex: verification.entryIndex,
      };
      log.warn(
        {
          roomCode,
          sourceMatchId,
          seatId: failure.seatId,
          reason: failure.reason,
          entryIndex: failure.entryIndex,
        },
        'human live-room move log failed verification — recording without Glicko',
      );
      reportMoveLogVerificationFailure({
        userId: seat.userId,
        roomCode,
        sourceMatchId,
        seatId: failure.seatId,
        reason: failure.reason,
        entryIndex: failure.entryIndex,
        opponentIsFritz: false,
      });
      return { eligible: false, failure };
    }
  }
  return { eligible: true };
}

async function persistGameOverOnce(io: Server | null, input: GameOverPersistInput): Promise<void> {
  const { room, a, b, scoreA, scoreB, winnerSeatId } = input;
  const winnerUserId =
    winnerSeatId === a.id ? a.userId : winnerSeatId === b.id ? b.userId : null;

  // Scheduled tournament: applyMatchResult must succeed or throw (retry / give-up).
  // Never mark success when the bracket was not advanced.
  // Ops repair after give-up: docs/ops/tournament-apply-match-result-repair.md
  //
  // These branches read `room.scheduledTournamentMatchId` directly (not
  // `roomKind`) on purpose: they are the *routing* to bracket advancement, and
  // only the scheduled-tournament system routes here (legacy league is excluded
  // upstream in roomSession's game-over branch and runs its own finalizer).
  //
  // A Fritz seat has no user id; in a tournament room its seat id is its id on
  // the match row (bot:fritz:...), so a Fritz win is a normal result. Seat
  // scores go with their ids so the engine can put them in the row's
  // player1/player2 order: room seats are in join order, not row order.
  const tournamentRoom = Boolean(room.scheduledTournamentMatchId) || isTournamentRoomCode(room.code);
  if (tournamentRoom && !io) {
    // Terminal-completion replay never owns tournament results (tournaments stay OFF).
    throw new Error('tournament_replay_unsupported');
  }
  const tournamentPlayerId = (seat: typeof a): string | null =>
    seat.userId ?? (tournamentRoom && seat.id.startsWith('bot:fritz:') ? seat.id : null);
  const tournamentWinnerId =
    winnerSeatId === a.id ? tournamentPlayerId(a) : winnerSeatId === b.id ? tournamentPlayerId(b) : null;
  if (tournamentWinnerId) {
    const applied = await applyTournamentGameOverFromRoom(io!, room, {
      winnerUserId: tournamentWinnerId,
      player1Score: scoreA,
      player2Score: scoreB,
      seatScores: [
        { playerId: tournamentPlayerId(a), score: scoreA },
        { playerId: tournamentPlayerId(b), score: scoreB },
      ],
    });
    if (applied) return;
  }

  if (room.scheduledTournamentMatchId) {
    if (!winnerUserId) {
      log.warn({
        roomCode: room.code,
        matchId: room.scheduledTournamentMatchId,
      }, 'missing winner user id');
      throw new Error(TOURNAMENT_MISSING_WINNER_ERROR);
    }
    throw new Error(TOURNAMENT_APPLY_FAILED_ERROR);
  }

  const tournamentMatchByRoom = await findTournamentMatchByRoom(room.code).catch(() => null);
  if (tournamentMatchByRoom) {
    if (!winnerUserId) {
      log.warn({
        roomCode: room.code,
        matchId: tournamentMatchByRoom.id,
      }, 'missing winner user id');
      throw new Error(TOURNAMENT_MISSING_WINNER_ERROR);
    }
    throw new Error(TOURNAMENT_APPLY_FAILED_ERROR);
  }

  // Guest seat identities are stable reconnect keys, not auth/profile IDs.
  // Socket identity verification permits only authenticated accounts to retain
  // UUID user IDs. Keep the roster unchanged; persist account references only.
  const accountId = (id: string | null): string | null =>
    id && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id) ? id : null;
  input = { ...input, a: { ...a, userId: accountId(a.userId) }, b: { ...b, userId: accountId(b.userId) } };

  if (!input.a.userId && !input.b.userId) return persistRatedGameOverOnce(io, input);

  // Rating cutover gate: everything from here on is one vulnerable rating-
  // affecting completion (ranked insert, Glicko, awaited Ghost write and the
  // deferred Fritz training write). It is counted from this boundary, before
  // any durable effect, and is rejected untouched while the gate is closed.
  return withRatingCompletion('game_over_persist', () => persistRatedGameOverOnce(io, input));
}

async function persistRatedGameOverOnce(_io: Server | null, input: GameOverPersistInput): Promise<void> {
  const { room, sourceMatchId, cfg, aId, bId, a, b, scoreA, scoreB, winnerSeatId } = input;

  if (getPendingFritzMatchContext(room, input.replayRoster)) {
    await resolvePendingFritzMatch(room.code);
  }

  await appendMatch({
    id: sourceMatchId, // MP-G4: idempotency key for the retry loop
    endedAtMs: Date.now(),
    roomCode: room.code,
    tournamentId: typeof cfg.tournamentId === 'string' ? cfg.tournamentId : undefined,
    tournamentMatchId: typeof cfg.tournamentMatchId === 'string' ? cfg.tournamentMatchId : undefined,
    maxDeficitWinner: (() => {
      const t = room.leadTracker;
      if (!t) return 0;
      if (winnerSeatId === aId) return t.maxLeadB ?? 0;
      if (winnerSeatId === bId) return t.maxLeadA ?? 0;
      return 0;
    })(),
    a: { seatId: a.id, userId: a.userId, username: a.username },
    b: { seatId: b.id, userId: b.userId, username: b.username },
    scoreA,
    scoreB,
    winnerSeatId,
    pointDiff: Math.abs(scoreA - scoreB),
  });

  const fritzActivityCtx = getPendingFritzMatchContext(room, input.replayRoster);
  const winnerRoster = winnerSeatId === aId ? a : b;
  const loserRoster = winnerSeatId === aId ? b : a;
  const activityDisplayName = (p: typeof a) =>
    fritzActivityCtx && typeof p.id === 'string' && p.id.startsWith('bot:fritz:')
      ? formatFritzActivityOpponentLabel(fritzActivityCtx.fritzTier)
      : p.username;

  void writeMatchActivity({
    winnerUserId: winnerSeatId === aId ? a.userId : b.userId,
    loserUserId: winnerSeatId === aId ? b.userId : a.userId,
    winnerUsername: activityDisplayName(winnerRoster),
    loserUsername: activityDisplayName(loserRoster),
    mode: fritzActivityCtx ? 'bot' : 'online',
    winnerScore: winnerSeatId === aId ? scoreA : scoreB,
    loserScore: winnerSeatId === aId ? scoreB : scoreA,
    fritzTier: fritzActivityCtx?.fritzTier ?? null,
    sourceMatchId, // MP-G4: idempotency key for the retry loop
  }).catch(() => {});

  if (a.userId && b.userId && !fritzActivityCtx) {
    const ratedWinnerUserId = winnerSeatId === a.id ? a.userId : winnerSeatId === b.id ? b.userId : null;
    const ratedLoserUserId = winnerSeatId === a.id ? b.userId : winnerSeatId === b.id ? a.userId : null;
    if (ratedWinnerUserId && ratedLoserUserId) {
      void recordPublicOnlineMatch({
        roomCode: room.code,
        roomMatchId: sourceMatchId,
        winnerUserId: ratedWinnerUserId,
        loserUserId: ratedLoserUserId,
        winnerScore: winnerSeatId === a.id ? scoreA : scoreB,
        loserScore: winnerSeatId === a.id ? scoreB : scoreA,
      });
    }
  }

  const rankingParticipants = [
    { me: a, opp: b, myScore: scoreA, oppScore: scoreB },
    { me: b, opp: a, myScore: scoreB, oppScore: scoreA },
  ];

  const rankedPlayedAt = new Date().toISOString();
  const rankingProfiles = new Map<string, Profile>();
  const rankedInsertResults = new Map<
    string,
    Awaited<ReturnType<typeof insertRankedGameIdempotent>>
  >();
  let realtimeRankingApplied = false;
  log.info({
    roomCode: room.code,
    sourceMatchId,
  }, 'game-over persist ranked insert');

  const isHumanVsHuman = Boolean(a.userId && b.userId && !fritzActivityCtx);
  const humanMoveLogVerification = isHumanVsHuman
    ? evaluateHumanMoveLogVerification(room.code, sourceMatchId, [a, b], room.ghostMoveLogs)
    : { eligible: true as const };
  const humanGlickoEligible = humanMoveLogVerification.eligible;


  for (const participant of rankingParticipants) {
    if (!participant.me.userId) continue;
    let profile = rankingProfiles.get(participant.me.userId);
    if (!profile) {
      let profileData: Profile[] | undefined;
      let profileFetchError: string | null = null;
      try {
        profileData = await supabaseFetch<Profile[]>(`/rest/v1/profiles?id=eq.${participant.me.userId}`);
      } catch (err) {
        profileFetchError = err instanceof Error ? err.message : String(err);
      }
      profile = profileData?.[0];
      if (profile) {
        rankingProfiles.set(participant.me.userId, profile);
      } else if (participant.opp.userId && humanGlickoEligible) {
        // RK-10: this is the silent-skip. A ranked human game reached here,
        // was eligible, and got no `ranked_games` row purely because the
        // profile lookup came back empty (or threw). Make it loud — a falsy
        // profile lookup must NOT let the pipeline report success silently.
        recordOperationalFailure(
          'ranked_insert_skipped_no_profile',
          profileFetchError ?? 'profiles lookup returned no row',
          {
            roomCode: room.code,
            sourceMatchId,
            playerId: participant.me.userId,
            opponentId: participant.opp.userId,
            profileFetchThrew: Boolean(profileFetchError),
            rowsReturned: Array.isArray(profileData) ? profileData.length : null,
          },
        );
      }
    }
  }


  for (const p of rankingParticipants) {
    if (p.me.userId) {
      const opponentId = p.opp.userId || (p.opp.id.startsWith('bot:fritz:') ? FRITZ_SYSTEM_ID : null);
      if (opponentId) {
        const profile = rankingProfiles.get(p.me.userId);

        if (profile && opponentId !== FRITZ_SYSTEM_ID && humanGlickoEligible) {
          const insertResult = await insertRankedGameIdempotent({
            playerId: p.me.userId,
            opponentId,
            playerScore: p.myScore,
            opponentScore: p.oppScore,
            gameType: 'multiplayer',
            ratingTreatment: 'standard',
            completionCause: 'completed',
            opponentRating: rankingProfiles.get(opponentId)?.glicko_rating ?? NaN,
            opponentRd: rankingProfiles.get(opponentId)?.glicko_rd ?? NaN,
            ratingBefore: profile.glicko_rating ?? 0,
            rdBefore: profile.glicko_rd ?? 0,
            playedAt: rankedPlayedAt,
            source: { sourceType: 'live_room', sourceMatchId },
          });
          rankedInsertResults.set(p.me.userId, insertResult);
          if (!insertResult.isNew) {
            // RK-10: unexpected for a fresh (player_id, source_match_id) — the
            // on_conflict POST returned no row. Do not let this pass silently.
            recordOperationalFailure(
              'ranked_insert_returned_no_row',
              'insertRankedGameIdempotent returned isNew:false for a fresh match',
              { roomCode: room.code, sourceMatchId, playerId: p.me.userId, opponentId },
            );
          }
        }

        const moveLog = room.ghostMoveLogs[p.me.id] ?? [];
        if (moveLog.length > 0) {
          const isFritzOpponent = opponentId === FRITZ_SYSTEM_ID;
          const fritzVerification = isFritzOpponent ? verifySeatMoveLog(moveLog) : null;
          if (isFritzOpponent && fritzVerification && !fritzVerification.ok) {
            log.warn({
              roomCode: room.code,
              userId: p.me.userId,
              reason: fritzVerification.reason,
              entryIndex: fritzVerification.entryIndex,
            }, 'fritz in-room move log failed verification — recording without Glicko');
            reportMoveLogVerificationFailure({
              userId: p.me.userId,
              roomCode: room.code,
              sourceMatchId,
              seatId: p.me.id,
              reason: fritzVerification.reason,
              entryIndex: fritzVerification.entryIndex,
              opponentIsFritz: true,
            });
          }
          const humanApplyGlicko = humanGlickoEligible ? undefined : false;
          await completeGhostGame({
            userId: p.me.userId,
            opponentUserId: opponentId,
            finalScore: p.myScore,
            opponentScore: p.oppScore,
            moveLog,
            matchId: sourceMatchId,
            applyGlicko: isFritzOpponent ? Boolean(fritzVerification?.ok) : humanApplyGlicko,
          });
        }
      }
    }
  }

  if (a.userId && b.userId) {
    const playerAProfile = rankingProfiles.get(a.userId);
    const playerBProfile = rankingProfiles.get(b.userId);
    const playerAInsert = rankedInsertResults.get(a.userId);
    const playerBInsert = rankedInsertResults.get(b.userId);
    if (
      playerAProfile &&
      playerBProfile &&
      playerAInsert?.isNew &&
      playerBInsert?.isNew &&
      playerAInsert.game &&
      playerBInsert.game
    ) {
      const ratingResult = await processRealtimeMultiplayerGame({
        playerAProfile,
        playerBProfile,
        playerAGame: playerAInsert.game,
        playerBGame: playerBInsert.game,
      });
      realtimeRankingApplied = true;
      log.info({
        playerA: a.userId,
        playerB: b.userId,
        sourceMatchId,
      }, 'Real-time update complete');

      if (room.matchmakingMatchId) {
        const matchWinnerUserId =
          winnerSeatId === a.id ? a.userId : winnerSeatId === b.id ? b.userId : null;
        void recordMatchEnd({
          matchId: room.matchmakingMatchId,
          status: 'completed',
          winnerId: matchWinnerUserId,
          playerARatingChange: ratingResult?.playerA?.delta ?? null,
          playerBRatingChange: ratingResult?.playerB?.delta ?? null,
          isSim: false,
        });
      }
    } else {
      log.warn({
        hasPlayerAProfile: !!playerAProfile,
        hasPlayerBProfile: !!playerBProfile,
        playerAIsNew: playerAInsert?.isNew ?? false,
        playerBIsNew: playerBInsert?.isNew ?? false,
        sourceMatchId,
      }, 'Skipping real-time update — duplicate or missing ranked insert');
    }
  }

  if (!isHumanVsHuman) {
    room.rankingOutcome = rankingOutcomeNotRanked();
  } else if (!humanGlickoEligible) {
    room.rankingOutcome = rankingOutcomeVerificationSkipped();
  } else if (realtimeRankingApplied) {
    room.rankingOutcome = rankingOutcomeApplied();
  } else if (
    (a.userId && rankedInsertResults.get(a.userId)?.isNew === false) ||
    (b.userId && rankedInsertResults.get(b.userId)?.isNew === false)
  ) {
    room.rankingOutcome = rankingOutcomeDuplicate();
  } else {
    room.rankingOutcome = rankingOutcomeEligibleNotApplied();
  }
  // The legacy weekly-league live-fixture auto-finalize branch was removed with
  // the Legacy League decommission (System 5) — `fixtures.live_room_code` was
  // never set in prod, so this only ever ran a wasted `/rest/v1/fixtures` query
  // per game-over.
}

function emitGameOverPersistFailed(io: Server, room: Room, sourceMatchId: string, err: unknown): void {
  const sequence = room.state?.sequence ?? null;
  const errorMessage = err instanceof Error ? err.message : String(err);
  const isTournament =
    isAnyTournamentRoom(room) ||
    // room-code fallback: a rehydrated room shell carries no match-id marker,
    // so `applyTournamentGameOverFromRoom` signals "this was a tournament" via
    // the error code instead.
    errorMessage === TOURNAMENT_MISSING_WINNER_ERROR ||
    errorMessage === TOURNAMENT_APPLY_FAILED_ERROR;
  const message = isTournament
    ? TOURNAMENT_RESULT_PERSIST_FAILED_MESSAGE
    : MATCH_RESULT_PERSIST_FAILED_MESSAGE;
  emitMpAuthorityFunnel('private_game_over_persist_failed', {
    roomCode: room.code,
    failureCode: 'room_persistence_failed',
    sequence,
    extra: {
      sourceMatchId,
      matchId: room.matchId,
      scheduledTournamentMatchId: room.scheduledTournamentMatchId ?? null,
      attempts: GAME_OVER_PERSIST_MAX_ATTEMPTS,
      error: errorMessage,
      kind: isTournament ? 'tournament_apply' : 'private_match',
    },
  });
  io.to(room.code).emit('match:result_persist_failed', {
    roomCode: room.code,
    matchId: room.matchId,
    sourceMatchId,
    sequence,
    message,
  });
  log.warn(
    {
      roomCode: room.code,
      matchId: room.matchId,
      sourceMatchId,
      sequence,
      error: errorMessage,
      kind: isTournament ? 'tournament_apply' : 'private_match',
    },
    'game-over persist gave up after retries',
  );
}

/**
 * A game that ends while the rating cutover gate is closed has done nothing
 * durable yet, so it can simply wait for the short drain window instead of
 * burning its retry ceiling. Bounded: past the ceiling it fails visibly like
 * any other persist failure and is never reported as saved.
 */
export const CUTOVER_GATE_WAIT_CEILING_MS = 120_000;
export const CUTOVER_GATE_POLL_MS = 2_000;

async function persistGameOverWaitingForCutoverGate(io: Server | null, input: GameOverPersistInput): Promise<void> {
  const startedAt = Date.now();
  for (;;) {
    try {
      await persistGameOverOnce(io, input);
      return;
    } catch (err) {
      if (!isRatingCutoverQuiescedError(err) || Date.now() - startedAt >= CUTOVER_GATE_WAIT_CEILING_MS) {
        throw err;
      }
      await sleep(CUTOVER_GATE_POLL_MS);
    }
  }
}

/**
 * Restart-time replay of a terminal room's completion (no live `io`, no in-memory room).
 * Same pipeline, same idempotency keys (sourceMatchId = room.matchId) as the foreground
 * scheduler; it does NOT wait on the rating cutover gate — a closed gate rejects the
 * unit untouched (isRatingCutoverQuiescedError) and the sweep simply retries later.
 */
export async function replayGameOverCompletion(input: GameOverPersistInput): Promise<void> {
  await persistGameOverOnce(null, input);
}

/**
 * Factory bound to the process `io` instance. Returns the scheduler used by `initRoomSession` `onGameOver`.
 * Bounded retries; `matchLogged` is set only after a successful attempt.
 */
export function createGameOverPersistScheduler(io: Server) {
  return function scheduleGameOverPersist(
    input: GameOverPersistInput,
  ): () => Promise<GameOverPersistOutcome> {
    const { room, sourceMatchId } = input;
    return () => trackProcessWork('game-over-persistence', async () => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < GAME_OVER_PERSIST_MAX_ATTEMPTS; attempt += 1) {
        // Terminal arbitration backstop: a forfeit that owns this matchId owns its only ranked
        // result. Never write a second one; leave matchLogged/status to the forfeit completion.
        const held = getTerminalOutcomeClaim(room);
        if (held?.kind === 'forfeit') {
          emitTerminalClaimRefused(room, { kind: 'game_over', reason: 'normal' }, 'forfeit_owns_match_at_persist', held);
          return 'succeeded' as const;
        }
        const delayMs = GAME_OVER_PERSIST_RETRY_DELAYS_MS[attempt] ?? 0;
        if (delayMs > 0) {
          await sleep(delayMs);
        }
        try {
          await persistGameOverWaitingForCutoverGate(io, input);
          markGameOverPersistSucceeded(room);
          // The completion has succeeded. Saving the game for each player's archive is a separate, flag-gated step that can no longer affect it. It does not throw,
          // but this is inside the retry loop, where a throw would re-run the whole completion, so the guarantee is made here as well.
          try {
            saveMultiplayerGameRecords(input);
          } catch {
            /* never part of the completion */
          }
          // Make "logged" durable so a later restart does not replay a finished completion.
          // Best effort: a missed write only means an idempotent replay.
          if (!isTournamentLikeRoom(room)) {
            await markTerminalCompletionLogged(room.code, sourceMatchId).catch((err) =>
              log.warn({ err, roomCode: room.code, sourceMatchId }, 'terminal completion marker not written'),
            );
          }
          emitMpAuthorityFunnel('private_game_over_persist_succeeded', {
            roomCode: room.code,
            sequence: room.state?.sequence ?? null,
            extra: {
              sourceMatchId,
              matchId: room.matchId,
              attempt: attempt + 1,
            },
          });
          return 'succeeded' as const;
        } catch (err) {
          lastError = err;
          log.warn(
            {
              err,
              roomCode: room.code,
              sourceMatchId,
              matchId: room.matchId,
              sequence: room.state?.sequence ?? null,
              attempt: attempt + 1,
              maxAttempts: GAME_OVER_PERSIST_MAX_ATTEMPTS,
            },
            'game-over persist attempt failed',
          );
        }
      }

      // Observability (surfaced while investigating ranked-MP dormancy —
      // HARDENING_PLAN.md §8.3): every branch below only log.warns, so a
      // game-over that permanently fails to persist — a ranked rating never
      // recorded, or a tournament bracket never advanced — leaves no alertable
      // trace, only an mp_authority_events row nobody thinks to query. Fire
      // ONCE, only after the retry ceiling is exhausted: transient failures
      // that recover on retry are normal and must not page.
      recordOperationalFailure('game_over_persist_exhausted', lastError, {
        roomCode: room.code,
        sourceMatchId,
        matchId: room.matchId,
        scheduledTournamentMatchId: room.scheduledTournamentMatchId ?? null,
        sequence: room.state?.sequence ?? null,
        attempts: GAME_OVER_PERSIST_MAX_ATTEMPTS,
      });
      markGameOverPersistFailed(room);
      emitGameOverPersistFailed(io, room, sourceMatchId, lastError);
      return 'failed' as const;
    });
  };
}
