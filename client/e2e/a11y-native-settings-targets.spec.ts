/**
 * Accessibility pass follow-up (docs/audits/accessibility-pass-2026-12-23.md rows 6 and 13).
 *  - Settings, signed in, installed-app landscape: Sound, Fast Fritz, Save username, Update password, Change email and Delete account
 *    must be at least 44px tall (they were 28px under `.rh-native`).
 *  - How to Play and Play vs Fritz setup each expose exactly one `main` landmark.
 * `.rh-native` is set AFTER goto, as the other native specs do.
 */
import { expect, test, type Page } from '@playwright/test';

const SIZES = [{ w: 667, h: 375 }, { w: 844, h: 390 }, { w: 956, h: 440 }] as const;

async function seedSignedIn(page: Page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('hasSeenWelcome', '1');
      localStorage.setItem('racehorse_e2e_user_id', 'a11y-targets-user');
      localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
      localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'a11y-targets-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
    } catch { /* storage blocked */ }
  });
}

for (const z of SIZES) {
  test(`Settings controls are at least 44px tall in native landscape at ${z.w}x${z.h}`, async ({ page }) => {
    await page.setViewportSize({ width: z.w, height: z.h });
    await seedSignedIn(page);
    await page.goto('/settings');
    await page.evaluate(() => document.documentElement.classList.add('rh-native'));
    await expect(page.getByRole('switch', { name: 'Sound' })).toBeVisible({ timeout: 20_000 });
    const names = [
      page.getByRole('switch', { name: 'Sound' }),
      page.getByRole('switch', { name: 'Fast Fritz' }),
      page.getByRole('button', { name: 'Save username' }),
      page.getByRole('button', { name: 'Update password' }),
      page.getByRole('button', { name: 'Change email' }),
      page.getByRole('button', { name: 'Delete account' }),
    ];
    const heights: Record<string, number> = {};
    for (const loc of names) {
      await loc.scrollIntoViewIfNeeded();
      const box = await loc.boundingBox();
      heights[await loc.innerText().then((t) => t || 'switch')] = box?.height ?? 0;
      expect(box, 'control renders').toBeTruthy();
      expect(box!.height, `${JSON.stringify(heights)}`).toBeGreaterThanOrEqual(43.5);
    }
    // The scroll region still reaches the last control.
    const last = page.getByRole('button', { name: 'Delete account' });
    const lb = await last.boundingBox();
    expect(lb!.y + lb!.height, 'Delete account is inside the viewport after scrolling').toBeLessThanOrEqual(z.h + 0.5);
  });
}

test('How to Play has exactly one main landmark', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => { try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ } });
  await page.goto('/learn/how-to-play');
  await page.locator('.learn-academy__path-node').first().waitFor({ state: 'visible' });
  await expect(page.getByRole('main')).toHaveCount(1);
});

test('Play vs Fritz setup has exactly one main landmark', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await page.addInitScript(() => { try { localStorage.setItem('hasSeenWelcome', '1'); } catch { /* storage blocked */ } });
  await page.goto('/solo/fritz');
  await page.locator('.pvf-tier-name').first().waitFor({ state: 'visible' });
  await expect(page.getByRole('main')).toHaveCount(1);
});
