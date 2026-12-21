import { wrapSocketHandler } from '../multiplayer/socketGuards';
import {
  registerRawSocketEventHandler,
  type RawSocketHandler,
} from '../multiplayer/socketEventBus';
import { SOCKET_EVENTS } from '../multiplayer/socketEventRegistry';
import type { MatchmakingSocketScope } from './matchmakingSocketTypes';
import type {
  MatchFoundPayload,
  OnlineCountEvent,
  QueueOfferCancelledEvent,
} from './types';

export type RegisterMatchmakingSocketHandlersOptions = {
  getScope: () => MatchmakingSocketScope;
};

/**
 * Sole matchmaking socket registration point. Dispatches to matchmaking + queue-count delegates only —
 * no business logic in this file.
 */
export function registerMatchmakingSocketHandlers(
  options: RegisterMatchmakingSocketHandlersOptions,
): () => void {
  const { getScope } = options;
  const unregisters: Array<() => void> = [];

  const register = <T>(eventName: string, handler: (evt: T) => void) => {
    unregisters.push(
      registerRawSocketEventHandler(eventName, wrapSocketHandler(eventName, handler) as RawSocketHandler),
    );
  };


  register('queue:online', (evt: OnlineCountEvent) => {
    const scope = getScope();
    scope.matchmaking?.onQueueOnline(evt);
    scope.queueCounts?.onQueueOnline(evt);
  });
  register('queue:matched', (payload: MatchFoundPayload) => {
    const delegate = getScope().matchmaking;
    if (delegate) {
      delegate.onQueueMatched(payload);
      return;
    }
    // No matchmaking screen is mounted. Only when the player has gone off to an unrated Fritz game (a confirmed leave set the flag) is that a stray
    // offer nobody will answer: refuse it now, so the other player is re-queued at once instead of after the seat deadline. In every other case
    // (a match already entered, a reconnect re-sending the same offer) it is left alone.
    const scope = getScope();
    if (scope.declineLateOffers && typeof payload?.roomCode === 'string' && payload.roomCode) scope.declineOffer?.(payload.roomCode);
  });
  register('queue:timeout', () => getScope().matchmaking?.onQueueTimeout());
  register('queue:offer_cancelled', (evt: QueueOfferCancelledEvent) => getScope().matchmaking?.onQueueOfferCancelled(evt));
  register('queue:ended', () => getScope().matchmaking?.onQueueEnded());

  register(SOCKET_EVENTS.CONNECT, () => {
    const scope = getScope();
    scope.matchmaking?.onConnect();
    scope.queueCounts?.onConnect();
  });
  register(SOCKET_EVENTS.DISCONNECT, () => getScope().matchmaking?.onDisconnect());

  return () => {
    for (const unregister of unregisters) {
      unregister();
    }
  };
}