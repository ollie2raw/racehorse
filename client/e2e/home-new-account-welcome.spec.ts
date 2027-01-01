// A brand-new signed-in account goes directly to the empty streak strip.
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
  test(`${vp.width}x${vp.height}: streak replaces guest actions on first login and reload`, async ({ page }) => {
    await page.setViewportSize(vp);
    await openHome(page, `10.77.${vp.width % 250}.${(vp.height % 250) + 1}`);
    for (const visit of ['initial', 'reload']) {
      if (visit === 'reload') {
        await page.reload();
        await waitForMobileVisualStability(page);
      }
      await expect(page.getByRole('region', { name: 'Daily streak status' })).toBeVisible();
      await expect(welcome(page)).toHaveCount(0);
      await expect(page.locator('.rh-guided-entry, .rh-first-game')).toHaveCount(0);
    }
  });
}
