import { useEffect, useRef } from 'react';
import type { Dispatch, MutableRefObject, SetStateAction } from 'react';
import { isTerminalTournamentMatch } from '../../../tournament/terminalMatches';
import { shouldDeferTournamentMatchFinalize } from '../../../tournament/tournamentPostgamePolicy';
import type { TournamentSessionSocketDelegates } from '../../../tournament/tournamentSocketTypes';
import type { TournamentAttachRuntime } from '../../../multiplayer/runtime/tournamentRuntime';
import type { TournamentAttachRefs } from './useTournamentAttachRefs';
import type { TournamentSessionState } from './useTournamentSessionState';
import type { TournamentSessionNavigation } from './useTournamentSessionNavigation';
import type { TournamentHookApi } from './tournamentMatchSessionTypes';
import { buildPrivateAbandonedCopy } from './privateAbandonedCopy';
import { logger } from '../../../utils/logger';

type UseTournamentSessionSocketsParams = {
  attachRuntime: TournamentAttachRuntime;
  authUserId: string | null;
  multiplayerIdentityUserId: string;
  normalizeRoomCode: (code: string | null | undefined) => string;
  setActionError: Dispatch<SetStateAction<string>>;
  tournament: TournamentHookApi;
  sessionState: TournamentSessionState;
  attachRefs: TournamentAttachRefs;
  navigation: TournamentSessionNavigation;
  onTournamentMatchAbandoned: (notice: {
    context: 'tournament';
    title: string;
    detail: string;
    tournamentId: string;
  }) => void;
  onPrivateMatchAbandoned: (notice: {
    context: 'multiplayer';
    title: string;
    detail: string;
  }) => void;
};

export type UseTournamentSessionSocketsResult = {
  sessionSocketDelegatesRef: MutableRefObject<TournamentSessionSocketDelegates>;
};

export function useTournamentSessionSockets({
  attachRuntime,
  authUserId,
  multiplayerIdentityUserId,
  normalizeRoomCode,
  setActionError,
  tournament,
  sessionState,
  attachRefs,
  navigation,
  onTournamentMatchAbandoned,
  onPrivateMatchAbandoned,
}: UseTournamentSessionSocketsParams): UseTournamentSessionSocketsResult {
  const { sessionRef } = attachRuntime.sessionRuntime;
  const { clearRecoverableRoomStateRef, resetMultiplayerRoomStateRef } = attachRuntime.recoveryRuntime;
  const { appModeRef, setAppMode } = attachRuntime.navigationRuntime;

  const {
    activeTournamentId,
    setActiveTournamentId,
    setTournamentSubView,
    completedTournamentId,
    setCompletedTournamentId,
  } = sessionState;

  const { attachedTournamentMatchIdRef } = attachRefs;
  const { finalizeTournamentMatchSession } = navigation;

  const handledAbandonedRoomRef = useRef<string | null>(null);
  const sessionSocketDelegatesRef = useRef<TournamentSessionSocketDelegates>({
    onTournamentCompleted: () => undefined,
    onMatchCompleted: () => undefined,
    onMatchAbandoned: () => undefined,
  });

  // eslint-disable-next-line react-hooks/refs -- lazy-initialized singleton read during render — the React useRef-docs idiom (if (!ref.current) ref.current = new X()); the rule does not model it
  sessionSocketDelegatesRef.current = {
    onTournamentCompleted: (payload) => {
      if (!payload?.tournamentId) return;
      setCompletedTournamentId(payload.tournamentId);
    },
    onMatchCompleted: (payload) => {
      if (!payload?.tournamentId || !payload?.matchId) return;
      if (isTerminalTournamentMatch(payload.matchId)) return;
      const currentUserId = authUserId ?? multiplayerIdentityUserId;
      if (
        shouldDeferTournamentMatchFinalize({
          appMode: appModeRef.current,
          attachedMatchId: attachedTournamentMatchIdRef.current,
          payloadMatchId: payload.matchId,
          winnerSource: payload.winnerSource ?? null,
          lostByMe: Boolean(payload.winnerId && currentUserId && payload.winnerId !== currentUserId),
        })
      ) {
        logger.operational('tournament:complete', 'deferring finalize until postgame overlay', {
          matchId: payload.matchId,
        });
        void tournament.openBracket(payload.tournamentId);
        void tournament.refresh();
        return;
      }
      finalizeTournamentMatchSession({
        matchId: payload.matchId,
        tournamentId: payload.tournamentId,
        roomCode: payload.roomCode,
        round: payload.round,
        tournamentCompleted: payload.round === 3,
      });
    },
    onMatchAbandoned: (payload) => {
      const currentUserId = authUserId ?? multiplayerIdentityUserId;
      if (
        !payload?.roomCode ||
        normalizeRoomCode(payload.roomCode) !== normalizeRoomCode(sessionRef.current.context.roomCode)
      ) {
        return;
      }
      if (payload.abandonedUserId && payload.abandonedUserId === currentUserId) {
        return;
      }
      // A repeated delivery for the same room must not re-run navigation or the notice.
      const handledKey = normalizeRoomCode(payload.roomCode);
      if (handledAbandonedRoomRef.current === handledKey) return;
      handledAbandonedRoomRef.current = handledKey;
      logger.operational('leave-game', 'received opponent abandoned', {
        roomCode: payload.roomCode,
        abandonedUserId: payload.abandonedUserId ?? null,
      });
      clearRecoverableRoomStateRef.current();
      resetMultiplayerRoomStateRef.current({ keepPlayers: true });
      setActionError('');
      if (payload.isTournament && payload.tournamentId) {
        setActiveTournamentId(payload.tournamentId);
        setTournamentSubView('bracket');
        setAppMode('tournament');
        void tournament.openBracket(payload.tournamentId);
        void tournament.refresh();
        onTournamentMatchAbandoned({
          context: 'tournament',
          // The server sends this once the forfeit is applied — after leaving
          // or after too many missed turns — so name neither cause.
          title: 'Your opponent forfeited',
          detail: 'The match is over and you advance.',
          tournamentId: payload.tournamentId,
        });
        return;
      }
      setAppMode('multiplayer');
      onPrivateMatchAbandoned({
        context: 'multiplayer',
        ...buildPrivateAbandonedCopy(payload),
      });
    },
  };

  useEffect(() => {
    if (!completedTournamentId) return;
    const ours =
      completedTournamentId === activeTournamentId ||
      tournament.registrations.some((r) => r.tournament_id === completedTournamentId);
    if (ours) {
      clearRecoverableRoomStateRef.current();
      resetMultiplayerRoomStateRef.current({ keepPlayers: true });
      setActiveTournamentId(completedTournamentId);
      setTournamentSubView('result');
      setAppMode('tournament');
    }
    setCompletedTournamentId(null);
  }, [
    activeTournamentId,
    clearRecoverableRoomStateRef,
    completedTournamentId,
    resetMultiplayerRoomStateRef,
    setActiveTournamentId,
    setAppMode,
    setCompletedTournamentId,
    setTournamentSubView,
    tournament.registrations,
  ]);

  return { sessionSocketDelegatesRef };
}