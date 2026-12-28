/**
 * About and FAQ lives on the Support page (no new route). Reachable from the footer's Support link; the page scrolls, and
 * at 375x667 and 667x375 every answer is reachable, inside the width, and nothing overflows sideways.
 * Screenshots land in docs/polish-audit/fixes/about-faq/.
 */
import { expect, test } from '@playwright/test';

const SHOTS = '../docs/polish-audit/fixes/about-faq';
const QUESTIONS = ['What is Racehorse?', 'Is it free? Is there any gambling?', 'How does Daily Fritz work?', 'How does Puzzle Rush work?', 'Where do I get help?'];

test.beforeEach(async ({ page }) => {
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

for (const size of [{ name: '375x667', w: 375, h: 667 }, { name: '667x375', w: 667, h: 375 }]) {
  test(`support ${size.name}: every FAQ answer is reachable and fits the width`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto('/support');
    for (const q of QUESTIONS) {
      const heading = page.getByRole('heading', { level: 2, name: q });
      await heading.scrollIntoViewIfNeeded();
      await expect(heading).toBeInViewport();
      const box = (await heading.locator('xpath=..').boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.w + 0.5);
    }
    await expect(page.getByText('midnight Pacific')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await page.getByRole('heading', { level: 2, name: 'What is Racehorse?' }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: `${SHOTS}/support-${size.name}.png` });
  });
}

test('the footer Support link reaches the FAQ', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/daily-fritz');
  const footer = page.locator('footer.rh-site-footer');
  await footer.scrollIntoViewIfNeeded();
  await footer.getByRole('link', { name: 'Support' }).click();
  await expect(page).toHaveURL(/\/support$/);
  await expect(page.getByRole('heading', { level: 2, name: 'How does Puzzle Rush work?' })).toBeAttached();
});
// gate proof: harmless comment
