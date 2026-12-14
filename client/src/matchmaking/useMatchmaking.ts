import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Socket } from 'socket.io-client';
import { describeJoinError } from '../multiplayer/joinErrorCopy';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';
import type {
  MatchFoundPayload,
  OnlineCountEvent,
  QueueEndedEvent,
  QueueOfferCancelledEvent,
  QueueUiState,
} from './types';

type Identity = { userId: string; username: string } | null;

export type UseMatchmakingArgs = {
  socket: Socket | null;
  identity: Identity;
  /** Return false when the room hand-off did NOT start (so leaving the screen still declines the offer). */
  onMatchReady: (payload: MatchFoundPayload) => void | boolean;
};

export type UseMatchmakingReturn = {
  state: QueueUiState;
  searchStartedAtMs: number | null;
  online: number;
  queued: number;
  matched: MatchFoundPayload | null;
  error: string | null;
  findMatch: () => void;
  cancel: () => void;
  acceptTimeoutBotFallback: () => void;
  reset: () => void;
  /** The room hand-off started later than the offer (deferred join): leaving must not decline. */
  markEntering: () => void;
  /** Ask the server for current online / queue counts (also used on socket connect). */
  refreshOnlineCounts: () => void;
};

/**
 * React hook around the matchmaking socket protocol.
 *
 * Socket ingress is owned by registerMatchmakingSocketHandlers — this hook assigns delegates only.
 *
 *   queue:join   →  put me in the queue
 *   queue:leave  →  pull me out
 *   queue:matched (server-pushed) →  match found, fire `onMatchReady`
 *   queue:timeout (server-pushed) →  90s elapsed, no match
 *   queue:online  (server-pushed) →  global online + queue count
 */
