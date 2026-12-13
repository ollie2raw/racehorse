import { monotonicNow } from '../../../tournament/tournamentClock';
import { useCallback, useEffect, useRef } from 'react';
import { recordTournamentClock } from '../../../tournament/tournamentMatchClock';

/** How long a tapped Join waits for a connection before saying it failed. */
export const MANUAL_ATTACH_CONNECT_WAIT_MS = 8_000;
/** Plain-language copy for a failed tournament Join (never a raw error code). */
export const TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE = "Couldn't join your match. Try again.";
export function tournamentAttachErrorCopy(code: string | null | undefined): string {
  switch (code) {
    case 'match_not_ready':
      return 'Your match is not ready yet. Try again in a moment.';
    case 'tournament_not_assigned':
    case 'room_unavailable':
    case 'invalid_room':
      return 'That match is no longer available.';
    case 'match_completed':
      return 'That match has already finished.';
    default:
      return TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE;
  }
}
import { setTournamentGameContext, tournamentKindOf, trackTournamentMatchJoined } from '../../../tournament/tournamentAnalytics';
import type { GameState } from '../../../types';
import {
  evaluateTournamentAttachGuard,
  localHandCountFromJoinResponse,
} from '../../../tournament/tournamentAttachGuard';
import {
  isTerminalTournamentMatch,
  markTerminalTournamentMatch,
  readTerminalTournamentMatchIds,
} from '../../../tournament/terminalMatches';
import { emitTournamentAttachAssignedMatch } from '../../../multiplayer/roomTransport';
import { logger } from '../../../utils/logger';
import { clearLastRoomCode } from '../../recovery/matchRecovery';
import type { TournamentAttachRuntime } from '../../../multiplayer/runtime/tournamentRuntime';
import type { TournamentAttachRefs } from './useTournamentAttachRefs';
import type { TournamentSessionState } from './useTournamentSessionState';
import type { TournamentSessionNavigation } from './useTournamentSessionNavigation';
import {
  getTournamentStageLabel,
  isTournamentJoinMatchPayload,
  type TournamentHookApi,
  type TournamentMatchContext,
} from './tournamentMatchSessionTypes';

type UseTournamentAttachFlowParams = {
  attachRuntime: TournamentAttachRuntime;
  multiplayerIdentityUserId: string;
  showToast: (message: string, duration?: number) => void;
  tournament: TournamentHookApi;
  sessionState: TournamentSessionState;
  attachRefs: TournamentAttachRefs;
  navigation: TournamentSessionNavigation;
};

