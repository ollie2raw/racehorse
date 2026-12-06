// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LOST_GESTURE_MS, PEEK_KEEPALIVE_MS, PEEK_RETURN_MS, PINCH_THRESHOLD_PX, useBoardTouchGestures } from './useBoardTouchGestures';
import type { BoardCameraState } from './useBoardCamera';

const RECT = { left: 100, top: 50, width: 400, height: 200 }; // centre (300, 150)

function setup(opts: { enabled?: boolean; camera?: BoardCameraState; minCameraScale?: number } = {}) {
  const container = document.createElement('div');
  container.getBoundingClientRect = () => ({ ...RECT, right: RECT.left + RECT.width, bottom: RECT.top + RECT.height, x: RECT.left, y: RECT.top, toJSON: () => ({}) }) as DOMRect;
  document.body.appendChild(container);
  const containerRef = { current: container };
  const setCamera = vi.fn();
  const markManualCamera = vi.fn();
  const manualCameraRef = { current: false };
  const fit = vi.fn();
  const fitCameraToContainerRef = { current: fit };
  const hook = renderHook((props: { camera: BoardCameraState; enabled: boolean }) =>
    useBoardTouchGestures({
      enabled: props.enabled, containerRef, camera: props.camera, setCamera,
      minCameraScale: opts.minCameraScale ?? 0.3, manualCameraRef, markManualCamera, fitCameraToContainerRef,
    }), { initialProps: { camera: opts.camera ?? { x: 0, y: 0, scale: 1 }, enabled: opts.enabled ?? true } });
  return { container, setCamera, markManualCamera, manualCameraRef, fit, ...hook };
}

type Pt = [number, number] | [number, number, 'outside'];
function touch(container: HTMLElement, type: string, points: Pt[]): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'touches', {
    value: points.map(([clientX, clientY, where]) => ({ clientX, clientY, target: where === 'outside' ? document.body : container })),
  });
  container.dispatchEvent(event);
  return event;
}

// Fingers 100 px apart, horizontally centred on the container centre (300, 150).
const FINGERS: Pt[] = [[250, 150], [350, 150]];
const SPREAD: Pt[] = [[200, 150], [400, 150]];

