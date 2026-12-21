import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { MatchmakingSocketScope } from './matchmakingSocketTypes';

const handlers = new Map<string, (payload: unknown) => void>();
vi.mock('../multiplayer/socketEventBus', () => ({
  registerRawSocketEventHandler: (name: string, fn: (payload: unknown) => void) => { handlers.set(name, fn); return () => handlers.delete(name); },
}));
vi.mock('../multiplayer/socketGuards', () => ({ wrapSocketHandler: (_n: string, fn: unknown) => fn }));

const { registerMatchmakingSocketHandlers } = await import('./registerMatchmakingSocketHandlers');

const offer = { roomCode: 'ROOM1', opponent: { userId: 'o', username: 'o', rating: 1000, isSim: false }, yourRating: 1000, countdownMs: 3000 };
const scope = (over: Partial<MatchmakingSocketScope> = {}): MatchmakingSocketScope => ({
  matchmaking: null, queueCounts: null, declineLateOffers: false, declineOffer: vi.fn(), ...over,
});

describe('queue:matched with no matchmaking screen mounted', () => {
  beforeEach(() => handlers.clear());

  it('a mounted screen answers the offer itself; nothing is declined on its behalf', () => {
    const onQueueMatched = vi.fn();
    const s = scope({ matchmaking: { onQueueMatched } as never, declineLateOffers: true });
    registerMatchmakingSocketHandlers({ getScope: () => s });
    handlers.get('queue:matched')!(offer);
    expect(onQueueMatched).toHaveBeenCalledWith(offer);
    expect(s.declineOffer).not.toHaveBeenCalled();
  });

  it('after a confirmed leave for Fritz practice (flag set), a stray offer is refused', () => {
    const s = scope({ declineLateOffers: true });
    registerMatchmakingSocketHandlers({ getScope: () => s });
    handlers.get('queue:matched')!(offer);
    expect(s.declineOffer).toHaveBeenCalledWith('ROOM1');
  });

  it('in every other case with no screen (a match already entered, a reconnect re-sending the same offer) the offer is left alone', () => {
    const s = scope({ declineLateOffers: false });
    registerMatchmakingSocketHandlers({ getScope: () => s });
    handlers.get('queue:matched')!(offer);
    expect(s.declineOffer).not.toHaveBeenCalled();
  });

  it('ignores an offer with no room code even when the flag is set', () => {
    const s = scope({ declineLateOffers: true });
    registerMatchmakingSocketHandlers({ getScope: () => s });
    handlers.get('queue:matched')!({ ...offer, roomCode: '' });
    expect(s.declineOffer).not.toHaveBeenCalled();
  });
});
