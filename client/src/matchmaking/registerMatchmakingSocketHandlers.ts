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
  QueueEndedEvent,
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
  register('queue:matched', (payload: MatchFoundPayload) => getScope().matchmaking?.onQueueMatched(payload));
  register('queue:timeout', () => getScope().matchmaking?.onQueueTimeout());
  register('queue:offer_cancelled', (evt: QueueOfferCancelledEvent) => getScope().matchmaking?.onQueueOfferCancelled(evt));
  register('queue:ended', (evt: QueueEndedEvent) => getScope().matchmaking?.onQueueEnded(evt));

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