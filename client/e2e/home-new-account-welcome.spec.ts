/**
 * New-account welcome card on Home: a first sign-in with no activity sees ONE card with ONE primary step; Not now (or the
 * step) is remembered per account, so it never comes back after a reload. The mobile fixture supplies a signed-in
 * player; the daily summary is overridden to an empty week (a brand-new account).
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

test.describe.configure({ timeout: 90_000 });

async function openHome(page: Page, ip: string) {
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': ip } }));
  await installMobileFixture(page, 'home/not-played');
  await page.route((url) => url.pathname === '/api/home/daily-summary', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true, today: '2026-09-25', weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false,
        week: ['21', '22', '23', '24', '25', '26', '27'].map((d, i) => ({
          dateKey: `2026-09-${d}`, label: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: d === '25', isFuture: i > 4,
        })),
      }),
    }));
  await page.goto('/');
  await waitForMobileVisualStability(page);
}

const welcome = (page: Page) => page.getByRole('region', { name: 'Welcome to Racehorse' });

for (const vp of [{ width: 375, height: 667 }, { width: 844, height: 390 }] as const) {
  test(`${vp.width}x${vp.height}: one card, one primary step, Not now sticks across reload`, async ({ page }) => {
    await page.setViewportSize(vp);
    await openHome(page, `10.77.${vp.width % 250}.${(vp.height % 250) + 1}`);
    const card = welcome(page);
    await expect(card).toBeVisible();
    // One primary step, "Not now", and (portrait only) the quiet "or read How to Play first" link, which is hidden on short landscapes.
    await expect(card.getByRole('button', { name: 'Not now' })).toBeVisible();
    await expect(card.locator('.rh-btn--tier-rookie')).toHaveCount(1);
    await expect(card.getByRole('button')).toHaveCount(vp.height > vp.width ? 3 : 2);
    await expect(card.getByRole('button', { name: 'Play your guided first match' })).toBeVisible();
    await expect(page.getByRole('region', { name: 'New to Racehorse' })).toHaveCount(0);
    await card.getByRole('button', { name: 'Not now' }).click();
    await expect(card).toHaveCount(0);
    await page.reload();
    await waitForMobileVisualStability(page);
    await expect(welcome(page)).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'New to Racehorse' })).toHaveCount(0);
  });
}
