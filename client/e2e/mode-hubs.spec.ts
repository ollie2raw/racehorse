import { test, expect } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.use({ hasTouch: true });
for (const route of ['/puzzle-rush', '/solo', '/multiplayer', '/social', '/learn', '/learn/how-to-play']) {
  for (const signedIn of [false, true]) {
    test(`landscape Home on ${route} (signed in ${signedIn})`, async ({ page }) => {
      test.setTimeout(90000);
      if (signedIn) await installMobileFixture(page, 'home/not-played');
      if (route === '/social') {
        await page.route('**/api/moderation/blocks', request => request.fulfill({ json: { ok: true, blockedUserIds: [] } }));
        await page.route('**/api/social/**', request => request.fulfill({ json: {
          ok: true, friends: [], leaderboard: [], rivals: [], self: null,
          feed: [{ id: 'f1', user_id: 'fixture-player', username: 'Sam', type: 'win',
            metadata: { score: 65, opponent_score: 42, mode: 'multiplayer' }, created_at: new Date().toISOString() }],
        } }));
      }
      for (const [width, height] of [[932, 430], [852, 393], [667, 375]]) {
        await page.setViewportSize({ width, height });
        await page.goto(route);
        await page.evaluate(inset => {
          const root = document.documentElement;
          root.classList.add('rh-native');
          root.style.setProperty('--rh-safe-left', inset + 'px');
          root.style.setProperty('--rh-safe-right', inset + 'px');
          root.style.setProperty('--rh-safe-bottom', inset ? '21px' : '0px');
        }, width === 667 ? 0 : 59);
        const home = page.locator('.rh-mode-home');
        await expect(home).toBeVisible({ timeout: 15000 });
        await expect(page.locator('.rh-global-nav')).toBeHidden();
        await page.evaluate(async () => {
          await document.fonts.ready;
          await Promise.all(document.getAnimations().filter(a => a.effect?.getComputedTiming().iterations !== Infinity).map(a => a.finished.catch(() => undefined)));
        });
        if (route === '/puzzle-rush') {
          // A session refresh can replace the lazy hero while its first image is decoding.
          await expect.poll(() => page.locator('.df-pvf-card-bg-img').evaluate(async node => {
            const img = node as HTMLImageElement;
            try { await img.decode(); } catch { return false; }
            return img.isConnected && img.naturalWidth > 0;
          })).toBe(true);
          await expect(page.locator('.df-pvf-overview-body > :first-child')).toHaveText(['Date', 'Personal best', 'Daily streak', 'Today']);
        }
        if (route === '/multiplayer') {
          const tabs = page.locator('.mp-topbar__seg');
          expect((await tabs.boundingBox())!.y).toBeLessThan((await home.boundingBox())!.y + 20);
          await expect(page.getByText('Connected to server.', { exact: true })).toBeHidden();
        }
        if (route === '/social') {
          await expect(page.getByText('Sam', { exact: true }).first()).toBeVisible();
          await expect(page.locator('.rh-sb-masthead .rh-sb-title')).toBeVisible();
          await expect(page.getByRole('tab', { name: 'Tournaments' })).toBeHidden();
        }
        const box = (await home.boundingBox())!;
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.x).toBeGreaterThanOrEqual(width === 667 ? 0 : 59);
        expect(box.y).toBeGreaterThanOrEqual(0);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(height);
        if (process.env.MODE_SHOTS) await page.screenshot({
          path: `${process.env.MODE_SHOTS}/${route.slice(1).replace('/', '-')}-${signedIn ? 'in' : 'out'}-${width}.png`,
          animations: 'disabled',
        });
        await home.tap();
        await expect(page.locator('.today-home')).toBeVisible({ timeout: 15000 });
      }
    });
  }
}
