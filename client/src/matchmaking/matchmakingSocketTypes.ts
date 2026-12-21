import type {
  MatchFoundPayload,
  OnlineCountEvent,
  QueueOfferCancelledEvent,
} from './types';

/** Queue search lifecycle — owned by useMatchmaking, invoked by the registrar only. */
export type MatchmakingSocketDelegates = {
  onQueueOnline: (evt: OnlineCountEvent) => void;
  onQueueMatched: (payload: MatchFoundPayload) => void;
  onQueueTimeout: () => void;
  onQueueOfferCancelled: (evt: QueueOfferCancelledEvent) => void;
  onQueueEnded: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
};

/** Read-only queue depth widget — owned by useQueueCounts, invoked by the registrar only. */
export type QueueCountSocketDelegates = {
  onQueueOnline: (evt: OnlineCountEvent) => void;
  onConnect: () => void;
};

export type MatchmakingSocketScope = {
  matchmaking: MatchmakingSocketDelegates | null;
  queueCounts: QueueCountSocketDelegates | null;
  /**
   * True from a confirmed leave for an unrated Fritz practice game until a matchmaking screen mounts again. While it is true and no screen is mounted,
   * an offer that still arrives is refused (`declineOffer`) instead of left to expire. Never set otherwise: with no screen mounted for any other reason
   * (a match already entered, a reconnect that re-sends the same offer) an offer must be left alone.
   */
  declineLateOffers: boolean;
  /** Provided by the app host, which owns the socket. */
  declineOffer: ((roomCode: string) => void) | null;
};