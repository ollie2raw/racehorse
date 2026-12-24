/**
 * Social cold start (docs/audits/social-cold-start-2026-12-23.md): a brand-new product has an empty activity feed and an empty
 * leaderboard. Both must say so plainly and offer exactly one way to play, reachable on a phone in portrait and landscape, on the
 * installed-app shell (`rh-native`, class set AFTER goto) at the three iPhone landscape sizes, and on desktop.
 *
 * The social API is stubbed with empty lists, so nothing here depends on server data, the wall clock or a time zone.
 * Set COLD_START_SHOTS=<dir> to write a screenshot of each state (used for the docs captures; off in CI).
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { name: 'phone-portrait-390x844', w: 390, h: 844, native: false },
  { name: 'phone-landscape-web-844x390', w: 844, h: 390, native: false },
  { name: 'native-844x390', w: 844, h: 390, native: true },
  { name: 'native-667x375', w: 667, h: 375, native: true },
  { name: 'native-932x430', w: 932, h: 430, native: true },
  { name: 'desktop-1280x800', w: 1280, h: 800, native: false },
] as const;

const SHOTS = process.env.COLD_START_SHOTS;

async function openEmpty(page: Page, size: (typeof SIZES)[number]) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.addInitScript(() => {
    try {
      window.localStorage.setItem('hasSeenWelcome', '1');
      window.localStorage.setItem('racehorse_e2e_user_id', '00000000-0000-4000-8000-00000000c01d');
      window.localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
    } catch { /* storage blocked */ }
  });
  await page.route((url) => url.pathname.startsWith('/api/'), (route) => {
    const path = new URL(route.request().url()).pathname;
    if (path.startsWith('/api/social/')) {
      return route.fulfill({ json: { ok: true, feed: [], friends: [], leaderboard: [], self: null, rivals: [] } });
    }
    // The feed fails closed without a block list; a new account blocks nobody.
    if (path === '/api/moderation/blocks') return route.fulfill({ json: { ok: true, blockedUserIds: [] } });
    return route.fulfill({ status: 404, json: { ok: false, error: 'not_found' } });
  });
  await page.goto('/social');
  if (size.native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
}

async function expectReachable(page: Page, name: string, scope: string) {
  const cta = page.locator(scope).getByRole('button', { name });
  await expect(cta).toHaveCount(1);
  await cta.scrollIntoViewIfNeeded();
  await expect(cta).toBeVisible();
  const box = (await cta.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(box.x, 'inside the viewport on the left').toBeGreaterThanOrEqual(0);
  expect(box.x + box.width, 'inside the viewport on the right').toBeLessThanOrEqual(vp.width + 0.5);
  expect(box.y, 'inside the viewport at the top').toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, 'inside the viewport at the bottom').toBeLessThanOrEqual(vp.height + 0.5);
  expect(box.height, 'a 44px hit target').toBeGreaterThanOrEqual(43.5);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow, 'no horizontal page scroll').toBeLessThanOrEqual(1);
}

for (const size of SIZES) {
  test.describe(`social cold start at ${size.name}`, () => {
    test('an empty activity feed offers one way to play', async ({ page }) => {
      await openEmpty(page, size);
      await expect(page.getByText('No activity yet')).toBeVisible({ timeout: 15_000 });
      await expectReachable(page, 'Play vs Fritz', '.rh-sb-feed-state');
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/feed-${size.name}.png` });
    });

    test('an empty leaderboard says so and offers one way to play', async ({ page }) => {
      await openEmpty(page, size);
      await page.getByRole('button', { name: 'View Leaderboard' }).first().click();
      await expect(page.locator('[data-ui="leaderboard-empty"]')).toBeVisible({ timeout: 15_000 });
      await expect(page.getByText('No ranked players yet.')).toBeVisible();
      await expectReachable(page, 'Play vs Fritz', '[data-ui="leaderboard-empty"]');
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/leaderboard-${size.name}.png` });
    });
  });
}

test('the empty feed button opens Play vs Fritz setup', async ({ page }) => {
  await openEmpty(page, SIZES[0]);
  await page.locator('.rh-sb-feed-state').getByRole('button', { name: 'Play vs Fritz' }).click();
  await expect(page).toHaveURL(/\/solo\/fritz$/);
});
