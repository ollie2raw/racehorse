import { expect, test, type Page } from '@playwright/test';

// While a hub's code is still downloading, the player sees the branded loading screen, never a placeholder shell.
const HUBS = [
  { name: 'Home', path: '/', chunk: /\/screens\/HomeScreen\.tsx/, label: 'Loading Home…' },
  { name: 'Daily Fritz', path: '/daily-fritz', chunk: /\/dailyFritz\/DailyFritzScreen\.tsx/, label: 'Loading Daily Fritz…' },
  { name: 'Puzzle Rush', path: '/puzzle-rush', chunk: /\/puzzleRush\/PuzzleRushScreen\.tsx/, label: 'Loading Puzzle Rush…' },
];

const SIZES = [
  { name: 'desktop', width: 1440, height: 900, native: false },
  { name: 'phone portrait', width: 390, height: 844, native: false },
  { name: 'native landscape', width: 844, height: 390, native: true },
];

/** Holds the screen's module request until `release()`, so the Suspense fallback stays on screen. */
async function holdChunk(page: Page, chunk: RegExp) {
  let release = () => {};
  const gate = new Promise<void>((resolve) => { release = resolve; });
  await page.route(chunk, async (route) => {
    await gate;
    await route.continue();
  });
  return () => release();
}

for (const size of SIZES) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    for (const hub of HUBS) {
      test(`${hub.name} shows the branded loader while its code loads`, async ({ page }) => {
        if (size.native) {
          await page.addInitScript(() => document.addEventListener('DOMContentLoaded', () => document.documentElement.classList.add('rh-native')));
        }
        const release = await holdChunk(page, hub.chunk);
        await page.goto(hub.path, { waitUntil: 'commit' });

        const loader = page.locator('.rh-screen-loader');
        await expect(loader).toBeVisible({ timeout: 30_000 });
        await expect(loader).toContainText(hub.label);
        await expect(loader).toHaveAttribute('aria-busy', 'true');
        await expect(page.locator('[class*="skeleton"]')).toHaveCount(0);

        // The brand panel is whole on screen and centred. The loader starts under the shared app header, and some hub wrappers
        // add their own padding, so it may sit a little low (78 px at most today).
        const panel = loader.locator('.rh-screen-loader__panel');
        await expect(panel.locator('.rh-screen-loader__brand')).toBeVisible();
        await expect.poll(async () => {
          const box = await panel.boundingBox();
          if (!box) return 'no box';
          const offCentreX = Math.abs(box.x + box.width / 2 - size.width / 2);
          const offCentreY = Math.abs(box.y + box.height / 2 - size.height / 2);
          const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height;
          return inside && offCentreX <= 2 && offCentreY <= 96 ? 'centred' : JSON.stringify(box);
        }).toBe('centred');

        release();
        await expect(loader).toHaveCount(0, { timeout: 30_000 });
      });
    }
  });
}
