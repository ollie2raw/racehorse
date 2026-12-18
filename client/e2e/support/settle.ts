import type { Page } from '@playwright/test';

/**
 * Waits until the page has been visually quiet for `quietMs`: no FINITE CSS animation, CSS transition or Web Animation running or pending, and
 * the on-screen tiles and placement zones have not moved or changed in number.
 *
 * Use it instead of `page.waitForTimeout(n)` when a test means "let the animation finish". Two details make it honest:
 *  - Animations that never end (the app's pulses and glows have `iteration-count: infinite`) are ignored; they would otherwise keep it busy forever.
 *  - With motion frozen (`animation: none; transition: none`) there is nothing to see in `getAnimations()`, so the layout signature (the rounded
 *    boxes of every hand tile, board tile and placement zone) is what shows that a deal or a move is still landing.
 * It does not see animations driven by requestAnimationFrame code (the board camera has its own signal, `data-camera-settled`; see
 * waitForStableCamera). Throws on `timeout` (default 10 s) so a page that never goes quiet fails loudly instead of being measured anyway.
 */
export async function waitForAnimationsSettled(page: Page, { quietMs = 150, timeout = 10_000 }: { quietMs?: number; timeout?: number } = {}): Promise<void> {
  // Start from a clean slate: a previous call that timed out must not leave a "quiet since" time behind.
  await page.evaluate(() => { delete (window as unknown as { __rhSettle?: unknown }).__rhSettle; });
  await page.waitForFunction(
    (quiet) => {
      const w = window as unknown as { __rhSettle?: { lastBusy: number; signature: string } };
      const now = performance.now();
      const animating = document.getAnimations().some((a) => {
        if (a.playState !== 'running' && !a.pending) return false;
        const end = a.effect?.getComputedTiming().endTime;
        return end !== Infinity; // an infinite pulse is not "still landing"
      });
      const signature = [...document.querySelectorAll('.hand-area .domino-tile, .board-tile-wrapper, .placement-zone')]
        .map((el) => {
          const r = el.getBoundingClientRect();
          return `${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}`;
        })
        .join('|');
      const state = (w.__rhSettle ??= { lastBusy: now, signature });
      if (animating || signature !== state.signature) {
        state.lastBusy = now;
        state.signature = signature;
      }
      return now - state.lastBusy >= quiet;
    },
    quietMs,
    { polling: 'raf', timeout },
  );
  await page.evaluate(() => { delete (window as unknown as { __rhSettle?: unknown }).__rhSettle; });
}

/**
 * Waits until no element matching `selector` has existed for `quietMs` in a row. For "nothing else is about to start": an element that
 * appears again inside the window restarts it. Throws on `timeout`.
 */
export async function waitForAbsentFor(page: Page, selector: string, { quietMs = 350, timeout = 10_000 }: { quietMs?: number; timeout?: number } = {}): Promise<void> {
  await page.evaluate((sel) => { const w = window as unknown as { __rhAbsent?: Record<string, number> }; if (w.__rhAbsent) delete w.__rhAbsent[sel]; }, selector);
  await page.waitForFunction(
    ({ sel, quiet }) => {
      const w = window as unknown as { __rhAbsent?: Record<string, number> };
      const now = performance.now();
      const seen = (w.__rhAbsent ??= {});
      if (document.querySelector(sel) || seen[sel] === undefined) seen[sel] = now;
      return now - seen[sel]! >= quiet;
    },
    { sel: selector, quiet: quietMs },
    { polling: 'raf', timeout },
  );
  await page.evaluate((sel) => { const w = window as unknown as { __rhAbsent?: Record<string, number> }; if (w.__rhAbsent) delete w.__rhAbsent[sel]; }, selector);
}
