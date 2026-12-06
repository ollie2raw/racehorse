/**
 * Real-browser regression for two-finger pinch-zoom / pan on the live board (useBoardTouchGestures). Real touch events are dispatched through the
 * Chrome DevTools protocol, so the page receives genuine touchstart / touchmove / touchend with two touch points.
 *
 * What must hold, on every phone size:
 *   - a pinch zooms about the fingers, and the board is one rigid scene (the distance between two placed tiles scales exactly with the zoom: no tile
 *     is repositioned relative to another, only the camera moved);
 *   - one finger does nothing to the camera (taps, drags and drop zones are untouched);
 *   - shortly after the fingers lift, the camera eases back to the full-board fit and every tile is inside the container again;
 *   - the mouse wheel on a desktop board still zooms, and the touch hook does not interfere with it.
 */
import { expect, test, type CDPSession, type Page } from '@playwright/test';
import { openRoutingHarness, waitForStableCamera } from './support/boardGeometry';

const PEEK_RETURN_MS = 2500; // useBoardTouchGestures.PEEK_RETURN_MS

interface Snap { transform: string; scaleX: number; tileCentres: Array<[number, number]>; edge: number; allInside: boolean }

async function snap(page: Page): Promise<Snap> {
  return page.evaluate(() => {
    const canvas = document.querySelector<HTMLElement>('.board-canvas')!;
    const m = new DOMMatrix(getComputedStyle(canvas).transform);
    const c = document.querySelector('.board-container')!.getBoundingClientRect();
    const tiles = [...document.querySelectorAll<HTMLElement>('.board-tile-wrapper')];
    let allInside = true;
    const centres = tiles.map((el) => {
      const r = el.getBoundingClientRect();
      if (r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1) allInside = false;
      return [r.left + r.width / 2, r.top + r.height / 2] as [number, number];
    });
    const first = tiles[0]!.getBoundingClientRect();
    return { transform: canvas.style.transform, scaleX: m.a, tileCentres: centres, edge: Math.min(first.width, first.height), allInside };
  });
}

type TP = { x: number; y: number; id: number };
async function touch(cdp: CDPSession, type: 'touchStart' | 'touchMove' | 'touchEnd', points: TP[]): Promise<void> {
  await cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : points.map((p) => ({ x: p.x, y: p.y, id: p.id })) });
}

/** Two fingers centred on (cx, cy), `from` px apart, spreading to `to` px apart in `steps` moves. */
async function pinch(cdp: CDPSession, cx: number, cy: number, from: number, to: number, steps = 8): Promise<void> {
  const at = (gap: number): TP[] => [{ x: cx - gap / 2, y: cy, id: 1 }, { x: cx + gap / 2, y: cy, id: 2 }];
  await touch(cdp, 'touchStart', at(from));
  for (let i = 1; i <= steps; i += 1) await touch(cdp, 'touchMove', at(from + ((to - from) * i) / steps));
}

const PHONES = [
  { name: 'phone landscape 844x390', viewport: { width: 844, height: 390 } },
  { name: 'phone landscape 932x430', viewport: { width: 932, height: 430 } },
  { name: 'small phone landscape 667x375', viewport: { width: 667, height: 375 } },
] as const;

