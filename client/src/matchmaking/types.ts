// Mirror of server/src/matchmaking/types.ts (client subset).

export type QueueUiState = 'idle' | 'searching' | 'matched' | 'in-match' | 'post-match' | 'timeout';

export type MatchFoundPayload = {
  roomCode: string;
  opponent: {
    userId: string;
    username: string;
    rating: number;
    isSim: boolean;
  };
  yourRating: number;
  countdownMs: number;
  /** Echo of the queue:join searchId (absent from older servers). */
  searchId?: string;
  /** Client-only: the room join never succeeded; the overlay offers Try again / Back to queue. */
  joinFailed?: boolean;
  /** Client-only: plain-language line shown under the failed-join title (e.g. you are offline). */
  joinNote?: string;
};

export type QueueStatusEvent = {
  state: 'idle' | 'searching' | 'matched' | 'timeout';
  elapsedMs: number;
  windowWidth: number;
  queueSize: number;
};

export type OnlineCountEvent = {
  online: number;
  queued: number;
};

export type QueueOfferCancelledEvent = {
  roomCode: string;
  reason: 'opponent_declined' | 'opponent_left' | 'seat_timeout' | 'sync_failed' | 'server_error';
  requeued: boolean;
};

export type QueueEndedEvent = { reason: 'replaced' | 'expired' };
