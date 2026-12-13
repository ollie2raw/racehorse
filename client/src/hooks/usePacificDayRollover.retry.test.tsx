// @vitest-environment jsdom
import { StrictMode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PACIFIC_ROLLOVER_MAX_RETRIES,
  PACIFIC_ROLLOVER_RETRY_DELAYS_MS,
  usePacificDayRollover,
} from './usePacificDayRollover';

const MIN = 60_000;
const pt = (iso: string, off: 7 | 8) => new Date(`${iso}-0${off}:00`);
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('usePacificDayRollover retry', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('retries a failed (false) refetch with backoff and stops once it succeeds', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn<(k: string) => Promise<boolean>>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValue(true);
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    expect(cb).toHaveBeenCalledTimes(1);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] - 2_000 + 2_500);
    expect(cb).toHaveBeenCalledTimes(2);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[1] + 1);
    expect(cb).toHaveBeenCalledTimes(3);
    await advance(60 * MIN);
    expect(cb).toHaveBeenCalledTimes(3);
    expect(cb).toHaveBeenLastCalledWith('2026-06-11');
  });

  it('treats a rejection and a throw as failure', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn<(k: string) => unknown>()
      .mockRejectedValueOnce(new Error('net'))
      .mockImplementationOnce(() => { throw new Error('sync'); })
      .mockResolvedValue(undefined);
    renderHook(() => usePacificDayRollover(cb as never));
    await advance(2_000);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] + 1);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[1] + 1);
    expect(cb).toHaveBeenCalledTimes(3);
    await advance(30 * MIN);
    expect(cb).toHaveBeenCalledTimes(3);
  });

  it('gives up backoff after the max attempts (no tight loop), then a wake event retries', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn(async () => false);
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    for (const d of PACIFIC_ROLLOVER_RETRY_DELAYS_MS) await advance(d + 1);
    expect(cb).toHaveBeenCalledTimes(1 + PACIFIC_ROLLOVER_MAX_RETRIES);
    // Backoff exhausted: only the (<=30 min) wake timer re-checks, so over 2h
    // that is a handful of calls, never a loop.
    const before = cb.mock.calls.length;
    await advance(2 * 60 * MIN);
    expect(cb.mock.calls.length - before).toBeLessThanOrEqual(5);
    // A focus event retries immediately (and a burst of focus events does not).
    const n = cb.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('pageshow'));
    });
    expect(cb.mock.calls.length - n).toBe(1);
  });

  it('a wake-event retry that succeeds ends the retrying', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn<(k: string) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    await act(async () => {
      vi.setSystemTime(Date.now() + 15_000);
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(cb).toHaveBeenCalledTimes(2);
    await advance(60 * MIN);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('does not start a second call while one is in flight', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    let release!: (v: boolean) => void;
    const cb = vi.fn(() => new Promise<boolean>((r) => { release = r; }));
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    await act(async () => {
      vi.setSystemTime(Date.now() + 20_000);
      window.dispatchEvent(new Event('focus'));
    });
    expect(cb).toHaveBeenCalledTimes(1);
    await act(async () => release(true));
    await advance(60 * MIN);
    expect(cb).toHaveBeenCalledTimes(1);
  });

  it('unmount cancels a pending retry and ignores a late failure', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn(async () => false);
    const { unmount } = renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    await advance(60 * MIN);
    expect(cb).toHaveBeenCalledTimes(1);

    let release!: (v: boolean) => void;
    const slow = vi.fn(() => new Promise<boolean>((r) => { release = r; }));
    vi.setSystemTime(pt('2026-06-11T23:59:59', 7));
    const h = renderHook(() => usePacificDayRollover(slow));
    await advance(2_000);
    h.unmount();
    await act(async () => release(false));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('StrictMode: one call, one retry chain', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn<(k: string) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
    const { unmount } = renderHook(() => usePacificDayRollover(cb), { wrapper: StrictMode });
    await advance(2_000);
    expect(cb).toHaveBeenCalledTimes(1);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] + 1);
    expect(cb).toHaveBeenCalledTimes(2);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ['spring forward', '2026-03-07T23:59:59', 8, '2026-03-08'],
    ['fall back', '2026-10-31T23:59:59', 7, '2026-11-01'],
  ] as const)('%s day: failure then success on the new day key', async (_n, start, off, key) => {
    vi.setSystemTime(pt(start, off));
    const cb = vi.fn<(k: string) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] + 1);
    expect(cb).toHaveBeenCalledTimes(2);
    expect(cb).toHaveBeenNthCalledWith(1, key);
    expect(cb).toHaveBeenNthCalledWith(2, key);
    await advance(60 * MIN);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('fires again for the next day after a retried success', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    const cb = vi.fn<(k: string) => Promise<boolean>>().mockResolvedValueOnce(false).mockResolvedValue(true);
    renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] + 1);
    await advance(24 * 60 * MIN);
    expect(cb).toHaveBeenLastCalledWith('2026-06-12');
  });
});
