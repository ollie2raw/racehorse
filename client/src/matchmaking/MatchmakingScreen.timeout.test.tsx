// @vitest-environment jsdom
/**
 * Track C: the "No opponent found" state must not promise an action that has no control.
 * REAL MatchmakingScreen + REAL useMatchmaking; only the socket is faked, and the timeout
 * is delivered the way production delivers it (server push into the registrar's scope).
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';
import { matchmakingSocketScopeRef } from './matchmakingSocketScope';

vi.mock('../components', () => ({ GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen } = await import('./MatchmakingScreen');

function fakeSocket() {
  const emit = vi.fn();
  return { socket: { connected: true, emit } as unknown as Socket, emit };
}

function setup(extra: Record<string, unknown> = {}) {
  const { socket, emit } = fakeSocket();
  const onNavigate = vi.fn();
  const utils = render(
    <MatchmakingScreen
      socket={socket}
      identity={{ userId: 'u1', username: 'me' }}
      isConnected
      onBackHome={vi.fn()}
      onOpenPrivateMatch={vi.fn()}
      onAutoJoinRoom={vi.fn()}
      onNavigate={onNavigate}
      {...extra}
    />,
  );
  return { ...utils, emit, onNavigate };
}

function enterTimeout() {
  // A queue:timeout only applies to a live search.
  fireEvent.click(screen.getByRole('button', { name: /Find Match/i }));
  act(() => {
    matchmakingSocketScopeRef.current.matchmaking?.onQueueTimeout();
  });
}

function queueJoinCalls(emit: ReturnType<typeof vi.fn>) {
  return emit.mock.calls.filter((c) => c[0] === 'queue:join');
}

describe('MatchmakingScreen: queue timeout', () => {
  beforeEach(() => {
    matchmakingSocketScopeRef.current.matchmaking = null;
  });

  it('shows the timeout state with a way to search again', () => {
    setup();
    enterTimeout();
    expect(screen.getByRole('heading', { name: /No opponent found/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Search again/i })).toBeInTheDocument();
  });

  it('every action the copy offers has a matching control', () => {
    setup();
    enterTimeout();
    const copy = document.querySelector('.mm-timeout')?.textContent ?? '';
    const buttons = screen.getAllByRole('button').map((b) => b.textContent ?? '');
    const has = (re: RegExp) => buttons.some((t) => re.test(t));

    if (/\bfritz\b/i.test(copy)) expect(has(/fritz/i)).toBe(true);
    if (/search again|keep (waiting|searching)|try again/i.test(copy)) expect(has(/search again|keep searching|try again/i)).toBe(true);
    // never promise a ranked bot match: a Fritz game is practice, it does not move rating
    expect(copy).not.toMatch(/ranked match against Fritz/i);
  });

  it('"Play Fritz" opens the existing Fritz setup and does not re-enter the queue', () => {
    const { emit, onNavigate } = setup();
    enterTimeout();
    emit.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /fritz/i }));
    expect(onNavigate).toHaveBeenCalledTimes(1);
    expect(onNavigate).toHaveBeenCalledWith('botSetup');
    expect(queueJoinCalls(emit)).toHaveLength(0);
  });

  it('"Search again" leaves the timeout state and rejoins the queue exactly once', () => {
    const { emit, onNavigate } = setup();
    enterTimeout();
    emit.mockClear();
    fireEvent.click(screen.getByRole('button', { name: /Search again/i }));
    const joins = queueJoinCalls(emit);
    expect(joins).toHaveLength(1);
    expect(joins[0][1]).toMatchObject({ userId: 'u1', username: 'me', searchId: expect.any(String) });
    expect(screen.queryByRole('heading', { name: /No opponent found/i })).toBeNull();
    expect(screen.getByRole('button', { name: /Cancel Search/i })).toBeInTheDocument();
    expect(onNavigate).not.toHaveBeenCalled();
  });

  it('the Fritz action carries the timeout-secondary style hook (token styling lives in CSS, not asserted in jsdom)', () => {
    setup();
    enterTimeout();
    const fritz = screen.getByRole('button', { name: /fritz/i });
    expect(fritz).toHaveClass('mm-timeout-fritz');
    expect(fritz).toHaveAttribute('type', 'button');
  });
});
