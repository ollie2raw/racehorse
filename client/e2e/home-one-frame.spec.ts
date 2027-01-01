/** The app's Home has one frame: signed out, signed in, and with a finished Daily, every box sits in exactly the same place. Only the content changes. */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.use({ hasTouch: true });

async function frame(page: Page, state: 'out' | 'home/not-played' | 'home/completed', width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  if (state !== 'out') await installMobileFixture(page, state);
  await page.goto('/');
  await page.evaluate((side) => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    for (const edge of ['left', 'right']) root.style.setProperty(`--rh-safe-${edge}`, `${side}px`);
    root.style.setProperty('--rh-safe-bottom', side ? '21px' : '0px');
  }, width > 700 ? 59 : 0);
  await expect(page.locator(state === 'out' ? '.rh-guided-entry' : '.streak-strip:not(.streak-strip--loading)')).toBeVisible({ timeout: 20_000 });
  if (state === 'home/completed') await expect(page.locator('.daily-fritz-card-container.daily-card--completed')).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  if (process.env.HOME_SHOTS) await page.screenshot({ path: `${process.env.HOME_SHOTS}/${state.replace('/', '-')}-${width}.png`, animations: 'disabled' });
  return page.evaluate(() => {
    const box = (selector: string) => {
      const r = document.querySelector(selector)!.getBoundingClientRect();
      return [r.left, r.top, r.width, r.height].map((value) => Math.round(value * 10) / 10);
    };
    const text = document.querySelector('.daily-fritz-card-container .home-card-content')!;
    const card = document.querySelector('.daily-fritz-card-container')!.getBoundingClientRect();
    const parts = [...text.querySelectorAll('h2, .home-daily-result-summary, .home-card-action')].map((el) => el.getBoundingClientRect());
    const row = document.querySelector<HTMLElement>('.rh-guided-entry, .streak-strip')!;
    return {
      boxes: {
        header: box('.rh-global-nav'), fritz: box('.daily-fritz-card-container'), puzzle: box('.daily-puzzle-card-container'),
        row: box('.rh-guided-entry, .streak-strip'), tabs: box('.home-mode-tabs'),
      },
      cut: Math.max(...parts.map((r) => Math.max(card.top - r.top, r.bottom - card.bottom))),
      rowCut: row.scrollHeight - row.clientHeight,
    };
  });
}

for (const [width, height] of [[932, 430], [852, 393], [667, 375]] as const) {
  test(`Home keeps one frame signed out, signed in and finished at ${width}x${height}`, async ({ browser }) => {
    test.setTimeout(90_000);
    const results = [];
    for (const state of ['out', 'home/not-played', 'home/completed'] as const) {
      const context = await browser.newContext({ hasTouch: true });
      results.push(await frame(await context.newPage(), state, width, height));
      await context.close();
    }
    expect(results[1].boxes, 'signed in').toEqual(results[0].boxes);
    expect(results[2].boxes, 'finished').toEqual(results[0].boxes);
    for (const result of results) {
      expect(result.cut, 'card content stays inside the card').toBeLessThanOrEqual(0);
      expect(result.rowCut, 'nothing is cut in the row below the cards').toBeLessThanOrEqual(0);
    }
  });
}
