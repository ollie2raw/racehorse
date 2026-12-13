import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type SetStateAction } from 'react';
import type { Socket } from 'socket.io-client';
import type { GameState } from '../../../types';
import { emitGameRematch, emitGameStart } from '../../../multiplayer/roomTransport';
import type { SessionEvent } from '../../../multiplayer/session/sessionTypes';

/** How long a sent rematch request waits for the opponent before the player is released. */
export const REMATCH_WAIT_MS = 60_000;
export const REMATCH_NO_RESPONSE_MESSAGE =
  "Your opponent hasn't answered the rematch. Ask again, or head back to the lobby.";

export type UseStartGameAndRematchParams = {
  /** Test seam: override the rematch wait. */
  rematchWaitMs?: number;
  socket: Socket | null;
  joinedRoom: string | null;
  state: GameState | null;
  rematchRequested: boolean;
  dispatchSession: (event: SessionEvent) => void;
  schedulePlayerReadyRef: MutableRefObject<() => Promise<void>>;
  trySchedulePlayerReadyRef: MutableRefObject<() => void>;
  setError: Dispatch<SetStateAction<string>>;
  setActionError: Dispatch<SetStateAction<string>>;
  setPendingUiAction: Dispatch<
    SetStateAction<null | 'create' | 'join' | 'start' | 'draw' | 'pass' | 'play'>
  >;
  setRematchRequested: Dispatch<SetStateAction<boolean>>;
  showToast: (message: string, duration?: number) => void;
  onGameStart: () => void;
};

export type UseStartGameAndRematchResult = {
  startGame: () => Promise<void>;
  requestRematch: () => void;
};

/**
 * startGame / requestRematch handlers, extracted verbatim from
 * useLiveMatchActions. These don't touch the gameplay-action idempotency
 * machinery (requestId/logicalGameplayActionRef), so they're independent of
 * the DRAW/PASS/MOVE flows.
 */
export function useStartGameAndRematch(
  params: UseStartGameAndRematchParams,
): UseStartGameAndRematchResult {
  const {
    socket,
    joinedRoom,
    state,
    rematchRequested,
    dispatchSession,
    schedulePlayerReadyRef,
    trySchedulePlayerReadyRef,
    setError,
    setActionError,
    setPendingUiAction,
    setRematchRequested,
    showToast,
    onGameStart,
    rematchWaitMs = REMATCH_WAIT_MS,
  } = params;

  const rematchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rematchAttemptRef = useRef(0);
  const clearRematchTimer = useCallback(() => {
    if (rematchTimerRef.current !== null) {
      clearTimeout(rematchTimerRef.current);
      rematchTimerRef.current = null;
    }
  }, []);
  // Unmount, or the finished game is gone (rematch started / left the room): stop waiting.
  useEffect(() => {
    if (!state?.gameOver || !joinedRoom) {
      rematchAttemptRef.current += 1;
      clearRematchTimer();
    }
  }, [state?.gameOver, joinedRoom, clearRematchTimer]);
  useEffect(() => () => {
    rematchAttemptRef.current += 1;
    clearRematchTimer();
  }, [clearRematchTimer]);

  const startGame = useCallback(async () => {
    setError('');
    setActionError('');
    if (!socket || !joinedRoom) return setError('Not in a room.');
    setPendingUiAction('start');
    onGameStart();
    try {
      const resp = await emitGameStart(socket, joinedRoom);
      if (!resp?.ok) {
        if (resp?.error === 'waiting_for_ready') {
          dispatchSession({ type: 'ROOM_REQUEST_READY' });
          void schedulePlayerReadyRef.current();
          trySchedulePlayerReadyRef.current();
          return setError('waiting_for_ready');
        }
        return setError(resp?.error ?? 'Unable to start game.');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Action failed', 2000);
    } finally {
      setPendingUiAction((prev) => (prev === 'start' ? null : prev));
    }
  }, [
    socket,
    joinedRoom,
    setError,
    showToast,
    onGameStart,
    dispatchSession,
    schedulePlayerReadyRef,
    trySchedulePlayerReadyRef,
    setActionError,
    setPendingUiAction,
  ]);

  const requestRematch = useCallback(() => {
    if (!socket || !joinedRoom || !state?.gameOver || rematchRequested) return;
    setRematchRequested(true);
    clearRematchTimer();
    rematchAttemptRef.current += 1;
    const attempt = rematchAttemptRef.current;
    // Bounded wait: an opponent who never answers must not leave "Waiting" up forever.
    rematchTimerRef.current = setTimeout(() => {
      rematchTimerRef.current = null;
      if (rematchAttemptRef.current !== attempt) return;
      rematchAttemptRef.current += 1;
      setRematchRequested(false);
      showToast(REMATCH_NO_RESPONSE_MESSAGE, 6000);
    }, rematchWaitMs);
    emitGameRematch(socket, joinedRoom, (resp) => {
      if (rematchAttemptRef.current !== attempt) return; // timed out, superseded, or left: stale ack
      if (!resp?.ok) {
        clearRematchTimer();
        setRematchRequested(false);
        showToast(resp?.error ?? 'Rematch failed.');
        return;
      }
      if (resp?.started) {
        clearRematchTimer();
        setRematchRequested(false);
      }
    });
  }, [socket, joinedRoom, state?.gameOver, rematchRequested, rematchWaitMs, showToast, setRematchRequested, clearRematchTimer]);

  return { startGame, requestRematch };
}
