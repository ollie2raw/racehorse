// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useKeyboardViewport } from './useKeyboardViewport';

function fakeViewport(height: number, scale = 1) {
  return Object.assign(new EventTarget(), { height, offsetTop: 0, scale });
}

describe('useKeyboardViewport', () => {
  beforeEach(() => {
    vi.spyOn(document.documentElement, 'clientHeight', 'get').mockReturnValue(430);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('reports the visible rectangle while a keyboard covers part of the screen, and nothing otherwise', () => {
    const viewport = fakeViewport(430);
    vi.stubGlobal('visualViewport', viewport);
    const { result } = renderHook(() => useKeyboardViewport(true));
    expect(result.current).toBeUndefined();
    act(() => {
      viewport.height = 180;
      viewport.offsetTop = 12;
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toEqual({ top: 12, height: 180 });
    act(() => {
      viewport.height = 390; // browser chrome, not a keyboard
      viewport.dispatchEvent(new Event('resize'));
    });
    expect(result.current).toBeUndefined();
  });

  it('ignores pinch zoom and does nothing while inactive', () => {
    vi.stubGlobal('visualViewport', fakeViewport(200, 2));
    expect(renderHook(() => useKeyboardViewport(true)).result.current).toBeUndefined();
    vi.stubGlobal('visualViewport', fakeViewport(200));
    expect(renderHook(() => useKeyboardViewport(false)).result.current).toBeUndefined();
  });
});
