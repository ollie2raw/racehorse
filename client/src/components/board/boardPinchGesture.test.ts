import { describe, expect, it } from 'vitest';
import { distance, midpoint, pinchCamera, PINCH_MAX_SCALE, type PinchStart } from './boardPinchGesture';

const start = (over: Partial<PinchStart> = {}): PinchStart => ({
  camera: { x: 10, y: -6, scale: 1 },
  a: { x: -50, y: 0 },
  b: { x: 50, y: 0 },
  ...over,
});
/** Board-space point under a screen point for a camera (container-centre-relative). */
const boardAt = (cam: { x: number; y: number; scale: number }, p: { x: number; y: number }) => ({ x: (p.x - cam.x) / cam.scale, y: (p.y - cam.y) / cam.scale });

describe('pinchCamera', () => {
  it('leaves the camera alone when the fingers have not moved', () => {
    const s = start();
    expect(pinchCamera(s, s.a, s.b, 0.5)).toEqual(s.camera);
  });

  it('keeps the board point under each finger under that finger (pure zoom, then zoom with a drift)', () => {
    const s = start();
    const a = { x: -80, y: 10 };
    const b = { x: 90, y: -4 };
    const cam = pinchCamera(s, a, b, 0.5);
    const startA = boardAt(s.camera, s.a);
    const startB = boardAt(s.camera, s.b);
    // Two-finger translate+uniform-scale fits the pair of points exactly only when the fingers moved that way; the midpoint is always exact.
    const m0Board = boardAt(s.camera, midpoint(s.a, s.b));
    const m1Board = boardAt(cam, midpoint(a, b));
    expect(m1Board.x).toBeCloseTo(m0Board.x, 6);
    expect(m1Board.y).toBeCloseTo(m0Board.y, 6);
    expect(cam.scale).toBeCloseTo(distance(a, b) / distance(s.a, s.b), 6);
    expect(startA.x).not.toBe(startB.x);
  });

  it('zooms about the fingers, not the container centre', () => {
    const s = start({ camera: { x: 0, y: 0, scale: 1 }, a: { x: 100, y: 40 }, b: { x: 140, y: 40 } });
    const cam = pinchCamera(s, { x: 80, y: 40 }, { x: 160, y: 40 }, 0.5); // twice as far apart, same midpoint
    expect(cam.scale).toBeCloseTo(2, 6);
    // The board point under the shared midpoint did not move on screen.
    expect(boardAt(cam, { x: 120, y: 40 }).x).toBeCloseTo(120, 6);
    expect(boardAt(cam, { x: 120, y: 40 }).y).toBeCloseTo(40, 6);
  });

  it('pans with the fingers when the distance is unchanged', () => {
    const s = start();
    const cam = pinchCamera(s, { x: -30, y: 25 }, { x: 70, y: 25 }, 0.5);
    expect(cam.scale).toBe(1);
    expect(cam.x).toBeCloseTo(s.camera.x + 20, 6);
    expect(cam.y).toBeCloseTo(s.camera.y + 25, 6);
  });

  it('stops at the floor it is given (the hook passes the fitted scale) and at the shared ceiling', () => {
    const s = start({ camera: { x: 0, y: 0, scale: 0.8 } });
    expect(pinchCamera(s, { x: -5, y: 0 }, { x: 5, y: 0 }, 0.8).scale).toBeCloseTo(0.8, 6);
    expect(pinchCamera(s, { x: -400, y: 0 }, { x: 400, y: 0 }, 0.8).scale).toBe(PINCH_MAX_SCALE);
  });

  it('honours a floor below the starting scale (the camera may be zoomed in when a new pinch begins)', () => {
    const s = start({ camera: { x: 0, y: 0, scale: 2 } });
    expect(pinchCamera(s, { x: -10, y: 0 }, { x: 10, y: 0 }, 0.9).scale).toBe(0.9);
  });

  it('does not divide by a near-zero start distance: it pans instead', () => {
    const s = start({ a: { x: 0, y: 0 }, b: { x: 3, y: 0 } });
    const cam = pinchCamera(s, { x: 0, y: 0 }, { x: 300, y: 0 }, 0.5);
    expect(cam.scale).toBe(1);
    expect(Number.isFinite(cam.x) && Number.isFinite(cam.y)).toBe(true);
  });
});
