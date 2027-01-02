/** The streak bar in tablet-sized and narrow desktop windows: the day dots never touch and the text stays clear of them, even with a long streak. */
import { expect, test } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

for (const [width, height] of [[769, 1024], [820, 1180], [900, 1000], [1024, 768], [1100, 800], [1280, 800]] as const) {
  test(`the seven days have room at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
    await installMobileFixture(page, 'home/not-played');
    await page.goto('/');
    await expect(page.locator('.streak-strip .streak-count')).toBeVisible({ timeout: 20_000 });
    await page.evaluate(() => document.fonts.ready.then(() => undefined));
    const room = await page.evaluate(() => {
      document.querySelector('.streak-count')!.textContent = '365';
      const strip = document.querySelector('.streak-strip')!.getBoundingClientRect();
      const goal = document.querySelector('.streak-goal')!.getBoundingClientRect();
      const identity = document.querySelector('.streak-identity')!.getBoundingClientRect();
      const dots = [...document.querySelectorAll('.day-dot')].map((el) => el.getBoundingClientRect());
      const clear = (a: DOMRect, b: DOMRect) => Math.max(b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom);
      return {
        betweenDots: Math.min(...dots.slice(1).map((dot, i) => dot.left - dots[i].right)),
        toNeighbours: Math.min(...dots.flatMap((dot) => [clear(dot, goal), clear(dot, identity)])),
        inside: Math.min(...dots.map((dot) => Math.min(dot.left - strip.left, strip.right - dot.right)), strip.right - goal.right),
      };
    });
    expect(room.betweenDots, 'gap between two days').toBeGreaterThanOrEqual(6);
    expect(room.toNeighbours, 'days clear of the text and the goal').toBeGreaterThanOrEqual(6);
    expect(room.inside, 'everything inside the bar').toBeGreaterThanOrEqual(8);
  });
}
