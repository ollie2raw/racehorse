// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useBotMatchRefs } from './useBotMatchRefs.ts';

describe('useBotMatchRefs flying tiles', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('clears a flying tile whose own removal timer never ran, so a face-down tile cannot stay over the hand', () => {
    const { result } = renderHook(() => useBotMatchRefs());
    act(() => {
      result.current.setFlyingTiles([{ x: 0, y: 0, toX: 10, toY: 10, id: 1 }]);
    });
    expect(result.current.flyingTiles).toHaveLength(1);
    act(() => { vi.advanceTimersByTime(4000); });
    expect(result.current.flyingTiles).toHaveLength(0);
  });

  it('leaves a tile alone while its animation is still plausibly running', () => {
    const { result } = renderHook(() => useBotMatchRefs());
    act(() => {
      result.current.setFlyingTiles([{ x: 0, y: 0, toX: 10, toY: 10, id: 1 }]);
    });
    act(() => { vi.advanceTimersByTime(900); });
    expect(result.current.flyingTiles).toHaveLength(1);
  });
});
