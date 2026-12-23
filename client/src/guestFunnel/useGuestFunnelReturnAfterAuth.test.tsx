// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberReturnPath } from '../auth/returnPath';
import { hasGuestTrial, rememberFunnelReturn, rememberGuestTrial } from './guestFunnelStorage';
import { useGuestFunnelReturnAfterAuth } from './useGuestFunnelReturnAfterAuth';

type P = Parameters<typeof useGuestFunnelReturnAfterAuth>[0];
const base = { enabled: true, loading: false, appMode: 'botSetup', user: { id: 'u' } as { is_anonymous?: boolean } | null };

describe('useGuestFunnelReturnAfterAuth', () => {
  beforeEach(() => localStorage.clear());

  it('takes a signed-out visitor who just made an account back to Daily Fritz, once', () => {
    rememberFunnelReturn('dailyFritz');
    const onReturn = vi.fn();
    const { rerender } = renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, user: null, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    rerender({ ...base, onReturn });
    rerender({ ...base, onReturn });
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(onReturn).toHaveBeenCalledWith('dailyFritz');
  });

  it('is a complete no-op with the flag off: navigates nowhere and leaves storage alone', () => {
    rememberFunnelReturn('dailyFritz');
    rememberGuestTrial();
    const onReturn = vi.fn();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, enabled: false, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    expect(localStorage.getItem('rh.guestFunnel.return.v1')).not.toBeNull();
    expect(hasGuestTrial()).toBe(true);
  });

  it('waits for a permanent account: an anonymous session keeps the entry', () => {
    rememberFunnelReturn('dailyFritz');
    const onReturn = vi.fn();
    const { rerender } = renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, user: { is_anonymous: true }, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    rerender({ ...base, onReturn });
    expect(onReturn).toHaveBeenCalledWith('dailyFritz');
  });

  it('only moves a visitor who is on the landing or the setup screen, and discards the entry elsewhere', () => {
    rememberFunnelReturn('dailyFritz');
    const onReturn = vi.fn();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, appMode: 'stats', onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    expect(localStorage.getItem('rh.guestFunnel.return.v1')).toBeNull();
  });

  it('does not navigate to the screen the visitor is already on', () => {
    rememberFunnelReturn('puzzleRush');
    const onReturn = vi.fn();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, appMode: 'puzzleRush', onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('ends the practice invitation once an account exists', () => {
    rememberGuestTrial();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, onReturn: vi.fn() } as P });
    expect(hasGuestTrial()).toBe(false);
  });

  it('waits while auth is loading', () => {
    rememberFunnelReturn('dailyFritz');
    const onReturn = vi.fn();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, loading: true, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
  });
});

describe('precedence over the player-profile return path', () => {
  beforeEach(() => localStorage.clear());
  it('yields to a pending /players/ return path, and still consumes its own marker', () => {
    rememberReturnPath('/players/Maya');
    rememberFunnelReturn('dailyFritz');
    const onReturn = vi.fn();
    renderHook((p: P) => useGuestFunnelReturnAfterAuth(p), { initialProps: { ...base, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    expect(localStorage.getItem('rh.guestFunnel.return.v1')).toBeNull();
    expect(localStorage.getItem('rh.returnPath.v1')).not.toBeNull(); // left for useReturnPathAfterAuth
  });
});
