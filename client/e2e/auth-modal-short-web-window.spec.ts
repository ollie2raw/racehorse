/**
 * The sign-in dialog on a short web window (a phone held sideways in a browser, a small desktop window; not the native app, which has its own layout).
 * The card used to be taller than the window and clipped with no way to scroll: the title, the close button and the Sign in button were out of reach.
 * Now the card never exceeds the window and scrolls inside itself, so every control can be reached.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [
  { width: 844, height: 390 },
  { width: 667, height: 375 },
] as const;

async function openSignIn(page: Page) {
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
  await page.goto('/daily-fritz');
  await page.getByRole('button', { name: /sign in/i }).first().click();
  await expect(page.getByRole('dialog', { name: /sign in/i })).toBeVisible();
}

for (const size of SIZES) {
  test.describe(`sign-in dialog at ${size.width}x${size.height} (web)`, () => {
    test.use({ viewport: size });

    test('the card fits the window and every control can be scrolled into view', async ({ page }) => {
      await openSignIn(page);
      const card = page.locator('.auth-modal-card');
      const box = await card.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.y, 'card top is on screen').toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height, 'card bottom is on screen').toBeLessThanOrEqual(size.height + 1);

      // The scroll must happen inside the card, not on the page behind it.
      const dialog = page.getByRole('dialog', { name: /sign in/i });
      const metrics = await card.evaluate((el) => ({ over: el.scrollHeight > el.clientHeight, pageY: window.scrollY }));
      expect(metrics.over, 'the card is taller than its box, so it must scroll inside').toBe(true);

      for (const target of [
        dialog.getByRole('button', { name: 'Close authentication modal' }),
        dialog.locator('button.auth-modal-submit[type="submit"]'),
        dialog.getByRole('button', { name: /Create one/ }),
      ]) {
        await target.scrollIntoViewIfNeeded();
        const b = await target.boundingBox();
        expect(b).not.toBeNull();
        expect(b!.y).toBeGreaterThanOrEqual(0);
        expect(b!.y + b!.height).toBeLessThanOrEqual(size.height + 1);
      }
      expect(await card.evaluate((el) => el.scrollTop), 'the card itself scrolled').toBeGreaterThan(0);
      expect(await page.evaluate(() => window.scrollY), 'the page behind did not scroll').toBe(metrics.pageY);
    });
  });
}