describe('useBoardTouchGestures', () => {
  beforeEach(() => { vi.useFakeTimers(); document.body.innerHTML = ''; });
  afterEach(() => vi.useRealTimers());

  it('leaves one-finger touches completely alone (taps, drop zones, drags)', () => {
    const t = setup();
    touch(t.container, 'touchstart', [[300, 150]]);
    const move = touch(t.container, 'touchmove', [[320, 170]]);
    touch(t.container, 'touchend', []);
    expect(move.defaultPrevented).toBe(false);
    expect(t.setCamera).not.toHaveBeenCalled();
    expect(t.markManualCamera).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    expect(t.fit).not.toHaveBeenCalled();
  });

  it('zooms with a pinch: marks the camera manual, claims the gesture from the page, and sets a bigger scale', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    const move = touch(t.container, 'touchmove', SPREAD);
    expect(move.defaultPrevented).toBe(true);
    expect(t.markManualCamera).toHaveBeenCalled();
    const next = t.setCamera.mock.calls.at(-1)?.[0] as BoardCameraState;
    expect(next.scale).toBeCloseTo(2, 6);
    // Zoomed about the fingers' midpoint, which is the container centre here: no drift.
    expect(next.x).toBeCloseTo(0, 6);
    expect(next.y).toBeCloseTo(0, 6);
  });

  it('pans with two fingers moving together', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', [[270, 180], [370, 180]]); // +20, +30, same spread
    const next = t.setCamera.mock.calls.at(-1)?.[0] as BoardCameraState;
    expect(next.scale).toBeCloseTo(1, 6);
    expect(next.x).toBeCloseTo(20, 6);
    expect(next.y).toBeCloseTo(30, 6);
  });

  it('does not treat a resting two-finger touch as a gesture (no manual hold, no page lock)', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    const jitter = PINCH_THRESHOLD_PX - 1;
    const move = touch(t.container, 'touchmove', [[250 + jitter, 150], [350, 150]]);
    touch(t.container, 'touchend', []);
    expect(move.defaultPrevented).toBe(false);
    expect(t.markManualCamera).not.toHaveBeenCalled();
    expect(t.setCamera).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    expect(t.fit).not.toHaveBeenCalled();
  });

  it('never zooms out past the fitted scale, even when the camera is mid-gesture', () => {
    const t = setup({ camera: { x: 0, y: 0, scale: 0.8 }, minCameraScale: 0.2 });
    touch(t.container, 'touchstart', SPREAD);
    touch(t.container, 'touchmove', FINGERS); // pinch in to half
    const next = t.setCamera.mock.calls.at(-1)?.[0] as BoardCameraState;
    expect(next.scale).toBeCloseTo(0.8, 6);
  });

  it('eases back to the full-board fit PEEK_RETURN_MS after the fingers lift, and a new gesture cancels the return', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', SPREAD);
    touch(t.container, 'touchend', []);
    vi.advanceTimersByTime(PEEK_RETURN_MS - 1);
    expect(t.fit).not.toHaveBeenCalled();
    // Fingers come back before the timer: the return is cancelled and restarts only after the next lift.
    touch(t.container, 'touchstart', FINGERS);
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    expect(t.fit).not.toHaveBeenCalled();
    touch(t.container, 'touchmove', SPREAD);
    touch(t.container, 'touchend', []);
    vi.advanceTimersByTime(PEEK_RETURN_MS);
    expect(t.fit).toHaveBeenCalledTimes(1);
    expect(t.fit).toHaveBeenCalledWith('touch-peek-return', undefined, undefined, true);
    expect(t.manualCameraRef.current).toBe(false);
  });

  it('keeps the camera held for the whole peek (fingers resting, then the return delay), and stops renewing the hold once it has returned', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', SPREAD);
    t.markManualCamera.mockClear();
    vi.advanceTimersByTime(3000); // fingers resting well past the camera's own 1.5 s hold window
    expect(t.markManualCamera.mock.calls.length).toBeGreaterThanOrEqual(Math.floor(3000 / PEEK_KEEPALIVE_MS) - 1);
    touch(t.container, 'touchend', []);
    vi.advanceTimersByTime(PEEK_RETURN_MS - 1);
    expect(t.fit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(t.fit).toHaveBeenCalledTimes(1);
    t.markManualCamera.mockClear();
    vi.advanceTimersByTime(5000);
    expect(t.markManualCamera).not.toHaveBeenCalled();
  });

  it('does not count a finger that is not on the board: a tile being dragged from the hand plus one finger on the board is no pinch', () => {
    const t = setup();
    const outside: Pt = [50, 300, 'outside'];
    touch(t.container, 'touchstart', [outside, [300, 150]]);
    const move = touch(t.container, 'touchmove', [[60, 310, 'outside'], [330, 190]]);
    touch(t.container, 'touchend', [outside]);
    expect(move.defaultPrevented).toBe(false);
    expect(t.setCamera).not.toHaveBeenCalled();
    expect(t.markManualCamera).not.toHaveBeenCalled();
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    expect(t.fit).not.toHaveBeenCalled();
  });

  it('closes a gesture whose end never arrives (touchcancel is the normal path; this is the net under it) and the board returns', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', SPREAD);
    vi.advanceTimersByTime(LOST_GESTURE_MS + PEEK_KEEPALIVE_MS * 2); // no touchend, no touchcancel
    vi.advanceTimersByTime(PEEK_RETURN_MS);
    expect(t.fit).toHaveBeenCalledTimes(1);
    t.markManualCamera.mockClear();
    vi.advanceTimersByTime(10_000);
    expect(t.markManualCamera).not.toHaveBeenCalled();
  });

  it('touchcancel ends a gesture exactly as touchend does', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', SPREAD);
    touch(t.container, 'touchcancel', []);
    vi.advanceTimersByTime(PEEK_RETURN_MS);
    expect(t.fit).toHaveBeenCalledTimes(1);
  });

  it('carries on with the two remaining fingers when a third lifts, without a jump', () => {
    const t = setup();
    touch(t.container, 'touchstart', FINGERS);
    touch(t.container, 'touchmove', SPREAD);
    const before = t.setCamera.mock.calls.length;
    touch(t.container, 'touchend', [...SPREAD, [300, 100]]); // still 3 touches: re-snapshot from the first two
    touch(t.container, 'touchmove', SPREAD); // no further movement
    const last = t.setCamera.mock.calls.at(-1)?.[0] as BoardCameraState;
    expect(t.setCamera.mock.calls.length).toBeGreaterThanOrEqual(before);
    expect(last.scale).toBeCloseTo(1, 6); // the new snapshot is the camera prop (scale 1) with unchanged fingers
  });

  it('does nothing on a static board, and removes its listeners on unmount', () => {
    const off = setup({ enabled: false });
    touch(off.container, 'touchstart', FINGERS);
    touch(off.container, 'touchmove', SPREAD);
    expect(off.setCamera).not.toHaveBeenCalled();

    const on = setup();
    touch(on.container, 'touchstart', FINGERS);
    touch(on.container, 'touchmove', SPREAD);
    touch(on.container, 'touchend', []);
    on.unmount();
    vi.advanceTimersByTime(PEEK_RETURN_MS * 2);
    expect(on.fit).not.toHaveBeenCalled(); // the pending return was cancelled with the board
    const calls = on.setCamera.mock.calls.length;
    touch(on.container, 'touchstart', FINGERS);
    touch(on.container, 'touchmove', SPREAD);
    expect(on.setCamera.mock.calls.length).toBe(calls);
  });
});
