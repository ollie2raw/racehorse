/**
 * Truthful Home, signed out (run with VITE_ENABLE_GUEST_PLAY=false: production's value is unknown, so a signed-out visitor
 * must be served correctly when guest play is off).
 *
 * Covers: the Home streak strip never tells a signed-out visitor to "Start your streak" or shows a zeroed week, and the
 * Puzzle Rush card leads to a Puzzle Rush hub whose primary action opens the real auth modal (no dead 401 text).
 *
 * NOT covered here: the signed-in "completed" Puzzle Rush state (needs server data; vitest only), and the Journey home
 * card (JourneyHomeEntryCard is not mounted on Home, so no browser path reaches it; vitest only).
 */
import { expect, test } from '@playwright/test';

test.describe('a signed-out visitor, guest play off', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
    // No server here: every API call is refused the way the real one refuses an unauthenticated request.
    await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
      route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
  });

  test('Home does not tell them to "Start your streak" or show a zeroed week (the strip is not rendered when signed out)', async ({ page }) => {
    await page.goto('/');
    // Home variant A (owner ruling 2026-12-24): the header is the one sign-in ask, so a signed-out visitor gets no streak strip at all.
    // Wait for Home itself to settle (the cards render), then the strip must be absent and no streak or zeroed-week copy anywhere.
    await expect(page.getByRole('region', { name: /^Puzzle Rush/ })).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('region', { name: 'Daily streak status' })).toHaveCount(0);
    await expect(page.locator('.streak-strip')).toHaveCount(0);
    await expect(page.getByText(/start your streak/i)).toHaveCount(0);
    await expect(page.getByText('/ 7 Days')).toHaveCount(0);
  });

  test('the Home Puzzle Rush card leads to a hub that offers "Sign in to play", which opens the auth modal', async ({ page }) => {
    await page.goto('/');
    const card = page.getByRole('region', { name: /^Puzzle Rush/ });
    await card.getByRole('button', { name: /Sign in to play|Play|Continue|View Results/ }).click();

    const cta = page.getByRole('button', { name: /sign in to play/i });
    await expect(cta).toBeVisible({ timeout: 20_000 });
    // Never the dead red 401 text.
    await expect(page.getByText('Sign in to continue.')).toHaveCount(0);

    await cta.click();
    await expect(page.getByRole('dialog', { name: /sign in|create account/i })).toBeVisible();
  });

  test('the nav Sign In on the Puzzle Rush hub opens the auth modal', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /Sign in to play|Play|Continue|View Results/ }).click();
    await expect(page.getByRole('button', { name: /sign in to play/i })).toBeVisible({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await expect(page.getByRole('dialog', { name: /sign in|create account/i })).toBeVisible();
  });
});
