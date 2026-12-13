import { describe, expect, it, vi } from 'vitest';
import { opponentDisconnectCopy } from './opponentDisconnectCopy';
import { handleOpponentReconnected, handleOpponentReconnectTimeout } from './opponentDisconnectEvents';

function makeUi() {
  const state = { disconnected: false, message: '' };
  const toasts: string[] = [];
  return {
    state,
    toasts,
    ui: {
      setOpponentDisconnected: vi.fn((v: boolean) => { state.disconnected = v; }),
      setOpponentDisconnectMessage: vi.fn((v: string) => { state.message = v; }),
      showToast: vi.fn((m: string) => { toasts.push(m); }),
    },
  };
}
// Mirrors the inline player:disconnected handler (flag + copy) for idempotency checks.
const disconnect = (h: ReturnType<typeof makeUi>) => {
  h.ui.setOpponentDisconnected(true);
  h.ui.setOpponentDisconnectMessage(opponentDisconnectCopy({ graceMs: 30_000 }));
};
const bannerVisible = (s: { disconnected: boolean; message: string }) => s.disconnected && !!s.message;

describe('opponent disconnect event handlers', () => {
  it('duplicate disconnected is idempotent', () => {
    const h = makeUi();
    disconnect(h);
    const first = { ...h.state };
    disconnect(h);
    expect(h.state).toEqual(first);
  });
  it('reconnected clears flag and message', () => {
    const h = makeUi();
    disconnect(h);
    handleOpponentReconnected({ playerId: 'opp' }, 'me', h.ui);
    expect(h.state).toEqual({ disconnected: false, message: '' });
    expect(h.toasts).toEqual(['Opponent reconnected.']);
  });
  it('timeout sets truthful copy, never forfeit', () => {
    const h = makeUi();
    disconnect(h);
    handleOpponentReconnectTimeout({ playerId: 'opp' }, 'me', h.ui);
    expect(h.state.message).toBe("Opponent didn't return in time. Their turn was played for them.");
    expect(h.toasts).toEqual(["Opponent didn't return. Their turn was played."]);
    expect(h.state.message + h.toasts.join()).not.toMatch(/forfeit/i);
    expect(h.state.disconnected).toBe(true);
  });
  it('events about my own seat are ignored', () => {
    const h = makeUi();
    disconnect(h);
    const before = { ...h.state };
    handleOpponentReconnected({ playerId: 'me' }, 'me', h.ui);
    handleOpponentReconnectTimeout({ playerId: 'me' }, 'me', h.ui);
    expect(h.state).toEqual(before);
    expect(h.toasts).toEqual([]);
  });
  it('events without a playerId are still handled', () => {
    const h = makeUi();
    disconnect(h);
    handleOpponentReconnectTimeout(undefined, 'me', h.ui);
    expect(h.toasts).toHaveLength(1);
    handleOpponentReconnected({}, 'me', h.ui);
    expect(h.state.disconnected).toBe(false);
  });
  it('reconnected before disconnected leaves clean state', () => {
    const h = makeUi();
    handleOpponentReconnected({ playerId: 'opp' }, 'me', h.ui);
    expect(h.state).toEqual({ disconnected: false, message: '' });
    expect(bannerVisible(h.state)).toBe(false);
  });
  it('stale timeout after reconnected shows no banner (banner is gated on the flag)', () => {
    const h = makeUi();
    disconnect(h);
    handleOpponentReconnected({ playerId: 'opp' }, 'me', h.ui);
    handleOpponentReconnectTimeout({ playerId: 'opp' }, 'me', h.ui);
    expect(h.state.disconnected).toBe(false);
    expect(bannerVisible(h.state)).toBe(false);
  });
});