export function useMatchmaking({ socket, identity, onMatchReady }: UseMatchmakingArgs): UseMatchmakingReturn {
  const [state, setState] = useState<QueueUiState>('idle');
  const [searchStartedAtMs, setSearchStartedAtMs] = useState<number | null>(null);
  const [online, setOnline] = useState(0);
  const [queued, setQueued] = useState(0);
  const [matched, setMatched] = useState<MatchFoundPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const onMatchReadyRef = useRef(onMatchReady);
  /** Guards stale queue:join ack / timeout after cancel or disconnect */
  const joinGenerationRef = useRef(0);
  const joinAckTimerRef = useRef<number | null>(null);
  const queueUiStateRef = useRef<QueueUiState>('idle');
  const socketRef = useRef(socket);
  useLayoutEffect(() => { socketRef.current = socket; }, [socket]);
  /** Current search attempt id; null = no live search. Late offers from older searches fail the match. */
  const searchIdRef = useRef<string | null>(null);
  const acceptedRoomRef = useRef<string | null>(null);
  const enteringRoomRef = useRef(false);

  const setPhase = useCallback((next: QueueUiState) => {
    queueUiStateRef.current = next;
    setState(next);
  }, []);

  const send = useCallback((event: string, payload: object = {}) => {
    const s = socketRef.current;
    if (s?.connected) s.emit(event, payload, () => undefined);
  }, []);

  useEffect(() => { onMatchReadyRef.current = onMatchReady; }, [onMatchReady]);

  const clearJoinAckTimer = useCallback(() => {
    if (joinAckTimerRef.current != null) {
      window.clearTimeout(joinAckTimerRef.current);
      joinAckTimerRef.current = null;
    }
  }, []);

  /** Ends the current search generation: later acks/offers for it are ignored. */
  const endSearch = useCallback((next: QueueUiState, msg: string | null = null) => {
    joinGenerationRef.current += 1;
    searchIdRef.current = null;
    acceptedRoomRef.current = null;
    clearJoinAckTimer();
    setSearchStartedAtMs(null);
    setMatched(null);
    setError(msg);
    setPhase(next);
  }, [clearJoinAckTimer, setPhase]);

  const applyOnlineAck = useCallback((resp: { online?: number; queued?: number } | undefined) => {
    if (typeof resp?.online === 'number') setOnline(resp.online);
    if (typeof resp?.queued === 'number') setQueued(resp.queued);
  }, []);

  const refreshOnlineCounts = useCallback(() => {
    if (!socket?.connected) return;
    socket.emit('queue:online', {}, (resp: { online?: number; queued?: number } | undefined) => {
      applyOnlineAck(resp);
    });
  }, [socket, applyOnlineAck]);

  // Delegates are re-assigned every render (handlers close over fresh state), so no deps array.
  useLayoutEffect(() => {
    matchmakingSocketScopeRef.current.matchmaking = socket
      ? {
          onQueueOnline: (evt: OnlineCountEvent) => {
            setOnline(evt?.online ?? 0);
            setQueued(evt?.queued ?? 0);
          },
          onQueueMatched: (payload: MatchFoundPayload) => {
            if (acceptedRoomRef.current === payload.roomCode) return;
            if (
              queueUiStateRef.current !== 'searching'
              || (payload.searchId != null && payload.searchId !== searchIdRef.current)
            ) {
              send('queue:decline', { roomCode: payload.roomCode });
              return;
            }
            clearJoinAckTimer();
            acceptedRoomRef.current = payload.roomCode;
            setError(null);
            setMatched(payload);
            setPhase('matched');
            enteringRoomRef.current = onMatchReadyRef.current(payload) !== false;
          },
          onQueueTimeout: () => {
            if (queueUiStateRef.current !== 'searching') return;
            clearJoinAckTimer();
            searchIdRef.current = null;
            setPhase('timeout');
          },
          onQueueOfferCancelled: (evt: QueueOfferCancelledEvent) => {
            if (!evt.requeued || evt.roomCode !== acceptedRoomRef.current || queueUiStateRef.current !== 'matched') return;
            acceptedRoomRef.current = null;
            enteringRoomRef.current = false;
            setMatched(null);
            setError('Opponent left. Searching again…');
            setPhase('searching');
          },
          onQueueEnded: (evt: QueueEndedEvent) => {
            if (queueUiStateRef.current === 'searching' || queueUiStateRef.current === 'matched') {
              endSearch('idle', evt?.reason === 'replaced' ? 'Searching started on another device or tab' : 'Search ended.');
            }
          },
          onConnect: refreshOnlineCounts,
          onDisconnect: () => {
            setOnline(0);
            setQueued(0);
            if (queueUiStateRef.current === 'searching' || queueUiStateRef.current === 'matched') {
              endSearch('idle', 'Lost connection to the game server.');
            }
          },
        }
      : null;
  });


  useEffect(() => {
    return () => {
      matchmakingSocketScopeRef.current.matchmaking = null;
    };
  }, []);

  const findMatch = useCallback(() => {
    if (!socket?.connected) {
      setError('Not connected to the game server. Open Multiplayer again or check your connection.');
      return;
    }
    if (!identity) {
      setError('Sign in to find a match.');
      return;
    }
    endSearch('searching');
    const gen = joinGenerationRef.current;
    const searchId = (searchIdRef.current = makeSearchId());
    enteringRoomRef.current = false;
    setSearchStartedAtMs(Date.now());
    joinAckTimerRef.current = window.setTimeout(() => {
      joinAckTimerRef.current = null;
      if (joinGenerationRef.current !== gen) return;
      endSearch(
        'idle',
        'Matchmaking did not respond. The socket may be disconnected (try leaving Multiplayer and returning) or the server is slow to wake (Render free tier).',
      );
      send('queue:leave');
    }, 22_000);
    socket.emit('queue:join', { ...identity, searchId }, (resp: { ok: boolean; error?: string; online?: number; queued?: number } | undefined) => {
      if (joinGenerationRef.current !== gen) return;
      clearJoinAckTimer();
      applyOnlineAck(resp);
      if (!resp?.ok && resp?.error !== 'cancelled') endSearch('idle', queueJoinErrorMessage(resp?.error));
    });
  }, [socket, identity, clearJoinAckTimer, applyOnlineAck, endSearch, send]);

  const cancel = useCallback(() => {
    endSearch('idle');
    send('queue:leave');
  }, [endSearch, send]);

  const acceptTimeoutBotFallback = useCallback(() => {
    clearJoinAckTimer();
    setSearchStartedAtMs(null);
    setPhase('idle');
  }, [clearJoinAckTimer, setPhase]);

  const reset = useCallback(() => endSearch('idle'), [endSearch]);
  const markEntering = () => { enteringRoomRef.current = true; };

  // Leaving the screen must not leave a live ticket. Entering the matched room (the success path)
  // sets enteringRoomRef and sends nothing: the server ignores leave after an offer and a
  // decline would abort a valid match.
  useEffect(() => () => {
    clearJoinAckTimer();
    if (enteringRoomRef.current) return;
    const phase = queueUiStateRef.current;
    if (phase === 'searching') send('queue:leave');
    else if (phase === 'matched') send('queue:decline', { roomCode: acceptedRoomRef.current });
  }, [clearJoinAckTimer, send]);

  return {
    state,
    searchStartedAtMs,
    online,
    queued,
    matched,
    error,
    findMatch,
    cancel,
    acceptTimeoutBotFallback,
    reset,
    markEntering,
    refreshOnlineCounts,
  };
}

const makeSearchId = (): string => `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

/**
 * Maps a queue:join ack code to player copy (joinErrorCopy, source 'queue'); raw codes are never
 * shown. `queue_unavailable` stays a plain try-again, never a moderation detail.
 */
export function queueJoinErrorMessage(code: string | undefined): string {
  return describeJoinError(code, { source: 'queue' });
}
