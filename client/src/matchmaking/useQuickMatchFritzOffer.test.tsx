// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useQuickMatchFritzOffer } from './useQuickMatchFritzOffer';

type Args = Parameters<typeof useQuickMatchFritzOffer>[0];
const base: Args = { enabled: true, searching: true, searchStartedAtMs: 0, counts: { countsKnown: true, queued: 1 } };

describe('useQuickMatchFritzOffer', () => {
  beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); });
  afterEach(() => vi.useRealTimers());

  const advance = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });

  it('alone in the queue: shows at 8 s, not before', () => {
    const { result } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: base });
    advance(7_900);
    expect(result.current).toBe(false);
    advance(200);
    expect(result.current).toBe(true);
  });

  it('with other searchers: waits for 20 s', () => {
    const { result } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: { ...base, counts: { countsKnown: true, queued: 3 } } });
    advance(8_100);
    expect(result.current).toBe(false);
    advance(11_800);
    expect(result.current).toBe(false);
    advance(200);
    expect(result.current).toBe(true);
  });

  it('counts not received yet at 8 s: waits for 20 s (never shows on a guess)', () => {
    const { result } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: { ...base, counts: { countsKnown: false, queued: 0 } } });
    advance(8_500);
    expect(result.current).toBe(false);
    advance(11_600);
    expect(result.current).toBe(true);
  });

  it('decides from the counts at the moment, and keeps showing once shown (no flicker when someone joins)', () => {
    const { result, rerender } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: { ...base, counts: { countsKnown: true, queued: 4 } } });
    advance(5_000);
    rerender({ ...base, counts: { countsKnown: true, queued: 1 } }); // everyone else left before 8 s
    advance(3_100);
    expect(result.current).toBe(true);
    rerender({ ...base, counts: { countsKnown: true, queued: 6 } }); // someone joins afterwards
    advance(1_000);
    expect(result.current).toBe(true);
  });

  it('the clock is the search start, not the render: a search that began 6 s ago shows after 2 more seconds', () => {
    vi.setSystemTime(10_000);
    const { result } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: { ...base, searchStartedAtMs: 4_000 } });
    advance(1_900);
    expect(result.current).toBe(false);
    advance(200);
    expect(result.current).toBe(true);
  });

  it('never when disabled, not searching, or the search ended; and it resets for the next search', () => {
    const off = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: { ...base, enabled: false } });
    advance(25_000);
    expect(off.result.current).toBe(false);

    const { result, rerender } = renderHook((a: Args) => useQuickMatchFritzOffer(a), { initialProps: base });
    advance(9_000);
    expect(result.current).toBe(true);
    rerender({ ...base, searching: false, searchStartedAtMs: null });
    expect(result.current).toBe(false);
    rerender({ ...base, searchStartedAtMs: Date.now() });
    expect(result.current).toBe(false);
  });
});
