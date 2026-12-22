import { test, type Page } from '@playwright/test';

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
// The WebKit device-pass preflight runs on a shared Linux runner about 3x slower than the Chromium jobs (the same tests that take 2 s locally
// took 20 to 30 s there); a real game's draw/play/Fritz animations then need more than 10 s to go quiet. Same condition, longer allowance.
const DEFAULT_SETTLE_TIMEOUT = process.env.PW_WEBKIT === '1' ? 30_000 : 10_000;

export async function waitForAnimationsSettled(page: Page, { quietMs = 150, timeout = DEFAULT_SETTLE_TIMEOUT }: { quietMs?: number; timeout?: number } = {}): Promise<void> {
  // Start from a clean slate: a previous call that timed out must not leave a "quiet since" time behind.
  await page.evaluate(() => { delete (window as unknown as { __rhSettle?: unknown }).__rhSettle; });
  try {
  await page.waitForFunction(
    (quiet) => {
      const w = window as unknown as { __rhSettle?: { lastBusy: number; signature: string; log?: string[] } };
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
        // What reset the quiet clock, newest last (kept to 12): the predicate's own inputs, read by the timeout report below.
        const log = (state.log ??= []);
        log.push(`${Math.round(now)}ms ${animating ? 'animating' : 'layout moved'} tiles=${document.querySelectorAll('.hand-area .domino-tile').length}`);
        if (log.length > 12) log.shift();
        state.lastBusy = now;
        state.signature = signature;
      }
      return now - state.lastBusy >= quiet;
    },
    quietMs,
    { polling: 'raf', timeout },
  );
  } catch (error) {
    // Say what kept the page busy, so a CI-only timeout names its cause instead of just "waitForFunction timed out".
    const busy = await page.evaluate(() => {
      const w = window as unknown as { __rhSettle?: { lastBusy: number; log?: string[] } };
      const rect = (el: Element) => { const r = el.getBoundingClientRect(); return `${Math.round(r.left)},${Math.round(r.top)} ${Math.round(r.width)}x${Math.round(r.height)}`; };
      return {
        now: Math.round(performance.now()),
        lastBusy: Math.round(w.__rhSettle?.lastBusy ?? -1),
        resetLog: w.__rhSettle?.log ?? [],
        finiteAnimations: document.getAnimations()
          .filter((a) => (a.playState === 'running' || a.pending) && a.effect?.getComputedTiming().endTime !== Infinity)
          .slice(0, 8)
          .map((a) => `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty ?? a.id ?? 'web-animation'} on ${((a.effect as KeyframeEffect | null)?.target as Element | null)?.className ?? '?'}`),
        infiniteAnimations: document.getAnimations().filter((a) => a.effect?.getComputedTiming().endTime === Infinity).length,
        tiles: document.querySelectorAll('.hand-area .domino-tile').length,
        rackRows: [...document.querySelectorAll('.hand-area .hand-row')].map((row) => row.querySelectorAll('.domino-tile').length),
        handTileBoxes: [...document.querySelectorAll('.hand-area .domino-tile')].slice(0, 16).map(rect),
        boardTiles: document.querySelectorAll('.board-tile-wrapper').length,
        placementZones: document.querySelectorAll('.placement-zone').length,
        turn: document.querySelector('.rh-hud-turn')?.textContent?.trim() ?? null,
        viewport: `${innerWidth}x${innerHeight}`,
      };
    }).catch(() => null);
    // Attached to the test output as well, so a CI-only timeout names its cause even when the error text is truncated.
    try { await test.info().attach('settle-timeout-diagnostics.json', { body: JSON.stringify({ timeout, busy }, null, 2), contentType: 'application/json' }); } catch { /* outside a test */ }
    throw new Error(`waitForAnimationsSettled: not quiet within ${timeout} ms. ${busy ? JSON.stringify(busy) : 'page not evaluable'}. ${(error as Error).message}`);
  }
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
