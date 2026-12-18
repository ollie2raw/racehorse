import type { Page } from '@playwright/test';

/**
 * Waits until the page has been visually quiet for `quietMs`: no CSS animation, CSS transition or Web Animation running or pending.
 *
 * Use it instead of `page.waitForTimeout(n)` when a test means "let the animation finish": it waits for that condition, not for a guess that
 * is too short on a loaded runner and too long on a fast one. It does not see animations driven by requestAnimationFrame code (the board camera
 * has its own signal, `data-camera-settled`; see waitForStableCamera). Returns once settled; throws on `timeout` (default 10 s) so a page that
 * never goes quiet fails loudly instead of being measured anyway.
 */
export async function waitForAnimationsSettled(page: Page, { quietMs = 150, timeout = 10_000 }: { quietMs?: number; timeout?: number } = {}): Promise<void> {
  await page.waitForFunction(
    (quiet) => {
      const w = window as unknown as { __rhSettle?: { lastBusy: number } };
      const now = performance.now();
      const state = (w.__rhSettle ??= { lastBusy: now });
      const busy = document.getAnimations().some((a) => a.playState === 'running' || a.pending);
      if (busy) state.lastBusy = now;
      return now - state.lastBusy >= quiet;
    },
    quietMs,
    { polling: 'raf', timeout },
  );
  // Leave no state behind: the next call must start its own quiet window.
  await page.evaluate(() => { delete (window as unknown as { __rhSettle?: unknown }).__rhSettle; });
}

/**
 * Waits until no element matching `selector` has existed for `quietMs` in a row. For "nothing else is about to start": an element that
 * appears again inside the window restarts it. Throws on `timeout`.
 */
export async function waitForAbsentFor(page: Page, selector: string, { quietMs = 350, timeout = 10_000 }: { quietMs?: number; timeout?: number } = {}): Promise<void> {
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
