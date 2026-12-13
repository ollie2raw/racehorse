// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  msUntilNextPacificMidnightWake,
  PACIFIC_ROLLOVER_MAX_WAIT_MS,
  usePacificDayRollover,
} from './usePacificDayRollover';

const MIN = 60_000;
const HOUR = 60 * MIN;

/** Pacific wall time -> instant, for a fixed offset (PST = 8, PDT = 7). */
const pt = (iso: string, offsetHours: number) => new Date(`${iso}${offsetHours === 8 ? '-08:00' : '-07:00'}`);

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => state });
}

describe('usePacificDayRollover', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    setVisibility('visible');
  });
  afterEach(() => {
    vi.useRealTimers();
    setVisibility('visible');
  });

  it('fires once at Pacific midnight and reports the new day key', () => {
    vi.setSystemTime(pt('2026-06-10T23:50:00', 7));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    act(() => vi.advanceTimersByTime(9 * MIN));
    expect(onRollover).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(2 * MIN));
    expect(onRollover).toHaveBeenCalledTimes(1);
    expect(onRollover).toHaveBeenCalledWith('2026-06-11');
    act(() => vi.advanceTimersByTime(2 * HOUR));
    expect(onRollover).toHaveBeenCalledTimes(1);
  });

  it('does nothing while the day has not changed (timer, focus, visibility)', () => {
    vi.setSystemTime(pt('2026-06-10T10:00:00', 7));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    act(() => {
      vi.advanceTimersByTime(5 * HOUR);
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(onRollover).not.toHaveBeenCalled();
  });

  it('refreshes on visibilitychange when a suspended tab wakes after midnight', () => {
    vi.setSystemTime(pt('2026-06-10T22:00:00', 7));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    setVisibility('hidden');
    // Timers are frozen; the clock jumps past midnight without them running.
    vi.setSystemTime(pt('2026-06-11T07:00:00', 7));
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(onRollover).not.toHaveBeenCalled(); // still hidden
    setVisibility('visible');
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(onRollover).toHaveBeenCalledTimes(1);
    expect(onRollover).toHaveBeenCalledWith('2026-06-11');
  });

  it.each(['focus', 'pageshow'])('refreshes on %s after midnight', (evt) => {
    vi.setSystemTime(pt('2026-06-10T22:00:00', 7));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    vi.setSystemTime(pt('2026-06-11T01:00:00', 7));
    act(() => window.dispatchEvent(new Event(evt)));
    expect(onRollover).toHaveBeenCalledTimes(1);
  });

  it('spring-forward day (23h): still rolls over exactly once at midnight', () => {
    // 2026-03-07 23:30 PST -> midnight is 30 min away (clock jumps on the 8th at 02:00).
    vi.setSystemTime(pt('2026-03-07T23:30:00', 8));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    act(() => vi.advanceTimersByTime(31 * MIN));
    expect(onRollover).toHaveBeenCalledWith('2026-03-08');
    // Next midnight: 2026-03-08 is only 23h long. From 00:05 PST the naive
    // estimate overshoots by an hour; the capped re-check must still catch it.
    act(() => vi.advanceTimersByTime(23 * HOUR));
    expect(onRollover).toHaveBeenCalledTimes(2);
    expect(onRollover).toHaveBeenLastCalledWith('2026-03-09');
  });

  it('fall-back day (25h): does not fire early at the repeated hour, fires at midnight', () => {
    vi.setSystemTime(pt('2026-10-31T23:59:00', 7));
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover));
    act(() => vi.advanceTimersByTime(2 * MIN));
    expect(onRollover).toHaveBeenCalledWith('2026-11-01');
    // 2026-11-01 lasts 25 hours; the next midnight is 25h after the previous one.
    act(() => vi.advanceTimersByTime(24 * HOUR));
    expect(onRollover).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(1 * HOUR + 2 * MIN));
    expect(onRollover).toHaveBeenCalledTimes(2);
    expect(onRollover).toHaveBeenLastCalledWith('2026-11-02');
  });

  it('caps each wait so a DST-skewed estimate is re-evaluated', () => {
    expect(msUntilNextPacificMidnightWake(pt('2026-06-10T10:00:00', 7))).toBe(PACIFIC_ROLLOVER_MAX_WAIT_MS);
    const near = msUntilNextPacificMidnightWake(pt('2026-06-10T23:59:30', 7));
    expect(near).toBeGreaterThan(30_000);
    expect(near).toBeLessThan(31_000);
  });

  it('is paused while disabled and reports a missed rollover when re-enabled', () => {
    vi.setSystemTime(pt('2026-06-10T23:50:00', 7));
    const onRollover = vi.fn();
    const { rerender } = renderHook(({ enabled }) => usePacificDayRollover(onRollover, { enabled }), {
      initialProps: { enabled: false },
    });
    act(() => vi.advanceTimersByTime(30 * MIN));
    expect(onRollover).not.toHaveBeenCalled();
    rerender({ enabled: true });
    expect(onRollover).toHaveBeenCalledTimes(1);
    expect(onRollover).toHaveBeenCalledWith('2026-06-11');
  });

  it('uses an injected clock', () => {
    let current = pt('2026-06-10T12:00:00', 7);
    const onRollover = vi.fn();
    renderHook(() => usePacificDayRollover(onRollover, { now: () => current }));
    current = pt('2026-06-11T12:00:00', 7);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(onRollover).toHaveBeenCalledWith('2026-06-11');
  });

  it('clears the timer and listeners on unmount', () => {
    vi.setSystemTime(pt('2026-06-10T23:59:00', 7));
    const onRollover = vi.fn();
    const { unmount } = renderHook(() => usePacificDayRollover(onRollover));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.setSystemTime(pt('2026-06-11T01:00:00', 7));
    act(() => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(onRollover).not.toHaveBeenCalled();
  });
});
