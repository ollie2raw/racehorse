// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLocalDateKey } from '../dailyPuzzle/date';
import { usePacificDayRollover } from './usePacificDayRollover';

const MIN = 60_000;
const pt = (iso: string, off: 7 | 8) => new Date(`${iso}-0${off}:00`);

describe('usePacificDayRollover (adversarial)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('timer and visibilitychange for one rollover fire the callback once', () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn();
    renderHook(() => usePacificDayRollover(cb));
    vi.setSystemTime(pt('2026-06-11T00:00:00.4', 7));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    act(() => vi.advanceTimersByTime(2000));
    act(() => window.dispatchEvent(new Event('focus')));
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('StrictMode double effects do not double-fire or leak timers', () => {
    vi.setSystemTime(pt('2026-06-10T23:59:00', 7));
    const cb = vi.fn();
    const { unmount } = renderHook(() => usePacificDayRollover(cb), { wrapper: StrictMode });
    expect(vi.getTimerCount()).toBe(1);
    act(() => vi.advanceTimersByTime(90_000));
    expect(cb).toHaveBeenCalledTimes(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('calls the LATEST callback, not the one captured at mount', () => {
    vi.setSystemTime(pt('2026-06-10T23:59:00', 7));
    const first = vi.fn();
    const second = vi.fn();
    const { rerender } = renderHook(({ cb }) => usePacificDayRollover(cb), { initialProps: { cb: first } });
    rerender({ cb: second });
    act(() => vi.advanceTimersByTime(90_000));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('mid-run: disabled across midnight, no fire during, exactly one on resume, none after', () => {
    vi.setSystemTime(pt('2026-06-10T23:55:00', 7));
    const cb = vi.fn();
    const { rerender } = renderHook(({ e }) => usePacificDayRollover(cb, { enabled: e }), {
      initialProps: { e: true },
    });
    rerender({ e: false });
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(20 * MIN));
    expect(cb).not.toHaveBeenCalled();
    rerender({ e: true });
    expect(cb).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(24 * 60 * MIN));
    expect(cb).toHaveBeenCalledTimes(2); // next day's midnight only
  });

  it('timer firing while the tab is hidden still reports (data fresh on return)', () => {
    vi.setSystemTime(pt('2026-06-10T23:59:50', 7));
    const cb = vi.fn();
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    renderHook(() => usePacificDayRollover(cb));
    act(() => vi.advanceTimersByTime(20_000));
    expect(cb).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  });

  it.each([
    ['spring forward', '2026-03-07T12:00:00', 8],
    ['fall back', '2026-10-31T12:00:00', 7],
  ] as const)('%s: over 3 days every rollover fires within 31 min after, never before, true midnight', (_n, start, off) => {
    vi.setSystemTime(pt(start, off));
    const fires: { at: number; key: string }[] = [];
    renderHook(() =>
      usePacificDayRollover((key) => {
        fires.push({ at: Date.now(), key });
      }),
    );
    act(() => vi.advanceTimersByTime(3 * 24 * 60 * MIN));
    expect(fires).toHaveLength(3);
    for (const f of fires) {
      // key at the fire instant is the new day, and one minute earlier... was the old day boundary within 31 min
      expect(getLocalDateKey(new Date(f.at))).toBe(f.key);
      let back = f.at;
      while (getLocalDateKey(new Date(back - MIN)) === f.key) back -= MIN;
      expect(f.at - back).toBeLessThanOrEqual(2 * MIN);
    }
  });
});
