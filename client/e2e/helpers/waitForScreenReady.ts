import type { Locator, Page } from '@playwright/test';
import { waitForAnimationsSettled } from '../support/settle';
import { scaledBudget } from './rectGap';

/** What the app renders while it loads: the hub Suspense skeleton (`HubSkeleton`) and anything that says it is busy. */
export const LOADING_SELECTOR = '.rh-hub-skeleton, .rh-skeleton, [aria-busy="true"]';

export type ScreenReadyOptions = {
  /** The element whose box must stop moving (a Locator or a selector). Default: `body`. */
  target?: Locator | string;
  /** Consecutive animation frames the target's box must be identical (rounded to 0.5 px). Default 12, the count `layoutSettled` in tight-screens-geometry.spec.ts uses. */
  stableFrames?: number;
  /** Budget in ms before the wait fails. Default 10 s, x3 on CI (or x E2E_SLOW_FACTOR): see scaledBudget. */
  timeoutMs?: number;
};

/**
 * Waits until a screen is ready to be measured, in the order that lets each step see its predecessor's result:
 *  1. network idle (best effort: a page that polls never goes idle, so this step never fails the wait; the later steps are the real gate);
 *  2. `document.fonts.ready` (text metrics change when the web font lands);
 *  3. no loading skeleton or aria-busy region left in the DOM;
 *  4. no finite CSS animation, transition or Web Animation running (the shared `waitForAnimationsSettled`, which ignores infinite pulses);
 *  5. the target's bounding box identical for N consecutive animation frames.
 * Throws with the last box delta when the budget runs out, so a loaded runner fails loudly instead of being measured mid-motion.
 * Replaces fixed settle delays and the per-spec `layoutSettled` copies; step 5 is the same signature idea, narrowed to one element.
 */
export async function waitForScreenReady(page: Page, options: ScreenReadyOptions = {}): Promise<void> {
  const budget = options.timeoutMs ?? scaledBudget(10_000);
  const stableFrames = options.stableFrames ?? 12;
  const deadline = Date.now() + budget;
  const left = () => Math.max(1_000, deadline - Date.now());

  await page.waitForLoadState('networkidle', { timeout: Math.min(3_000, left()) }).catch(() => undefined);
  await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
  await page.waitForFunction((sel) => document.querySelector(sel) === null, LOADING_SELECTOR, { timeout: left() });
  await waitForAnimationsSettled(page, { timeout: left() });

  const target = typeof options.target === 'string' ? page.locator(options.target).first() : (options.target ?? page.locator('body')).first();
  await target.waitFor({ state: 'visible', timeout: left() });
  const outcome = await target.evaluate(
    (el, { frames, ms }) => new Promise<{ ok: boolean; last: string; previous: string }>((resolve) => {
      const read = () => {
        const r = el.getBoundingClientRect();
        return [r.left, r.top, r.width, r.height].map((n) => Math.round(n * 2) / 2).join(',');
      };
      let previous = read();
      let last = previous;
      let run = 1;
      const startedAt = performance.now();
      const finish = (ok: boolean) => resolve({ ok, last, previous });
      const tick = () => {
        previous = last;
        last = read();
        run = last === previous ? run + 1 : 1;
        if (run >= frames) finish(true);
        else if (performance.now() - startedAt > ms) finish(false);
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
      setTimeout(() => finish(false), ms + 500); // rAF can be paused for a background page under load; never hang on it
    }),
    { frames: stableFrames, ms: left() },
  );
  if (!outcome.ok) {
    const what = typeof options.target === 'string' ? options.target : options.target ? options.target.toString() : 'body';
    throw new Error(`waitForScreenReady: "${what}" box still moving after ${budget} ms (needs ${stableFrames} identical frames); last box ${outcome.previous} -> ${outcome.last} (left,top,width,height) at ${JSON.stringify(page.viewportSize())}`);
  }
}
