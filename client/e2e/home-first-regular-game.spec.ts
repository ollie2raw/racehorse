/**
 * Home follow-up card after Guided Match (device flag rh_first_regular_game_v1). Offered: the card shows, its CTA is a
 * 44px+ reachable target, and tapping it enters a regular Play vs Fritz match (pre-game draw / hand, no coach chrome).
 * Done: no first-game card of either kind.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

test.describe.configure({ timeout: 90_000 });

const VIEWPORTS = [
  { width: 844, height: 390 },
  { width: 390, height: 844 },
] as const;

async function openHome(page: Page, state: 'offered' | 'done') {
  await installMobileFixture(page, 'home/not-played');
  // The shared fixture is a returning player (3-day streak, a week of dailies). A brand-new player has none of that.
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
  await page.addInitScript((s) => {
    try { window.localStorage.setItem('rh_first_regular_game_v1', s); } catch { /* storage blocked */ }
  }, state);
  await page.goto('/');
  await waitForMobileVisualStability(page);
}

const regularCard = (page: Page) => page.getByRole('region', { name: 'Ready for a real game' });

for (const vp of VIEWPORTS) {
  test.describe(`${vp.width}x${vp.height}`, () => {
    test.use({ viewport: vp });

    test('offered: card copy, reachable 44px CTA, and Play Fritz enters a regular match', async ({ page }) => {
      await openHome(page, 'offered');
      const card = regularCard(page);
      await card.scrollIntoViewIfNeeded();
      await expect(card).toContainText('Ready for a real game?');
      await expect(card).toContainText('Same Fritz you just beat. One tap, no setup.');
      const cta = card.getByRole('button', { name: 'Play Fritz' });
      await cta.scrollIntoViewIfNeeded();
      const box = await cta.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(44);
      expect(box!.y).toBeGreaterThanOrEqual(0);
      expect(box!.y + box!.height).toBeLessThanOrEqual(vp.height + 1);
      await expect(page.getByRole('button', { name: /Play a guided match/i })).toHaveCount(0);

      await cta.click();
      const regularSurface = page.locator('.pre-game-draw-board__tile-slot, .wl-hand-area, .hand-area').first();
      await expect(regularSurface).toBeVisible({ timeout: 30_000 });
      await expect(page.locator('.coach-panel')).toHaveCount(0);
      await expect(page.getByRole('heading', { name: "Today's Race" })).toHaveCount(0);
    });

    test('done: no first-game card of either kind', async ({ page }) => {
      await openHome(page, 'done');
      await expect(page.getByRole('heading', { name: "Today's Race" })).toBeVisible();
      await expect(regularCard(page)).toHaveCount(0);
      await expect(page.getByRole('region', { name: 'New to Racehorse' })).toHaveCount(0);
    });
  });
}
