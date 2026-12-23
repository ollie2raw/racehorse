// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { rememberReturnPath } from './returnPath';
import { useReturnPathAfterAuth } from './useReturnPathAfterAuth';

type P = Parameters<typeof useReturnPathAfterAuth>[0];
const base = { loading: false, appMode: 'home', user: { id: 'u' } as { is_anonymous?: boolean } | null };

describe('useReturnPathAfterAuth', () => {
  beforeEach(() => { localStorage.clear(); window.history.replaceState({}, '', '/'); });

  it('applies the stored profile once after sign-in', () => {
    rememberReturnPath('/players/Maya');
    const onReturn = vi.fn();
    const { rerender } = renderHook((p: P) => useReturnPathAfterAuth(p), { initialProps: { ...base, user: null, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    rerender({ ...base, onReturn });
    rerender({ ...base, onReturn });
    expect(onReturn).toHaveBeenCalledTimes(1);
    expect(onReturn).toHaveBeenCalledWith('Maya');
  });
  it('does nothing for a guest, and keeps the entry for the real sign-in', () => {
    rememberReturnPath('/players/Maya');
    const onReturn = vi.fn();
    const { rerender } = renderHook((p: P) => useReturnPathAfterAuth(p), { initialProps: { ...base, user: { is_anonymous: true }, onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    rerender({ ...base, onReturn });
    expect(onReturn).toHaveBeenCalledWith('Maya');
  });
  it('discards the entry without navigating when the visitor is on another route', () => {
    rememberReturnPath('/players/Maya');
    const onReturn = vi.fn();
    const { rerender } = renderHook((p: P) => useReturnPathAfterAuth(p), { initialProps: { ...base, appMode: 'stats', onReturn } as P });
    expect(onReturn).not.toHaveBeenCalled();
    rerender({ ...base, appMode: 'home', loading: true, onReturn });
    rerender({ ...base, appMode: 'home', onReturn });
    expect(onReturn).not.toHaveBeenCalled();
  });
  it('does not navigate when the URL is not the landing path', () => {
    window.history.replaceState({}, '', '/stats');
    rememberReturnPath('/players/Maya');
    const onReturn = vi.fn();
    renderHook(() => useReturnPathAfterAuth({ ...base, onReturn }));
    expect(onReturn).not.toHaveBeenCalled();
  });
  it('ignores an expired entry', () => {
    rememberReturnPath('/players/Maya', Date.now() - 31 * 60 * 1000);
    const onReturn = vi.fn();
    renderHook(() => useReturnPathAfterAuth({ ...base, onReturn }));
    expect(onReturn).not.toHaveBeenCalled();
  });
});