export function useTournamentAttachFlow({
  attachRuntime,
  multiplayerIdentityUserId,
  showToast,
  tournament,
  sessionState,
  attachRefs,
  navigation,
}: UseTournamentAttachFlowParams) {
  const { socketRef, connectRef } = attachRuntime.socketRuntime;
  const { joinedRoomResponseRef } = attachRuntime.roomRuntime;
  const { preventAutoRejoinRef } = attachRuntime.reconnectRuntime;
  const { applyJoinedRoomResponseRef, clearRecoverableRoomStateRef, resetMultiplayerRoomStateRef } =
    attachRuntime.recoveryRuntime;
  const { appModeRef, setAppMode } = attachRuntime.navigationRuntime;

  const {
    activeTournamentId,
    setActiveTournamentId,
    setTournamentMatch,
    consumedTournamentGameOverMatchIds,
    markTournamentGameOverConsumed,
    setTournamentAttachPhase,
    setTournamentAttachError,
  } = sessionState;

  const {
    pendingTournamentAttachMatchIdRef,
    attachedTournamentMatchIdRef,
    attachedSocketIdRef,
    failedTournamentAttachByMatchIdRef,
    attachInFlightRef,
  } = attachRefs;

  const { finalizeTournamentMatchSession } = navigation;

  const applyTournamentMetadataFromJoin = useCallback(
    (
      resp: {
        roomCode?: string;
        tournamentMatch?: Record<string, unknown> | null;
        state?: GameState | null;
      },
      nextState: GameState | null,
    ): 'continue' | 'terminal_handled' => {
      const raw = resp.tournamentMatch;
      if (raw) {
        if (!isTournamentJoinMatchPayload(raw)) {
          logger.error('useTournamentMatchSession.ts', new Error('[tournament] invalid match payload'), { raw });
          setTournamentMatch(null);
          return 'continue';
        }
        const round = raw.round;
        setTournamentMatch({
          ...(raw as Omit<TournamentMatchContext, 'stageLabel' | 'isTournament'>),
          matchNumber:
            typeof (raw as Record<string, unknown>).matchNumber === 'number'
              ? ((raw as Record<string, unknown>).matchNumber as number)
              : 1,
          roomCode:
            typeof (raw as Record<string, unknown>).roomCode === 'string'
              ? ((raw as Record<string, unknown>).roomCode as string)
              : typeof resp.roomCode === 'string'
                ? resp.roomCode
                : null,
          stageLabel: getTournamentStageLabel(round),
          isTournament: true,
        } as TournamentMatchContext);
      } else {
        setTournamentMatch(null);
      }

      const tournamentMeta = raw && isTournamentJoinMatchPayload(raw) ? raw : null;
      const completedMatchId = tournamentMeta?.matchId ?? null;
      if (nextState?.gameOver && completedMatchId && tournamentMeta) {
        const tournamentId = tournamentMeta.tournamentId;
        const rawRecord = raw as Record<string, unknown> | null;
        if (
          isTerminalTournamentMatch(completedMatchId) ||
          consumedTournamentGameOverMatchIds.has(completedMatchId)
        ) {
          if (tournamentId) {
            finalizeTournamentMatchSession({
              matchId: completedMatchId,
              tournamentId,
              roomCode:
                typeof resp.roomCode === 'string'
                  ? resp.roomCode
                  : typeof rawRecord?.roomCode === 'string'
                    ? rawRecord.roomCode
                    : null,
              round: tournamentMeta.round,
            });
          } else {
            clearRecoverableRoomStateRef.current();
            resetMultiplayerRoomStateRef.current({ keepPlayers: true });
            setAppMode('tournament');
          }
          return 'terminal_handled';
        }
        preventAutoRejoinRef.current = true;
        clearLastRoomCode();
      }
      return 'continue';
    },
    [
      clearRecoverableRoomStateRef,
      consumedTournamentGameOverMatchIds,
      finalizeTournamentMatchSession,
      preventAutoRejoinRef,
      resetMultiplayerRoomStateRef,
      setAppMode,
      setTournamentMatch,
    ],
  );

  const attemptTournamentAttach = useCallback(
    async (
      matchId: string,
      opts?: { manual?: boolean; tournamentId?: string; matchStatus?: string },
    ): Promise<boolean> => {
      if (attachInFlightRef.current === matchId) {
        console.warn('[tournament] attach already in flight for', matchId);
        return false;
      }
      if (attachInFlightRef.current !== null) {
        console.warn('[tournament] attach in flight for different match, skipping', matchId);
        return false;
      }
      attachInFlightRef.current = matchId;
      try {
        const socketConnected = Boolean(socketRef.current?.connected);
        const guard = evaluateTournamentAttachGuard({
          matchId,
          socketConnected,
          appMode: appModeRef.current,
          pendingMatchId: pendingTournamentAttachMatchIdRef.current,
          attachedMatchId: attachedTournamentMatchIdRef.current,
          failedAtByMatchId: failedTournamentAttachByMatchIdRef.current,
          terminalMatchIds: readTerminalTournamentMatchIds(),
          manual: opts?.manual,
        });

        // A tapped Join shows "Joining…" before it gets here; a skip must never leave that pending.
        const settleManualSkip = (phase: 'idle' | 'failed') => {
          if (!opts?.manual) return;
          setTournamentAttachPhase(phase);
          setTournamentAttachError(phase === 'failed' ? TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE : null);
        };
        if (guard.reason === 'no-match') {
          logger.operational('tournament:attach-client', 'skip/no-match');
          settleManualSkip('failed');
          return false;
        }
        if (guard.reason === 'socket-disconnected') {
          logger.operational('tournament:attach-client', 'skip/socket-disconnected', { matchId });
          if (!opts?.manual) {
            connectRef.current();
          }
          settleManualSkip('failed');
          return false;
        }
        if (guard.reason === 'already-pending') {
          logger.operational('tournament:attach-client', 'skip/already-pending', { matchId });
          return false;
        }
        if (guard.reason === 'already-attached') {
          logger.operational('tournament:attach-client', 'skip/already-attached', {
            matchId,
            appMode: appModeRef.current,
          });
          settleManualSkip('idle');
          return false;
        }
        if (guard.reason === 'backoff') {
          logger.operational('tournament:attach-client', 'skip/backoff', { matchId });
          return false;
        }
        if (guard.reason === 'match-completed') {
          logger.operational('tournament:recovery', 'ignored completed match', { matchId });
          tournament.clearRecoveryMatch();
          settleManualSkip('idle');
          return false;
        }

        pendingTournamentAttachMatchIdRef.current = matchId;
        setTournamentAttachPhase('pending');
        setTournamentAttachError(null);

        logger.operational('tournament:attach-client', 'start', {
          matchId,
          tournamentId: opts?.tournamentId ?? null,
          status: opts?.matchStatus ?? null,
          socketId: socketRef.current?.id ?? null,
        });

        try {
          const activeSocket = socketRef.current;
          if (!activeSocket?.connected) {
            throw new Error('socket_not_connected');
          }

          const resp = await emitTournamentAttachAssignedMatch(activeSocket, { matchId });

          pendingTournamentAttachMatchIdRef.current = null;

          if (resp?.ok) {
            const handCount = localHandCountFromJoinResponse({
              you: resp.you,
              state: resp.state as { players?: Record<string, { hand?: unknown[] }> },
            });
            const roster = Array.isArray(resp.players) ? resp.players : [];
            const localPlayerId = typeof resp.you === 'string' ? resp.you : '';
            logger.operational('tournament:attach-client', 'ack/success', {
              matchId,
              roomCode: resp.roomCode,
              matchStatus: resp.matchStatus ?? opts?.matchStatus ?? null,
              hasRoom: Boolean(resp.roomCode),
              hasPlayers: roster.length > 0,
              localPlayerId,
              handCount,
            });
            attachedTournamentMatchIdRef.current = matchId;
            attachedSocketIdRef.current = activeSocket.id ?? null;
            const nextFailed = { ...failedTournamentAttachByMatchIdRef.current };
            delete nextFailed[matchId];
            failedTournamentAttachByMatchIdRef.current = nextFailed;
            if (typeof resp.tournamentId === 'string') {
              setActiveTournamentId(resp.tournamentId);
            } else if (opts?.tournamentId) {
              setActiveTournamentId(opts.tournamentId);
            }
            logger.operational('tournament:attach-client', 'applying join response', {
              roomCode: resp.roomCode,
              handCount,
            });
            applyJoinedRoomResponseRef.current(resp);
            {
              const tid = typeof resp.tournamentId === 'string' ? resp.tournamentId : opts?.tournamentId ?? null;
              const meta = resp.tournamentMatch as { round?: number; opponentUserId?: string | null } | undefined;
              const assigned = tournament.activeAssignedMatch?.matchId === matchId ? tournament.activeAssignedMatch : null;
              const round = (meta?.round ?? assigned?.round ?? 1) as 1 | 2 | 3;
              const kind = tid ? tournamentKindOf(tournament.myTournaments, tid) : null;
              trackTournamentMatchJoined({ matchId, round, opponentId: meta?.opponentUserId ?? assigned?.opponentId ?? null }, kind);
              if (typeof resp.roomCode === 'string') setTournamentGameContext({ roomCode: resp.roomCode, kind, round });
            }
            // The deadline already running for this state (reconnect resumes it, never restarts it).
            if (typeof resp.roomCode === 'string') {
              const ack = resp as { tournamentClock?: unknown; serverNow?: unknown };
              recordTournamentClock(resp.roomCode, ack.tournamentClock ?? null, ack.serverNow);
            }
            const joinedResp = joinedRoomResponseRef.current as {
              state?: GameState | null;
              you?: string;
            } | null;
            const hydratedState = joinedResp?.state ?? resp.state;
            const hydratedYou =
              typeof joinedResp?.you === 'string' ? joinedResp.you : localPlayerId;
            const hydratedHandCount = localHandCountFromJoinResponse({
              you: hydratedYou,
              state: hydratedState as { players?: Record<string, { hand?: unknown[] }> },
            });
            const playerIds = (hydratedState as { playerIds?: string[] } | null | undefined)?.playerIds;
            logger.operational('tournament', 'hydrate-check', {
              roomCode: resp.roomCode,
              localUserId: multiplayerIdentityUserId,
              localPlayerSeat: hydratedYou,
              player1Id: playerIds?.[0] ?? null,
              player2Id: playerIds?.[1] ?? null,
              handCount: hydratedHandCount,
              boneyardCount:
                (hydratedState as { boneyard?: unknown[] } | null | undefined)?.boneyard?.length ?? null,
              currentTurnPlayerId:
                typeof (hydratedState as { currentPlayerIndex?: number } | null)?.currentPlayerIndex ===
                  'number' && playerIds
                  ? playerIds[(hydratedState as { currentPlayerIndex: number }).currentPlayerIndex] ?? null
                  : null,
              appMode: appModeRef.current,
            });
            const hydratedGameOver = Boolean(
              (hydratedState as { gameOver?: boolean } | null | undefined)?.gameOver,
            );
            if (hydratedGameOver && typeof resp.tournamentId === 'string') {
              finalizeTournamentMatchSession({
                matchId,
                tournamentId: resp.tournamentId,
                roomCode: resp.roomCode ?? null,
                round:
                  resp.tournamentMatch && typeof (resp.tournamentMatch as { round?: number }).round === 'number'
                    ? (resp.tournamentMatch as { round: number }).round
                    : undefined,
              });
              setTournamentAttachPhase('idle');
              setTournamentAttachError(null);
              return true;
            }
            logger.operational('tournament:attach-client', 'switching-to-multiplayer', {
              matchId,
              roomCode: resp.roomCode,
            });
            setAppMode('multiplayer');
            setTournamentAttachPhase('idle');
            setTournamentAttachError(null);
            tournament.clearPendingMatch();
            tournament.clearRecoveryMatch();
            void tournament.recover();
            return true;
          }

          const errorMessage = resp?.error ?? 'Could not join tournament match.';
          failedTournamentAttachByMatchIdRef.current = {
            ...failedTournamentAttachByMatchIdRef.current,
            [matchId]: monotonicNow(),
          };
          setTournamentAttachPhase('failed');
          setTournamentAttachError(tournamentAttachErrorCopy(errorMessage));
          logger.operational('tournament:attach-client', 'ack/error', { matchId, error: errorMessage });
          if (errorMessage === 'match_completed') {
            const tournamentId = opts?.tournamentId ?? activeTournamentId ?? null;
            if (tournamentId) {
              markTerminalTournamentMatch({ matchId, tournamentId, roomCode: null });
              markTournamentGameOverConsumed(matchId);
              finalizeTournamentMatchSession({
                matchId,
                tournamentId,
                tournamentCompleted: tournament.tournamentPhase === 'completed',
              });
            } else {
              tournament.clearPendingMatch();
              tournament.clearRecoveryMatch();
              clearRecoverableRoomStateRef.current();
              resetMultiplayerRoomStateRef.current({ keepPlayers: true });
              setAppMode('tournament');
              void tournament.recover();
            }
          } else if (
            errorMessage === 'match_not_ready' ||
            errorMessage === 'tournament_not_assigned' ||
            errorMessage === 'room_unavailable' ||
            errorMessage === 'invalid_room'
          ) {
            tournament.clearPendingMatch();
            tournament.clearRecoveryMatch();
            void tournament.recover();
          }
          showToast(tournamentAttachErrorCopy(errorMessage), 2500);
          return false;
        } catch (err) {
          pendingTournamentAttachMatchIdRef.current = null;
          const message = err instanceof Error ? err.message : String(err);
          const isTimeout = message.includes('timed out');
          failedTournamentAttachByMatchIdRef.current = {
            ...failedTournamentAttachByMatchIdRef.current,
            [matchId]: monotonicNow(),
          };
          setTournamentAttachPhase('failed');
          setTournamentAttachError(isTimeout ? 'Join timed out. Try again.' : tournamentAttachErrorCopy(message));
          if (isTimeout) {
            logger.operational('tournament:attach-client', 'ack/timeout', { matchId });
          } else {
            logger.operational('tournament:attach-client', 'ack/error', { matchId, error: message });
          }
          showToast(isTimeout ? 'Join timed out. Try again.' : tournamentAttachErrorCopy(message), 2500);
          return false;
        }
      } finally {
        attachInFlightRef.current = null;
      }
    },
    [
      activeTournamentId,
      appModeRef,
      applyJoinedRoomResponseRef,
      attachInFlightRef,
      attachedTournamentMatchIdRef,
      attachedSocketIdRef,
      clearRecoverableRoomStateRef,
      connectRef,
      failedTournamentAttachByMatchIdRef,
      finalizeTournamentMatchSession,
      joinedRoomResponseRef,
      markTournamentGameOverConsumed,
      multiplayerIdentityUserId,
      pendingTournamentAttachMatchIdRef,
      resetMultiplayerRoomStateRef,
      setActiveTournamentId,
      setAppMode,
      setTournamentAttachError,
      setTournamentAttachPhase,
      showToast,
      socketRef,
      tournament,
    ],
  );

  const manualAttachPollRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposedRef = useRef(false);
  useEffect(() => {
    disposedRef.current = false;
    return () => {
      disposedRef.current = true;
      if (manualAttachPollRef.current !== null) clearTimeout(manualAttachPollRef.current);
      manualAttachPollRef.current = null;
    };
  }, []);

  const attachAssignedTournamentMatch = useCallback(
    (matchId: string) => {
      // A tapped Join also ends a Fritz Cup launch: later rounds never join on their own.
      const run = () => {
        attemptTournamentAttach(matchId, { manual: true })
          .then((started) => {
            if (started) tournament.endFritzLaunch();
          })
          .catch((err: unknown) => {
            logger.operational('tournament:attach-client', 'manual/unexpected-error', {
              matchId,
              error: err instanceof Error ? err.message : String(err),
            });
            if (disposedRef.current) return;
            setTournamentAttachPhase('failed');
            setTournamentAttachError(TOURNAMENT_JOIN_TRY_AGAIN_MESSAGE);
          });
      };
      if (socketRef.current?.connected) {
        run();
        return;
      }
      // A tap with no live connection — leaving a finished match drops the
      // socket, and tournament screens do not reconnect on their own (Phase
      // 3E) — connects first and joins once connected, instead of silently
      // skipping. A connection that never comes is a visible failure.
      setTournamentAttachPhase('pending');
      setTournamentAttachError(null);
      connectRef.current();
      const startedAt = monotonicNow();
      if (manualAttachPollRef.current !== null) clearTimeout(manualAttachPollRef.current);
      const poll = () => {
        manualAttachPollRef.current = null;
        if (disposedRef.current) return;
        if (socketRef.current?.connected) {
          run();
          return;
        }
        if (monotonicNow() - startedAt >= MANUAL_ATTACH_CONNECT_WAIT_MS) {
          logger.operational('tournament:attach-client', 'manual/connect-timeout', { matchId });
          setTournamentAttachPhase('failed');
          setTournamentAttachError("Couldn't reach the game server. Try again.");
          return;
        }
        manualAttachPollRef.current = setTimeout(poll, 100);
      };
      manualAttachPollRef.current = setTimeout(poll, 100);
    },
    [attemptTournamentAttach, connectRef, setTournamentAttachError, setTournamentAttachPhase, socketRef, tournament],
  );

  return {
    applyTournamentMetadataFromJoin,
    attemptTournamentAttach,
    attachAssignedTournamentMatch,
  };
}

export type TournamentAttachFlow = ReturnType<typeof useTournamentAttachFlow>;