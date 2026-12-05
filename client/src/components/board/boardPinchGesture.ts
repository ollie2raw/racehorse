// client/src/components/board/boardPinchGesture.ts
//
// Two-finger pinch-zoom and pan for the live board, as pure geometry. The camera model is
//   screen = containerCentre + camera.(x, y) + camera.scale * (tile - origin) * unitPx
// so every point is expressed relative to the container centre and a gesture is one affine map: the board point under each finger at the start of
// the gesture stays under that finger. Nothing here touches a tile: placed tiles keep their world position; only the camera moves, and only while
// the player's fingers are on the board.
import type { BoardCameraState } from './useBoardCamera';

export interface Point { x: number; y: number }

export interface PinchStart {
  camera: BoardCameraState;
  /** The two fingers at the start, container-centre-relative px. */
  a: Point;
  b: Point;
}

/** Zoom ceiling, shared with the wheel and the zoom tray. */
export const PINCH_MAX_SCALE = 2.4;

export const midpoint = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
export const distance = (a: Point, b: Point): number => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * The camera for the fingers' current positions. The point of the board that was under the starting midpoint ends up under the current midpoint
 * (pan), scaled by the ratio of finger distances (zoom). `minScale` is the floor: a pinch-out never shows less than the fitted board.
 * Fingers that start closer than `minStartDistancePx` do not zoom (a ratio against a near-zero distance is noise); they still pan.
 */
export function pinchCamera(start: PinchStart, a: Point, b: Point, minScale: number, minStartDistancePx = 24): BoardCameraState {
  const d0 = distance(start.a, start.b);
  const d1 = distance(a, b);
  const raw = d0 >= minStartDistancePx ? start.camera.scale * (d1 / d0) : start.camera.scale;
  const floor = Math.min(minScale, start.camera.scale);
  const scale = Math.min(PINCH_MAX_SCALE, Math.max(floor, raw));
  const k = scale / start.camera.scale;
  const m0 = midpoint(start.a, start.b);
  const m1 = midpoint(a, b);
  return {
    x: m1.x - (m0.x - start.camera.x) * k,
    y: m1.y - (m0.y - start.camera.y) * k,
    scale,
  };
}