for (const profile of PHONES) {
  test.describe(`board touch pinch: ${profile.name}`, () => {
    test.use({ viewport: profile.viewport, isMobile: true, hasTouch: true });
    test.describe.configure({ retries: 0 });

    test('pinch zooms the whole board rigidly, one finger does nothing, and it eases back to the full board', async ({ page }) => {
      test.setTimeout(120_000);
      await openRoutingHarness(page, 'seq=LRLRLRLR');
      await page.waitForTimeout(700);
      await waitForStableCamera(page);
      const cdp = await page.context().newCDPSession(page);

      const rest = await snap(page);
      expect(rest.allInside, 'the board starts fully in view').toBe(true);
      const box = (await page.locator('.board-container').boundingBox())!;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;

      // One finger: a drag across the board changes nothing about the camera.
      await touch(cdp, 'touchStart', [{ x: cx, y: cy, id: 1 }]);
      for (let i = 1; i <= 6; i += 1) await touch(cdp, 'touchMove', [{ x: cx + i * 12, y: cy + i * 6, id: 1 }]);
      await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(200);
      expect((await snap(page)).transform, 'a one-finger drag must not move the camera').toBe(rest.transform);

      // Two fingers spreading 60 -> 180 px: about 3x, capped by the zoom ceiling relative to the fit.
      await pinch(cdp, cx, cy, 60, 180);
      await page.waitForTimeout(250);
      const zoomed = await snap(page);
      expect(zoomed.scaleX, 'the pinch zoomed in').toBeGreaterThan(rest.scaleX * 1.4);
      expect(zoomed.edge, 'tiles are visibly larger').toBeGreaterThan(rest.edge * 1.4);
      const ratio = zoomed.scaleX / rest.scaleX;

      // Rigid scene: the distance between two placed tiles scaled by exactly the zoom (no tile moved relative to another).
      const [p0, p1] = [rest.tileCentres[0]!, rest.tileCentres.at(-1)!];
      const [q0, q1] = [zoomed.tileCentres[0]!, zoomed.tileCentres.at(-1)!];
      const d0 = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
      const d1 = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]);
      expect(d1 / d0).toBeCloseTo(ratio, 1);

      // Lift: the camera holds for the peek, then eases back to exactly the full-board fit.
      await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(PEEK_RETURN_MS - 700);
      expect((await snap(page)).scaleX, 'still zoomed during the peek').toBeGreaterThan(rest.scaleX * 1.3);
      await page.waitForTimeout(700 + 1500);
      await waitForStableCamera(page);
      const back = await snap(page);
      expect(back.allInside, 'every tile is inside the container again').toBe(true);
      expect(back.scaleX).toBeCloseTo(rest.scaleX, 2);
      expect(Math.abs(back.tileCentres[0]![0] - rest.tileCentres[0]![0])).toBeLessThan(2);
      expect(Math.abs(back.tileCentres[0]![1] - rest.tileCentres[0]![1])).toBeLessThan(2);
    });

    test('two fingers moving together pan the zoomed board', async ({ page }) => {
      test.setTimeout(120_000);
      await openRoutingHarness(page, 'seq=LRLRLRLR');
      await page.waitForTimeout(700);
      await waitForStableCamera(page);
      const cdp = await page.context().newCDPSession(page);
      const box = (await page.locator('.board-container').boundingBox())!;
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;
      await pinch(cdp, cx, cy, 60, 150);
      await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(150);
      const before = await snap(page);
      const at = (dx: number): TP[] => [{ x: cx - 40 + dx, y: cy, id: 1 }, { x: cx + 40 + dx, y: cy, id: 2 }];
      await touch(cdp, 'touchStart', at(0));
      for (let i = 1; i <= 6; i += 1) await touch(cdp, 'touchMove', at(-i * 10));
      await touch(cdp, 'touchEnd', []);
      await page.waitForTimeout(150);
      const after = await snap(page);
      expect(after.scaleX).toBeCloseTo(before.scaleX, 2);
      expect(before.tileCentres[0]![0] - after.tileCentres[0]![0], 'the board followed the fingers left by ~60 px').toBeGreaterThan(45);
    });
  });
}

test.describe('desktop board: the mouse wheel is unchanged', () => {
  test.use({ viewport: { width: 1440, height: 900 } });
  test('wheel still zooms', async ({ page }) => {
    test.setTimeout(120_000);
    await openRoutingHarness(page, 'seq=LRLRLRLR');
    await page.waitForTimeout(700);
    await waitForStableCamera(page);
    const rest = await snap(page);
    const box = (await page.locator('.board-container').boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, -300);
    await page.waitForTimeout(300);
    expect((await snap(page)).scaleX).toBeGreaterThan(rest.scaleX);
  });
});
