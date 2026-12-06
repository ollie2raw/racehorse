// client/src/components/board/useBoardTouchGestures.ts
//
// Two-finger pinch-zoom and pan on the live board, for touch screens. Until now the camera could only be moved with a mouse (wheel, drag), so a
// phone player could not look closer at a small tile. This is a PEEK, not a second camera mode: single-finger touches are left entirely alone
// (taps, drop zones and drags behave exactly as before), placed tiles never move (only the camera does, via the same setter the wheel uses), and
// a short time after the fingers lift the camera eases back to the full-board fit, so a zoomed-in board never hides the drop zones on your turn.
import { useEffect, useRef } from 'react';
import { traceCameraDebug } from '../boardDiagnostics';
import { distance, midpoint, pinchCamera, type PinchStart, type Point } from './boardPinchGesture';
import type { BoardCameraState } from './useBoardCamera';

/** How long the board stays where the player put it after the last finger lifts, before it eases back to the full-board fit. */
export const PEEK_RETURN_MS = 2500;
/** Fingers must travel (or spread) this far before a two-finger touch is a gesture; a resting two-finger tap holds nothing off. */
export const PINCH_THRESHOLD_PX = 4;
/**
 * The camera's manual-hold window is 1.5 s from the last mark, after which any pending refit is applied. A peek must outlast that (fingers held still,
 * then the whole peek hold), so the hold is renewed on this interval until the planned return.
 */
export const PEEK_KEEPALIVE_MS = 400;
/**
 * Safety net: if a gesture produces no movement and no end for this long (a lost touchend after an app switch or an interruption the browser never
 * reported), it is treated as over so the hold cannot be renewed forever and the board always returns to the full fit.
 */
export const LOST_GESTURE_MS = 10_000;

export interface UseBoardTouchGesturesParams {
  enabled: boolean;
  containerRef: React.RefObject<HTMLElement | null>;
  /** The camera as rendered (state in Board.tsx). */
  camera: BoardCameraState;
  setCamera: React.Dispatch<React.SetStateAction<BoardCameraState>>;
  minCameraScale: number;
  manualCameraRef: React.MutableRefObject<boolean>;
  markManualCamera: () => void;
  fitCameraToContainerRef: React.MutableRefObject<(reason: string, width?: number, height?: number, force?: boolean) => void>;
}

type TouchLike = { clientX: number; clientY: number; target?: EventTarget | null };

