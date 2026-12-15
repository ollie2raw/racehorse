// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';
import { useMatchmaking } from './useMatchmaking';
import type { MatchFoundPayload } from './types';

const identity = { userId: 'u1', username: 'me' };

function offer(roomCode: string, searchId?: string): MatchFoundPayload {
  return {
    roomCode,
    searchId,
    opponent: { userId: 'u2', username: 'opp', rating: 1000, isSim: false },
    yourRating: 1000,
    countdownMs: 3000,
  };
}

function setup(handOff = true) {
  const emit = vi.fn();
  const socket = { connected: true, emit } as unknown as Socket;
  const onMatchReady = vi.fn(() => handOff);
  const hook = renderHook(() => useMatchmaking({ socket, identity, onMatchReady }));
  const scope = () => matchmakingSocketScopeRef.current.matchmaking!;
  const events = (name: string) => emit.mock.calls.filter((c) => c[0] === name);
  const joinId = () => (events('queue:join').at(-1)![1] as { searchId: string }).searchId;
  return { ...hook, emit, onMatchReady, scope, events, joinId };
}

describe('useMatchmaking integrity', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    matchmakingSocketScopeRef.current.matchmaking = null;
  });
  afterEach(() => vi.useRealTimers());

  it('accepts an offer with the matching searchId', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    expect(t.result.current.state).toBe('matched');
    expect(t.onMatchReady).toHaveBeenCalledTimes(1);
    expect(t.events('queue:decline')).toHaveLength(0);
  });

  it('old server without searchId is still accepted while searching', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1')));
    expect(t.result.current.state).toBe('matched');
  });

  it('declines a stale searchId and keeps searching', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', 'old-search')));
    expect(t.events('queue:decline')[0][1]).toEqual({ roomCode: 'R1' });
    expect(t.result.current.state).toBe('searching');
    expect(t.onMatchReady).not.toHaveBeenCalled();
  });

  it('declines a late offer after cancel and state stays idle', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    const id = t.joinId();
    act(() => t.result.current.cancel());
    act(() => t.scope().onQueueMatched(offer('R1', id)));
    expect(t.events('queue:decline')).toHaveLength(1);
    expect(t.result.current.state).toBe('idle');
  });

  it('declines an offer while idle', () => {
    const t = setup();
    act(() => t.scope().onQueueMatched(offer('R1')));
    expect(t.events('queue:decline')).toHaveLength(1);
    expect(t.result.current.state).toBe('idle');
  });

  it('ignores a duplicate offer for the accepted room without declining', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    expect(t.events('queue:decline')).toHaveLength(0);
    expect(t.onMatchReady).toHaveBeenCalledTimes(1);
  });

  it('unmount while searching emits queue:leave', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    t.unmount();
    expect(t.events('queue:leave')).toHaveLength(1);
  });

  it('unmount in matched before entering emits queue:decline', () => {
    const t = setup(false);
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    t.unmount();
    expect(t.events('queue:decline')[0][1]).toEqual({ roomCode: 'R1' });
    expect(t.events('queue:leave')).toHaveLength(0);
  });

  it('unmount during room hand-off emits neither', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    t.unmount();
    expect(t.events('queue:decline')).toHaveLength(0);
    expect(t.events('queue:leave')).toHaveLength(0);
  });

  it('offer_cancelled requeued=true returns to searching with a notice', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    act(() => t.scope().onQueueOfferCancelled({ roomCode: 'R1', reason: 'opponent_left', requeued: true }));
    expect(t.result.current.state).toBe('searching');
    expect(t.result.current.error).toMatch(/Searching again/);
  });

  it('offer_cancelled for an old room is ignored', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    act(() => t.scope().onQueueOfferCancelled({ roomCode: 'OLD', reason: 'opponent_left', requeued: false }));
    expect(t.result.current.state).toBe('matched');
  });

  it('queue:ended replaced goes idle with a notice', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueEnded());
    expect(t.result.current.state).toBe('idle');
    expect(t.result.current.error).toMatch(/another device or tab/);
  });

  it('ack timeout emits queue:leave and rejects later offers', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    const id = t.joinId();
    act(() => { vi.advanceTimersByTime(22_000); });
    expect(t.events('queue:leave')).toHaveLength(1);
    expect(t.result.current.state).toBe('idle');
    act(() => t.scope().onQueueMatched(offer('R1', id)));
    expect(t.events('queue:decline')).toHaveLength(1);
  });

  it("ack error 'cancelled' is a no-op", () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    const ack = t.events('queue:join')[0][2] as (r: unknown) => void;
    act(() => ack({ ok: false, error: 'cancelled' }));
    expect(t.result.current.state).toBe('searching');
    expect(t.result.current.error).toBeNull();
  });

  it('requeued offer_cancelled after hand-off started, then unmount, emits queue:leave', () => {
    const t = setup();
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    act(() => t.scope().onQueueOfferCancelled({ roomCode: 'R1', reason: 'opponent_left', requeued: true }));
    t.unmount();
    expect(t.events('queue:leave')).toHaveLength(1);
    expect(t.events('queue:decline')).toHaveLength(0);
  });

  it('late queue:timeout is ignored unless searching', () => {
    const t = setup();
    act(() => t.scope().onQueueTimeout());
    expect(t.result.current.state).toBe('idle');
    act(() => t.result.current.findMatch());
    act(() => t.scope().onQueueMatched(offer('R1', t.joinId())));
    act(() => t.scope().onQueueTimeout());
    expect(t.result.current.state).toBe('matched');
    act(() => t.scope().onQueueOfferCancelled({ roomCode: 'R1', reason: 'opponent_left', requeued: true }));
    act(() => t.scope().onQueueTimeout());
    expect(t.result.current.state).toBe('timeout');
  });

  describe('offer_cancelled requeued=false on the accepted room', () => {
    const cancel = { roomCode: 'R1', reason: 'seat_timeout', requeued: false } as const;
    function accepted() {
      const t = setup();
      act(() => t.result.current.findMatch());
      const oldId = t.joinId();
      act(() => t.scope().onQueueMatched(offer('R1', oldId)));
      return { t, oldId };
    }

    it('ends the search: idle + notice, sends nothing, a new search gets a new searchId', () => {
      const { t, oldId } = accepted();
      const before = t.emit.mock.calls.length;
      act(() => t.scope().onQueueOfferCancelled(cancel));
      expect(t.result.current.state).toBe('idle');
      expect(t.result.current.error).toBe('Match cancelled');
      expect(t.result.current.matched).toBeNull();
      expect(t.emit.mock.calls).toHaveLength(before);
      act(() => t.result.current.findMatch());
      expect(t.events('queue:join')).toHaveLength(2);
      expect(t.joinId()).not.toBe(oldId);
      expect(t.result.current.state).toBe('searching');
    });

    it('ignores wrong room, idle phase, and a second delivery', () => {
      const { t } = accepted();
      act(() => t.scope().onQueueOfferCancelled({ ...cancel, roomCode: 'OTHER' }));
      expect(t.result.current.state).toBe('matched');
      act(() => t.scope().onQueueOfferCancelled(cancel));
      act(() => t.result.current.findMatch());
      act(() => t.scope().onQueueOfferCancelled(cancel));
      expect(t.result.current.state).toBe('searching');
      expect(t.result.current.error).toBeNull();
      const idle = setup();
      act(() => idle.scope().onQueueOfferCancelled(cancel));
      expect(idle.result.current.state).toBe('idle');
      expect(idle.result.current.error).toBeNull();
    });

    it('declines a late offer for the old search after the cancel', () => {
      const { t, oldId } = accepted();
      act(() => t.scope().onQueueOfferCancelled(cancel));
      act(() => t.scope().onQueueMatched(offer('R2', oldId)));
      expect(t.events('queue:decline')).toEqual([['queue:decline', { roomCode: 'R2' }, expect.any(Function)]]);
      expect(t.result.current.state).toBe('idle');
    });
  });
});
