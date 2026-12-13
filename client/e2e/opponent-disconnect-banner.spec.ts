/**
 * The opponent-disconnect banner must be readable and safe on phones: inside the viewport, wrapping instead of overflowing,
 * unclipped, and never intercepting pointer events. Rendered through the e2e-only harness (e2e/harness/opponent-disconnect.html);
 * the HUD rail is a stand-in of the same height as the real one (see the harness header).
 */
import { expect, test, type Page } from '@playwright/test';

const VIEWPORTS = [
  { name: 'phone portrait', width: 390, height: 844 },
  { name: 'small phone', width: 320, height: 640 },
  { name: 'phone landscape', width: 844, height: 390 },
  { name: 'short phone landscape', width: 667, height: 375 },
  { name: 'desktop', width: 1280, height: 720 },
] as const;

const MSGS = ['waiting', 'timeout', 'stall', 'tournament'] as const;
const HARNESS = '/e2e/harness/opponent-disconnect.html';

async function open(page: Page, query: string) {
  await page.route((url) => url.hostname !== 'localhost' && url.hostname !== '127.0.0.1', (route) => route.abort());
  await page.goto(`${HARNESS}?${query}`);
  await expect(page.getByRole('status')).toBeVisible();
}

for (const vp of VIEWPORTS) {
  for (const msg of MSGS) {
    for (const long of [0, 1]) {
      test(`${vp.name} ${msg}${long ? ' long' : ''}: fits, wraps, does not block`, async ({ page }) => {
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await open(page, `msg=${msg}&long=${long}`);
        const banner = page.getByRole('status');
        const box = (await banner.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(vp.width + 0.5);
        expect(box.y + box.height).toBeLessThanOrEqual(vp.height + 0.5);

        const m = await banner.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const t = el.querySelector('.rh-opp-disconnect__text') as HTMLElement;
          const cs = getComputedStyle(el);
          const hand = document.querySelector('[data-testid=hand]')!.getBoundingClientRect();
          const rail = document.querySelector('[data-testid=rail]')!.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return {
            docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            elClip: el.scrollWidth - el.clientWidth,
            textClip: t.scrollWidth - t.clientWidth,
            textLines: Math.round(t.getBoundingClientRect().height / parseFloat(getComputedStyle(t).lineHeight)),
            hitIsBanner: !!hit && el.contains(hit),
            pointerEvents: cs.pointerEvents,
            inlinePosition: (el as HTMLElement).style.position + (el as HTMLElement).style.top + (el as HTMLElement).style.left,
            overHand: r.bottom > hand.top,
            overRail: r.top < rail.bottom - 0.5,
          };
        });
        expect(m.docOverflow).toBeLessThanOrEqual(0);
        expect(m.elClip).toBeLessThanOrEqual(1);
        expect(m.textClip).toBeLessThanOrEqual(1);
        expect(m.hitIsBanner).toBe(false);
        expect(m.pointerEvents).toBe('none');
        expect(m.inlinePosition).toBe('');
        expect(m.overHand).toBe(false);
        expect(m.overRail).toBe(false);
        if (vp.width === 320 && long) expect(m.textLines).toBeGreaterThan(1);
      });
    }
  }
}