export function useBoardTouchGestures({
  enabled,
  containerRef,
  camera,
  setCamera,
  minCameraScale,
  manualCameraRef,
  markManualCamera,
  fitCameraToContainerRef,
}: UseBoardTouchGesturesParams): void {
  // Latest values for the native listeners, which are attached once per mount.
  const live = useRef({ camera, setCamera, minCameraScale, markManualCamera });
  /** The fitted scale, remembered while the camera is at rest: a pinch-out never shows less than the whole board. */
  const restScaleRef = useRef(camera.scale);
  useEffect(() => {
    live.current = { camera, setCamera, minCameraScale, markManualCamera };
    if (!manualCameraRef.current) restScaleRef.current = camera.scale;
  }, [camera, setCamera, minCameraScale, markManualCamera, manualCameraRef]);

  useEffect(() => {
    const container = containerRef.current;
    if (!enabled || !container) return undefined;

    let start: PinchStart | null = null;
    let moved = false;
    let lastMoveAt = 0;
    let returnTimer: ReturnType<typeof setTimeout> | null = null;
    let keepAlive: ReturnType<typeof setInterval> | null = null;

    const stopKeepAlive = () => {
      if (keepAlive !== null) clearInterval(keepAlive);
      keepAlive = null;
    };
    const startKeepAlive = () => {
      if (keepAlive !== null) return;
      keepAlive = setInterval(() => {
        if (start !== null && Date.now() - lastMoveAt > LOST_GESTURE_MS) {
          // No end ever arrived: close the gesture ourselves (the return is scheduled below, so the board comes back).
          start = null;
          moved = false;
          scheduleReturn();
        }
        live.current.markManualCamera();
      }, PEEK_KEEPALIVE_MS);
    };
    const clearReturn = () => {
      if (returnTimer !== null) clearTimeout(returnTimer);
      returnTimer = null;
    };
    const scheduleReturn = () => {
      clearReturn();
      returnTimer = setTimeout(() => {
        returnTimer = null;
        stopKeepAlive();
        manualCameraRef.current = false;
        fitCameraToContainerRef.current('touch-peek-return', undefined, undefined, true);
      }, PEEK_RETURN_MS);
    };
    const toLocal = (touch: TouchLike): Point => {
      const rect = container.getBoundingClientRect();
      return { x: touch.clientX - (rect.left + rect.width / 2), y: touch.clientY - (rect.top + rect.height / 2) };
    };
    // Only fingers that went down on the board count. A finger dragging a tile from the hand rack, or resting anywhere else, is not half a pinch.
    const onBoard = (e: TouchEvent): TouchLike[] =>
      Array.from(e.touches as unknown as ArrayLike<TouchLike>).filter((t) => !t.target || container.contains(t.target as Node));
    const fingers = (e: TouchEvent): [Point, Point] | null => {
      const touches = onBoard(e);
      return touches.length >= 2 ? [toLocal(touches[0]!), toLocal(touches[1]!)] : null;
    };

    const begin = (e: TouchEvent) => {
      const pair = fingers(e);
      if (!pair) return;
      clearReturn();
      // Re-snapshot from the camera as it is now: a second finger joining mid-way continues from here, it does not snap back.
      start = { camera: live.current.camera, a: pair[0], b: pair[1] };
    };

    const onTouchStart = (e: TouchEvent) => {
      if (onBoard(e).length === 2) begin(e);
    };

    const onTouchMove = (e: TouchEvent) => {
      if (!start) return;
      const pair = fingers(e);
      if (!pair) return;
      if (!moved) {
        const travelled = Math.max(
          Math.abs(distance(pair[0], pair[1]) - distance(start.a, start.b)),
          Math.hypot(midpoint(pair[0], pair[1]).x - midpoint(start.a, start.b).x, midpoint(pair[0], pair[1]).y - midpoint(start.a, start.b).y),
        );
        if (travelled < PINCH_THRESHOLD_PX) return;
        moved = true;
        lastMoveAt = Date.now();
      }
      // Two fingers on the board are ours: the page must not scroll or zoom under them.
      if (e.cancelable) e.preventDefault();
      lastMoveAt = Date.now();
      const { markManualCamera: markManual, setCamera: set, minCameraScale: minScale } = live.current;
      markManual();
      startKeepAlive();
      const next = pinchCamera(start, pair[0], pair[1], Math.max(minScale, restScaleRef.current));
      traceCameraDebug('[camera-debug] setCamera', { reason: 'pinch', x: Number(next.x.toFixed(2)), y: Number(next.y.toFixed(2)), scale: Number(next.scale.toFixed(3)) });
      set(next);
    };

    const onTouchEnd = (e: TouchEvent) => {
      if (onBoard(e).length >= 2) {
        begin(e); // three fingers down, one lifted: carry on with the two that remain
        return;
      }
      start = null;
      if (moved) scheduleReturn();
      moved = false;
    };

    container.addEventListener('touchstart', onTouchStart, { passive: true });
    container.addEventListener('touchmove', onTouchMove, { passive: false });
    container.addEventListener('touchend', onTouchEnd, { passive: true });
    container.addEventListener('touchcancel', onTouchEnd, { passive: true });
    return () => {
      clearReturn();
      stopKeepAlive();
      container.removeEventListener('touchstart', onTouchStart);
      container.removeEventListener('touchmove', onTouchMove);
      container.removeEventListener('touchend', onTouchEnd);
      container.removeEventListener('touchcancel', onTouchEnd);
    };
  }, [enabled, containerRef, manualCameraRef, fitCameraToContainerRef]);
}
