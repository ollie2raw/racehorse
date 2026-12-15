// @vitest-environment jsdom
/**
 * Deferred join (offer arrived while the screen thought the socket was down) and effect identity
 * stability. REAL MatchmakingScreen + REAL useMatchmaking; only the socket is faked.
 *
 * Vitest runs through vite.config.ts, whose react plugin carries babel-plugin-react-compiler, so
 * these tests run with the compiler ON (same as production). The emit-count assertions below do
 * not depend on that: an effect that re-fires because a callback identity changed would emit
 * again (or join twice) with the compiler on or off.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';
import type { MatchFoundPayload } from './types';

vi.mock('../components', () => ({ GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen } = await import('./MatchmakingScreen');

const identity = { userId: 'u1', username: 'me' };
const offer = (roomCode: string, searchId?: string): MatchFoundPayload => ({
  roomCode,
  searchId,
  opponent: { userId: 'u2', username: 'opp', rating: 1000, isSim: false },
  yourRating: 1000,
  countdownMs: 3000,
});

function setup() {
  const emit = vi.fn();
  const on = vi.fn();
  const off = vi.fn();
  const socket = { connected: true, emit, on, off } as unknown as Socket;
  const onAutoJoinRoom = vi.fn();
  const onRetryConnect = vi.fn();
  const base = {
    socket,
    identity,
    onBackHome: vi.fn(),
    onOpenPrivateMatch: vi.fn(),
    onRetryConnect,
  };
  const el = (isConnected: boolean, extra: Record<string, unknown> = {}, join = onAutoJoinRoom) => (
    <MatchmakingScreen {...base} isConnected={isConnected} onAutoJoinRoom={join} {...extra} />
  );
  const utils = render(el(true));
  const events = (n: string) => emit.mock.calls.filter((c) => c[0] === n);
  const scope = () => matchmakingSocketScopeRef.current.matchmaking!;
  const search = () => {
    fireEvent.click(screen.getByRole('button', { name: /Find Match/ }));
    return (events('queue:join').at(-1)![1] as { searchId: string }).searchId;
  };
  return { ...utils, el, emit, on, off, events, scope, search, onAutoJoinRoom, onRetryConnect };
}

describe('MatchmakingScreen deferred join after a reconnect', () => {
  beforeEach(() => {
    matchmakingSocketScopeRef.current.matchmaking = null;
  });

  it('a valid deferred join still joins once the socket is back, and leaving then does not decline it', () => {
    const t = setup();
    const id = t.search();
    t.rerender(t.el(false));
    act(() => { t.scope().onQueueMatched(offer('ROOM1', id)); });
    expect(t.onRetryConnect).toHaveBeenCalled();
    expect(t.onAutoJoinRoom).not.toHaveBeenCalled();
    t.rerender(t.el(true));
    expect(t.onAutoJoinRoom).toHaveBeenCalledTimes(1);
    expect(t.onAutoJoinRoom.mock.calls[0][0].roomCode).toBe('ROOM1');
    t.rerender(t.el(false));
    t.rerender(t.el(true));
    expect(t.onAutoJoinRoom).toHaveBeenCalledTimes(1);
    t.unmount();
    expect(t.events('queue:decline')).toHaveLength(0);
    expect(t.events('queue:leave')).toHaveLength(0);
  });

  it.each([
    ['offer_cancelled (requeued)', (s: ReturnType<typeof setup>) => s.scope().onQueueOfferCancelled({ roomCode: 'ROOM1', requeued: true } as never)],
    ['queue:ended', (s: ReturnType<typeof setup>) => s.scope().onQueueEnded()],
    ['disconnect', (s: ReturnType<typeof setup>) => s.scope().onDisconnect()],
  ])('a voided offer (%s) never fires its deferred join after the reconnect', (_n, void_) => {
    const t = setup();
    const id = t.search();
    t.rerender(t.el(false));
    act(() => { t.scope().onQueueMatched(offer('ROOM1', id)); });
    act(() => { void_(t); });
    t.rerender(t.el(true));
    expect(t.onAutoJoinRoom).not.toHaveBeenCalled();
  });
});

describe('MatchmakingScreen offer_cancelled requeued=false', () => {
  beforeEach(() => {
    matchmakingSocketScopeRef.current.matchmaking = null;
  });

  it('shows the notice with Find Match enabled and starts a fresh search with exactly one join', () => {
    const t = setup();
    const id = t.search();
    act(() => { t.scope().onQueueMatched(offer('ROOM1', id)); });
    const before = t.emit.mock.calls.length;
    act(() => { t.scope().onQueueOfferCancelled({ roomCode: 'ROOM1', reason: 'seat_timeout', requeued: false } as never); });
    expect(t.emit.mock.calls).toHaveLength(before);
    expect(screen.getByText('Match cancelled')).toBeTruthy();
    const btn = screen.getByRole('button', { name: /Find Match/ }) as HTMLButtonElement;
    expect(btn.disabled).toBe(false);
    fireEvent.click(btn);
    expect(t.events('queue:join')).toHaveLength(2);
    expect((t.events('queue:join')[1][1] as { searchId: string }).searchId).not.toBe(id);
  });

  it('a deferred join never fires after the cancel and the reconnect', () => {
    const t = setup();
    const id = t.search();
    t.rerender(t.el(false));
    act(() => { t.scope().onQueueMatched(offer('ROOM1', id)); });
    expect(t.onAutoJoinRoom).not.toHaveBeenCalled();
    act(() => { t.scope().onQueueOfferCancelled({ roomCode: 'ROOM1', reason: 'seat_timeout', requeued: false } as never); });
    t.rerender(t.el(true));
    expect(t.onAutoJoinRoom).not.toHaveBeenCalled();
    expect(t.events('queue:decline')).toHaveLength(0);
    expect(t.events('queue:leave')).toHaveLength(0);
  });
});

describe('MatchmakingScreen effect identity stability (React Compiler on)', () => {
  beforeEach(() => {
    matchmakingSocketScopeRef.current.matchmaking = null;
  });

  it('re-renders with new callbacks, new props and connection flips never re-emit join/leave or re-run auto-join', () => {
    const t = setup();
    t.search();
    expect(t.events('queue:join')).toHaveLength(1);
    for (let i = 0; i < 5; i++) {
      // brand-new inline callbacks every time (parent re-render), changing rating, flipping isConnected
      t.rerender(t.el(i % 2 === 0, { myRating: 1000 + i, onRetryConnect: vi.fn(), onBackHome: vi.fn() }, vi.fn()));
    }
    t.rerender(t.el(true));
    expect(t.events('queue:join')).toHaveLength(1);
    expect(t.events('queue:leave')).toHaveLength(0);
    expect(t.events('queue:decline')).toHaveLength(0);
    expect(t.onAutoJoinRoom).not.toHaveBeenCalled();
    // the screen never registers socket listeners itself (the registrar owns that)
    expect(t.on).not.toHaveBeenCalled();
    expect(t.off).not.toHaveBeenCalled();
  });

  it('an accepted offer hands off exactly once across later re-renders', () => {
    const t = setup();
    const id = t.search();
    act(() => { t.scope().onQueueMatched(offer('ROOM1', id)); });
    expect(t.onAutoJoinRoom).toHaveBeenCalledTimes(1);
    for (let i = 0; i < 4; i++) t.rerender(t.el(true, { myRating: i }, vi.fn()));
    expect(t.onAutoJoinRoom).toHaveBeenCalledTimes(1);
    expect(t.events('queue:join')).toHaveLength(1);
  });
});
