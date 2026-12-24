/**
 * How to Play (web, short landscape screens): the lesson window (`.learn-academy__module-card`) keeps a usable height.
 * At 844x390 the app bar, the step path and the dock ate the screen and the window was about 150px tall. Here the
 * non-essential chrome is compacted on short landscape web screens only; the way back out of the lesson (the app bar's
 * Back control, `.rh-nav-context-back`) stays visible with a tap target of at least 44px, the dock's Start stays visible,
 * the card scrolls internally so its last bullet is reachable above the dock, and nothing overflows. The installed-app shell
 * (`rh-native`) has its own layout and is not measured here.
 */
import { expect, test, type Page } from '@playwright/test';

const SHORT = [{ w: 844, h: 390 }, { w: 667, h: 375 }, { w: 932, h: 430 }] as const;
const TALL = [{ w: 1280, h: 800 }, { w: 390, h: 844 }] as const;
const MIN_WINDOW = 240;
const MIN_WINDOW_SMALLEST = 200; // 667x375 has 15px less to give than 844x390

async function open(page: Page, size: { w: number; h: number }) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(() => {
    try { window.localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ }
  });
  await page.goto('/learn/how-to-play');
  await page.locator('.learn-academy__path-node').first().waitFor({ state: 'visible' });
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished.catch(() => undefined))));
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const r = (sel: string) => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect() : null; };
    const card = r('.learn-academy__module-card')!;
    const exit = document.querySelector('.rh-nav-context-back') as HTMLElement | null;
    const eb = exit?.getBoundingClientRect() ?? null;
    const start = r('.learn-academy__dock .pvf-start-btn');
    const nodes = Array.from(document.querySelectorAll('.learn-academy__path-node')).map((n) => n.getBoundingClientRect());
    return {
      card: Math.round(card.height),
      exitH: eb ? Math.round(eb.height) : 0,
      exitInView: !!eb && eb.top >= 0 && eb.bottom <= window.innerHeight && eb.width > 0,
      startH: start ? Math.round(start.height) : 0,
      startInView: !!start && start.top >= 0 && start.bottom <= window.innerHeight,
      nodesInView: nodes.length > 0 && nodes.every((b) => b.bottom <= window.innerHeight && b.right <= window.innerWidth),
      hOverflow: document.documentElement.scrollWidth - window.innerWidth,
      pageScroll: document.documentElement.scrollHeight - window.innerHeight,
    };
  });
}

for (const size of SHORT) {
  test(`How to Play lesson window is usable on a short web screen ${size.w}x${size.h}`, async ({ page }) => {
    await open(page, size);
    const m = await measure(page);
    expect(m.card, 'lesson window height').toBeGreaterThanOrEqual(size.h >= 390 ? MIN_WINDOW : MIN_WINDOW_SMALLEST);
    expect(m.exitInView, 'exit button visible').toBe(true);
    expect(m.exitH, 'exit tap target').toBeGreaterThanOrEqual(44);
    expect(m.startInView, 'start button visible').toBe(true);
    expect(m.startH, 'start tap target').toBeGreaterThanOrEqual(44);
    expect(m.nodesInView, 'step path reachable').toBe(true);
    expect(m.hOverflow, 'horizontal overflow').toBeLessThanOrEqual(0);
    expect(m.pageScroll, 'page scroll').toBeLessThanOrEqual(1);
    // The card scrolls internally: the last bullet can be scrolled into view and is not under the dock.
    const last = page.locator('.learn-academy__beats li').last();
    await last.scrollIntoViewIfNeeded();
    const g = await page.evaluate(() => {
      const li = document.querySelector('.learn-academy__beats li:last-child')!.getBoundingClientRect();
      const dock = document.querySelector('.learn-academy__dock')!.getBoundingClientRect();
      const card = document.querySelector('.learn-academy__module-card')!.getBoundingClientRect();
      return { liBottom: li.bottom, liTop: li.top, dockTop: dock.top, cardTop: card.top, cardBottom: card.bottom };
    });
    expect(g.liBottom, 'last bullet above the dock').toBeLessThanOrEqual(g.dockTop + 1);
    expect(g.liBottom, 'last bullet inside the card').toBeLessThanOrEqual(g.cardBottom + 1);
    expect(g.liTop, 'last bullet inside the card').toBeGreaterThanOrEqual(g.cardTop - 1);
  });
}

for (const size of TALL) {
  test(`How to Play lesson window is unchanged on a tall web screen ${size.w}x${size.h}`, async ({ page }) => {
    await open(page, size);
    const m = await measure(page);
    expect(m.card, 'lesson window height').toBeGreaterThanOrEqual(500);
    expect(m.startInView).toBe(true);
    expect(m.hOverflow).toBeLessThanOrEqual(0);
  });
}
