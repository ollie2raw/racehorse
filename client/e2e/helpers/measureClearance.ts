import { expect, type Locator, type Page } from '@playwright/test';
import { clearanceMessage, DEFAULT_CLEARANCE_PX, rectGap, type Box } from './rectGap';

export { DEFAULT_CLEARANCE_PX } from './rectGap';

type Target = string | Locator;
const describeTarget = (t: Target) => (typeof t === 'string' ? t : t.toString());
const locate = (page: Page, t: Target) => (typeof t === 'string' ? page.locator(t).first() : t.first());

async function boxOf(page: Page, t: Target): Promise<Box> {
  return locate(page, t).evaluate((el) => {
    const r = el.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  });
}

/**
 * Measures the gap in CSS px between two elements (negative: they overlap). Wait for the screen first (waitForScreenReady) so the boxes are final.
 * Use `assertClearance` for the pass/fail form.
 */
export async function measureClearance(page: Page, a: Target, b: Target): Promise<number> {
  return rectGap(await boxOf(page, a), await boxOf(page, b));
}

/** Asserts the gap between two elements is at least `budget` px (default 8). The failure names the measured value, the viewport and both selectors. */
export async function assertClearance(page: Page, a: Target, b: Target, budget: number = DEFAULT_CLEARANCE_PX): Promise<number> {
  const gap = await measureClearance(page, a, b);
  const message = clearanceMessage({ gap, budget, viewport: page.viewportSize(), a: describeTarget(a), b: describeTarget(b) });
  expect(gap >= budget, message).toBe(true);
  return gap;
}
