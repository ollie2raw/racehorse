/** How to Play step 3: the tiles never cover the 'left end' and 'right end' labels or leave their column, on desktop, tablet, phone web and in the app. */
import { expect, test } from '@playwright/test';

const SIZES = [[1440, 900, false], [1280, 800, false], [1100, 800, false], [820, 1180, false], [390, 844, false], [844, 390, false], [932, 430, true], [852, 393, true], [667, 375, true]] as const;

for (const [width, height, native] of SIZES) {
  test(`scoring labels stay clear of the tiles at ${width}x${height}${native ? ' (app)' : ''}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
    await page.goto('/learn/how-to-play');
    await page.locator('.learn-academy__path-node').nth(2).waitFor({ timeout: 20_000 });
    if (native) await page.evaluate((side) => {
      const root = document.documentElement;
      root.classList.add('rh-native');
      for (const edge of ['left', 'right']) root.style.setProperty(`--rh-safe-${edge}`, `${side}px`);
      root.style.setProperty('--rh-safe-bottom', side ? '21px' : '0px');
    }, width > 700 ? 59 : 0);
    await page.locator('.learn-academy__path-node').nth(2).click();
    const ends = page.locator('.learn-academy__scoring-end');
    await expect(ends).toHaveCount(2);
    const m = await page.evaluate(() => {
      const box = (el: Element) => el.getBoundingClientRect();
      const tiles = [...document.querySelectorAll('.learn-academy__scoring-chain > *')].map(box);
      const labels = [...document.querySelectorAll('.learn-academy__scoring-end')].map(box);
      const column = box(document.querySelector('.learn-academy__scoring-open-count')!);
      const covered = labels.some((l) => tiles.some((t) => t.left < l.right && t.right > l.left && t.top < l.bottom && t.bottom > l.top));
      return {
        covered,
        cut: Math.max(column.left - tiles[0].left, tiles[tiles.length - 1].right - column.right),
        cutDown: Math.max(...[...labels, ...tiles].map((b) => Math.max(column.top - b.top, b.bottom - column.bottom))),
        leftGap: Math.abs(labels[0].left - tiles[0].left),
        rightGap: Math.abs(labels[1].right - tiles[tiles.length - 1].right),
      };
    });
    expect(m.covered, 'a tile covers a label').toBe(false);
    expect(m.cut, 'chain runs out of its column').toBeLessThanOrEqual(1);
    expect(m.cutDown, 'a label or tile is cut above or below').toBeLessThanOrEqual(1);
    expect(m.leftGap, 'left label sits over the left end').toBeLessThanOrEqual(2);
    expect(m.rightGap, 'right label sits over the right end').toBeLessThanOrEqual(2);
  });
}
