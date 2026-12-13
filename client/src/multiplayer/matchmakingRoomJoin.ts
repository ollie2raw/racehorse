import { describeJoinError } from './joinErrorCopy';
import type { RoomAckResponse, RoomJoinIdentity } from './roomTransport';

export type MatchmakingJoinSocket = {
  connected?: boolean;
  emit: (event: string, ...args: unknown[]) => void;
};

export type MatchmakingRoomJoinAttemptParams = {
  socket: MatchmakingJoinSocket | null;
  roomCode: string;
  currentJoinedRoom: string | null;
  normalizeRoomCode?: (value: unknown) => string;
};

export type MatchmakingRoomJoinEmitParams = {
  socket: MatchmakingJoinSocket;
  roomCode: string;
  identity: RoomJoinIdentity;
};

export type MatchmakingRoomJoinAckHandlers = {
  applyJoinedRoomResponse: (resp: RoomAckResponse) => void;
  showToast: (message: string, duration?: number) => void;
};

function defaultNormalizeRoomCode(value: unknown): string {
  return typeof value === 'string' ? value.trim().toUpperCase() : '';
}

export function canAttemptMatchmakingRoomJoin(params: MatchmakingRoomJoinAttemptParams): boolean {
  const normalize = params.normalizeRoomCode ?? defaultNormalizeRoomCode;
  const roomCode = normalize(params.roomCode);
  const activeSocket = params.socket;
  if (!activeSocket?.connected) {
    return false;
  }
  if (normalize(params.currentJoinedRoom) === roomCode) {
    return false;
  }
  return true;
}

export function emitMatchmakingRoomJoin(params: MatchmakingRoomJoinEmitParams): Promise<RoomAckResponse> {
  const roomCode = params.roomCode.trim().toUpperCase();
  return new Promise((resolve) => {
    params.socket.emit('room:join', roomCode, params.identity, (resp: RoomAckResponse) => {
      resolve(resp ?? {});
    });
  });
}

export function handleMatchmakingRoomJoinAck(
  resp: RoomAckResponse,
  handlers: MatchmakingRoomJoinAckHandlers,
): void {
  if (!resp?.ok) {
    handlers.showToast(describeJoinError(resp?.error, { source: 'match' }), 4000);
    return;
  }
  handlers.applyJoinedRoomResponse(resp);
}

/** How long one matched-room join waits for the server's ack before it is retried. */
export const MATCHMAKING_JOIN_ACK_TIMEOUT_MS = 6_000;
/** Total join attempts (first try + retries) before the player is shown a failure. */
export const MATCHMAKING_JOIN_MAX_ATTEMPTS = 2;
export const MATCHMAKING_JOIN_FAILED_MESSAGE =
  "We couldn't connect you to your match. Check your connection and try again.";

export type MatchmakingJoinRecoveryParams = MatchmakingRoomJoinEmitParams & {
  ackTimeoutMs?: number;
  maxAttempts?: number;
};

export type MatchmakingJoinRecovery = {
  /** Resolves once with the first live ack, or a failed ack after every attempt timed out. */
  promise: Promise<RoomAckResponse>;
  /** Stops waiting (unmount, superseded match). The promise then never resolves; late acks are ignored. */
  cancel: () => void;
};

/**
 * `emitMatchmakingRoomJoin` with a bounded ack wait and bounded retry. An ack that
 * arrives after its attempt timed out is ignored: the retry (or the failure) owns the outcome.
 */
export function emitMatchmakingRoomJoinWithRecovery(
  params: MatchmakingJoinRecoveryParams,
): MatchmakingJoinRecovery {
  const ackTimeoutMs = params.ackTimeoutMs ?? MATCHMAKING_JOIN_ACK_TIMEOUT_MS;
  const maxAttempts = Math.max(1, params.maxAttempts ?? MATCHMAKING_JOIN_MAX_ATTEMPTS);
  const roomCode = params.roomCode.trim().toUpperCase();
  let attempt = 0;
  let settled = false;
  let cancelled = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let resolveOuter: (resp: RoomAckResponse) => void = () => {};
  const promise = new Promise<RoomAckResponse>((resolve) => {
    resolveOuter = resolve;
  });

  const clearTimer = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
  };

  const run = () => {
    attempt += 1;
    const mine = attempt;
    timer = setTimeout(() => {
      timer = null;
      if (settled || cancelled || mine !== attempt) return;
      if (mine < maxAttempts) {
        run();
        return;
      }
      settled = true;
      resolveOuter({ ok: false, error: MATCHMAKING_JOIN_FAILED_MESSAGE });
    }, ackTimeoutMs);
    params.socket.emit('room:join', roomCode, params.identity, (resp: RoomAckResponse) => {
      if (settled || cancelled || mine !== attempt) return;
      settled = true;
      clearTimer();
      resolveOuter(resp ?? {});
    });
  };
  run();

  return {
    promise,
    cancel: () => {
      cancelled = true;
      clearTimer();
    },
  };
}

export type MatchJoinOutcome = 'apply' | 'show-failed' | 'ignore';

/**
 * What to do with a matched-room join result. A failed ack while the player is already seated in
 * that room is not a failure to show (the join raced a prior success); it must never be mapped to
 * "your match is no longer available" copy.
 */
export function decideMatchJoinOutcome(resp: RoomAckResponse | undefined, alreadyInRoom: boolean): MatchJoinOutcome {
  if (resp?.ok) return 'apply';
  return alreadyInRoom ? 'ignore' : 'show-failed';
}

export const MATCHMAKING_RETRY_OFFLINE_NOTE = "You're offline. Reconnecting; try again in a moment.";

/** A player-tapped "Try again" that cannot start a join: dismiss if seated/connected, else say we are offline. */
export function decideBlockedRetry(socketConnected: boolean): 'dismiss' | 'offline' {
  return socketConnected ? 'dismiss' : 'offline';
}
