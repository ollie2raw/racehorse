// @vitest-environment jsdom
/** A sleeping server leaves the socket "connecting" for tens of seconds: the screen must say so after 5 s, not after ~40 s. */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';

vi.mock('../components', () => ({ GlobalNav: () => <nav data-testid="nav" /> }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen, SLOW_CONNECT_MS } = await import('./MatchmakingScreen');

function el(isConnected: boolean, isConnecting: boolean, onRetryConnect = vi.fn()) {
  return (
    <MatchmakingScreen
      socket={{ connected: isConnected, emit: vi.fn(), on: vi.fn(), off: vi.fn() } as unknown as Socket}
      identity={{ userId: 'u1', username: 'me' }}
      isConnected={isConnected}
      isConnecting={isConnecting}
      onBackHome={vi.fn()}
      onOpenPrivateMatch={vi.fn()}
      onRetryConnect={onRetryConnect}
      onAutoJoinRoom={vi.fn()}
    />
  );
}

describe('Quick Match on a server that is not answering', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('says "Connecting…" at first, then that the server may be waking up after 5 s, with Retry, while still connecting', () => {
    const onRetry = vi.fn();
    render(el(false, true, onRetry));
    expect(screen.getByText('Connecting…')).toBeTruthy();
    expect(screen.queryByText(/Waking up game server/)).toBeNull();

    act(() => { vi.advanceTimersByTime(SLOW_CONNECT_MS - 100); });
    expect(screen.queryByText(/Waking up game server/)).toBeNull();

    act(() => { vi.advanceTimersByTime(200); });
    expect(screen.getByText(/Waking up game server/)).toBeTruthy();
    expect(screen.getByText(/up to 60 seconds/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Retry now/ }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('never shows the waking message once connected, and starts over after a later disconnect', () => {
    const { rerender } = render(el(false, true));
    act(() => { vi.advanceTimersByTime(SLOW_CONNECT_MS + 100); });
    expect(screen.getByText(/Waking up game server/)).toBeTruthy();

    rerender(el(true, false));
    expect(screen.queryByText(/Waking up game server/)).toBeNull();

    rerender(el(false, true));
    expect(screen.queryByText(/Waking up game server/)).toBeNull();
    expect(screen.getByText('Connecting…')).toBeTruthy();
  });
});
