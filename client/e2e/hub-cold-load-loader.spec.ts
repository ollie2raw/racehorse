import { expect, test, type Page } from '@playwright/test';

// While a hub's code is still downloading, the player sees its designed loading screen, never a placeholder shell:
// Home has the branded panel, the two dailies have their own "Preparing today's …" screen.
// The dailies centre their words in the space under the top bar.
const DAILY = { root: '.df-fritz-loading-root', block: '.df-fritz-loading-lockup', bg: '.df-fritz-loading-root', offCentre: 40 };
const HUBS = [
  { name: 'Home', path: '/', chunk: /\/screens\/HomeScreen\.tsx/, text: 'Loading Home…', root: '.rh-screen-loader', block: '.rh-screen-loader__panel', bg: '.rh-screen-loader__bg', offCentre: 2 },
  { name: 'Daily Fritz', path: '/daily-fritz', chunk: /\/dailyFritz\/DailyFritzScreen\.tsx/, text: 'Preparing today’s set', ...DAILY },
  { name: 'Puzzle Rush', path: '/puzzle-rush', chunk: /\/puzzleRush\/PuzzleRushScreen\.tsx/, text: 'Preparing today’s puzzles', ...DAILY },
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

        const loader = page.locator(hub.root);
        await expect(loader).toBeVisible({ timeout: 30_000 });
        await expect(loader).toContainText(hub.text);
        await expect(page.locator('[class*="skeleton"]')).toHaveCount(0);
        // One flat background, no glow.
        for (const pseudo of [undefined, '::before', '::after']) {
          expect(await page.locator(hub.bg).evaluate((el, which) => {
            const style = getComputedStyle(el, which);
            return which && (style.display === 'none' || style.content === 'none') ? 'none' : style.backgroundImage || 'none';
          }, pseudo)).toBe('none');
        }

        const panel = loader.locator(hub.block);
        await expect.poll(async () => {
          const box = await panel.boundingBox();
          if (!box) return 'no box';
          const offCentreX = Math.abs(box.x + box.width / 2 - size.width / 2);
          const offCentreY = Math.abs(box.y + box.height / 2 - size.height / 2);
          const inside = box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height;
          return inside && offCentreX <= 2 && offCentreY <= hub.offCentre ? 'centred' : JSON.stringify(box);
        }).toBe('centred');

        release();
        await expect(loader).toHaveCount(0, { timeout: 30_000 });
      });
    }
  });
}

test('with Reduce Motion the loading panel stays fully visible', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await holdChunk(page, HUBS[0].chunk);
  await page.goto('/', { waitUntil: 'commit' });
  const label = page.locator('.rh-screen-loader__label').last();
  await expect(label).toBeVisible({ timeout: 30_000 });
  // Opacity multiplies down the tree, so read every level from the words up to the loader.
  await expect.poll(() => label.evaluate((el) => {
    let total = 1;
    for (let node: Element | null = el; node; node = node.parentElement) total *= Number(getComputedStyle(node).opacity);
    return total;
  })).toBe(1);
});

for (const hub of HUBS.slice(1)) {
  test(`${hub.name} shows its own loader while the app routes load`, async ({ page }) => {
    const release = await holdChunk(page, /\/src\/AppRoutes\.tsx/);
    await page.goto(hub.path, { waitUntil: 'commit' });
    try {
      await expect(page.getByRole('heading', { name: hub.text })).toBeVisible();
      await expect(page.locator('.rh-screen-loader')).toHaveCount(0);
    } finally {
      release();
    }
  });
}

test('the Home Daily Fritz button shows the daily loader on slow navigation', async ({ page }) => {
  const hub = HUBS[1];
  const release = await holdChunk(page, hub.chunk);
  await page.goto('/');
  try {
    await page.locator('.daily-fritz-card-container .home-card-action').click();
    await expect(page.getByRole('heading', { name: hub.text })).toBeVisible();
    await expect(page.locator('.rh-screen-loader')).toHaveCount(0);
  } finally {
    release();
  }
});
