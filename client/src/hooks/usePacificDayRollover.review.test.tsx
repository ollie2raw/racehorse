// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PACIFIC_ROLLOVER_RETRY_DELAYS_MS, usePacificDayRollover } from './usePacificDayRollover';

const pt = (iso: string, off: 7 | 8) => new Date(`${iso}-0${off}:00`);
const advance = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

describe('usePacificDayRollover (review: in-flight failure across disable/enable)', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a failure that settles after disable->enable still schedules the backoff retry', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    let rejectFirst: (v: boolean) => void = () => {};
    const cb = vi.fn<(k: string) => Promise<boolean>>()
      .mockImplementationOnce(() => new Promise<boolean>((r) => { rejectFirst = r; }))
      .mockResolvedValue(true);
    const { rerender } = renderHook(({ e }) => usePacificDayRollover(cb, { enabled: e }), { initialProps: { e: true } });
    await advance(2_000);
    expect(cb).toHaveBeenCalledTimes(1);
    rerender({ e: false });
    rerender({ e: true });
    await act(async () => { rejectFirst(false); });
    await advance(PACIFIC_ROLLOVER_RETRY_DELAYS_MS[0] + 1_000);
    expect(cb).toHaveBeenCalledTimes(2);
  });

  it('unmount while a failed attempt is in flight leaves no timers', async () => {
    vi.setSystemTime(pt('2026-06-10T23:59:59', 7));
    let settle: (v: boolean) => void = () => {};
    const cb = vi.fn(() => new Promise<boolean>((r) => { settle = r; }));
    const { unmount } = renderHook(() => usePacificDayRollover(cb));
    await advance(2_000);
    unmount();
    await act(async () => { settle(false); });
    expect(vi.getTimerCount()).toBe(0);
  });
});
