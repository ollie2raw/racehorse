// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { REMATCH_NO_RESPONSE_MESSAGE, useStartGameAndRematch } from './useStartGameAndRematch';

const { emitGameRematch } = vi.hoisted(() => ({ emitGameRematch: vi.fn() }));
vi.mock('../../../multiplayer/roomTransport', () => ({ emitGameRematch, emitGameStart: vi.fn() }));

function setup(over: Record<string, unknown> = {}) {
  const setRematchRequested = vi.fn();
  const showToast = vi.fn();
  const params = {
    socket: {} as never,
    joinedRoom: 'ROOM1',
    state: { gameOver: true } as never,
    rematchRequested: false,
    dispatchSession: vi.fn(),
    schedulePlayerReadyRef: { current: vi.fn() },
    trySchedulePlayerReadyRef: { current: vi.fn() },
    setError: vi.fn(),
    setActionError: vi.fn(),
    setPendingUiAction: vi.fn(),
    setRematchRequested,
    showToast,
    onGameStart: vi.fn(),
    rematchWaitMs: 1000,
    ...over,
  };
  const hook = renderHook((p: typeof params) => useStartGameAndRematch(p as never), { initialProps: params });
  return { ...hook, setRematchRequested, showToast, params };
}

describe('requestRematch bounded wait', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    emitGameRematch.mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('releases the waiting state with plain copy when the opponent never answers', () => {
    const { result, setRematchRequested, showToast } = setup();
    act(() => result.current.requestRematch());
    expect(setRematchRequested).toHaveBeenLastCalledWith(true);
    act(() => { vi.advanceTimersByTime(1000); });
    expect(setRematchRequested).toHaveBeenLastCalledWith(false);
    expect(showToast).toHaveBeenCalledWith(REMATCH_NO_RESPONSE_MESSAGE, 6000);
    expect(REMATCH_NO_RESPONSE_MESSAGE).not.toMatch(/_|timed out/);
  });

  it('a started ack cancels the timer', () => {
    const { result, setRematchRequested, showToast } = setup();
    act(() => result.current.requestRematch());
    const ack = emitGameRematch.mock.calls[0][2];
    act(() => ack({ ok: true, started: true }));
    setRematchRequested.mockClear();
    act(() => { vi.advanceTimersByTime(5000); });
    expect(setRematchRequested).not.toHaveBeenCalled();
    expect(showToast).not.toHaveBeenCalled();
  });

  it('ignores a stale failed ack that arrives after the wait timed out', () => {
    const { result, showToast } = setup();
    act(() => result.current.requestRematch());
    const ack = emitGameRematch.mock.calls[0][2];
    act(() => { vi.advanceTimersByTime(1000); });
    showToast.mockClear();
    act(() => ack({ ok: false, error: 'late' }));
    expect(showToast).not.toHaveBeenCalled();
  });

  it('a request can be sent again after the wait times out', () => {
    const { result } = setup();
    act(() => result.current.requestRematch());
    act(() => { vi.advanceTimersByTime(1000); });
    act(() => result.current.requestRematch());
    expect(emitGameRematch).toHaveBeenCalledTimes(2);
  });

  it('clears the timer on unmount', () => {
    const { result, unmount, showToast } = setup();
    act(() => result.current.requestRematch());
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => { vi.advanceTimersByTime(5000); });
    expect(showToast).not.toHaveBeenCalled();
  });
});
