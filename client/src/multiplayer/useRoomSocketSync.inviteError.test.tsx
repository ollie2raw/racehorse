// @vitest-environment jsdom
/**
 * Track C: the server's friend:invite:error (our own invite could not be delivered)
 * reaches the player as an explained toast, not "Invite failed: room not found".
 */
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

const handlers = vi.hoisted(() => new Map<string, (payload: unknown) => void>());

vi.mock('./socketEventBus', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./socketEventBus')>();
  return {
    ...actual,
    registerRawSocketEventHandler: vi.fn((name: string, fn: (payload: unknown) => void) => {
      handlers.set(name, fn);
      return () => handlers.delete(name);
    }),
  };
});

const { useRoomSocketSync } = await import('./useRoomSocketSync');

function deepStub(): unknown {
  const fn = () => undefined;
  return new Proxy(fn, {
    get: (_t, prop) => (prop === 'current' ? undefined : deepStub()),
    apply: () => undefined,
  });
}

describe('useRoomSocketSync: friend:invite:error', () => {
  it('toasts an explained, player-safe message with a next action', () => {
    const showToast = vi.fn();
    const stub = deepStub() as never;
    const source = {
      socket: null,
      syncRuntime: stub,
      syncUi: { showToast },
      syncDom: stub,
      setState: vi.fn(),
      setPlayers: vi.fn(),
      roomPlayersRef: { current: [] },
    };
    try {
      renderHook(() => useRoomSocketSync(source as never));
    } catch {
      // Registration order: the handler under test is registered before anything that could throw on stubs.
    }
    const handler = handlers.get('friend:invite:error');
    expect(handler, 'friend:invite:error handler registered').toBeTypeOf('function');
    handler!({ ok: false, error: 'room_not_found' });

    expect(showToast).toHaveBeenCalledTimes(1);
    const msg = String(showToast.mock.calls[0][0]);
    expect(msg).not.toMatch(/room not found|room_not_found|Invite failed:/i);
    expect(msg.split(/\s+/).length).toBeGreaterThanOrEqual(5);
    expect(msg).toMatch(/\b(create|try|send|invite|again)\b/i);
  });
});
