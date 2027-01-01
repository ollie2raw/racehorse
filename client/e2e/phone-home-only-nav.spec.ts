/**
 * Owner ruling 2027-01-01: in the phone app every screen except Home shows one way out at the top, "← Home", and no navigation tabs.
 * Page titles are white; the mode's colour belongs to the accent, not the title.
 */
import { expect, test } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.describe.configure({ timeout: 60_000 });

const SCREENS = [
  '/solo', '/solo/fritz', '/solo/ghost', '/daily-fritz', '/daily-fritz/leaderboard', '/puzzle-rush', '/multiplayer', '/multiplayer/private',
  '/social', '/friends', '/stats', '/rating-history', '/games', '/settings', '/learn', '/learn/how-to-play', '/privacy', '/terms', '/support',
];

for (const path of SCREENS) {
  test(`${path}: only the Home control at the top`, async ({ page }) => {
    await page.setViewportSize({ width: 932, height: 430 });
    await installMobileFixture(page, 'solo/populated');
    await page.addInitScript(() => {
      window.localStorage.setItem('hasSeenWelcome', '1');
      const mark = () => document.documentElement?.classList.add('rh-native');
      mark();
      new MutationObserver(mark).observe(document, { childList: true });
    });
    await page.goto(path);
    // The page's own content is in (each screen is a lazy chunk), so its final header is too.
    await expect(page.locator('.rh-presentation-content').getByRole('heading').first()).toBeVisible({ timeout: 30_000 });
    const home = page.locator('.rh-mode-home, .rh-nav-brand').filter({ visible: true });
    await expect(home).toHaveCount(1, { timeout: 30_000 });
    await expect(home).toContainText('Home');
    // Polled: the page eases in, so the first box can be a frame short of its final size.
    await expect.poll(async () => {
      const box = await home.boundingBox();
      return Boolean(box && box.height >= 44 && box.x >= 0 && box.y < 24);
    }, { message: 'a 44px target at the top left' }).toBe(true);
    await expect(page.locator('.rh-nav-tab, .rh-bottom-tab').filter({ visible: true })).toHaveCount(0);

    await home.click();
    await expect(page.locator('.today-home')).toBeVisible({ timeout: 30_000 });
  });
}

for (const [path, title] of [['/solo', 'Single Player'], ['/solo/ghost', 'Ghost Mode'], ['/learn', 'Learn']] as const) {
  test(`${path}: the page title is white, not the mode colour`, async ({ page }) => {
    await page.setViewportSize({ width: 932, height: 430 });
    await page.goto(path);
    const heading = page.getByRole('heading', { name: title, exact: true }).first();
    await expect(heading).toBeVisible({ timeout: 30_000 });
    const channels = (await heading.evaluate((el) => getComputedStyle(el).color)).match(/[\d.]+/g)!.slice(0, 3).map(Number);
    expect(Math.min(...channels)).toBeGreaterThanOrEqual(225);
    expect(Math.max(...channels) - Math.min(...channels)).toBeLessThanOrEqual(16);
  });
}
