// @vitest-environment jsdom
/** The phone screen has no navigation bar, so the message that asks a signed-out player to sign in must come with a way to do it. */
import { fireEvent, render, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import type { Socket } from 'socket.io-client';

vi.mock('../components', () => ({ GlobalNav: () => null }));
vi.mock('../ui/useSyncNow', () => ({ useSyncNow: () => Date.now() }));
vi.mock('../utils/sound', () => ({ playMatchFoundSound: vi.fn() }));

const { default: MatchmakingScreen } = await import('./MatchmakingScreen');

it.each([true, false])('signed out, connected %s: the main button opens sign-in', (isConnected) => {
  const onOpenAuth = vi.fn();
  const emit = vi.fn();
  render(
    <MatchmakingScreen
      socket={{ connected: isConnected, emit, on: vi.fn(), off: vi.fn() } as unknown as Socket}
      identity={null}
      isConnected={isConnected}
      isConnecting={false}
      onBackHome={vi.fn()}
      onOpenPrivateMatch={vi.fn()}
      onOpenAuth={onOpenAuth}
      onAutoJoinRoom={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: /Find Match/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: /Sign in to play/ }));
  expect(onOpenAuth).toHaveBeenCalledTimes(1);
  expect(emit).not.toHaveBeenCalledWith('queue:join', expect.anything());
});

it('while the saved session is still loading, nobody is asked to sign in', () => {
  render(
    <MatchmakingScreen
      socket={null}
      identity={null}
      authLoading
      isConnected
      isConnecting={false}
      onBackHome={vi.fn()}
      onOpenPrivateMatch={vi.fn()}
      onOpenAuth={vi.fn()}
      onAutoJoinRoom={vi.fn()}
    />,
  );
  expect(screen.queryByRole('button', { name: /Sign in to play/ })).toBeNull();
  expect((screen.getByRole('button', { name: /Find Match/ }) as HTMLButtonElement).disabled).toBe(true);
});
