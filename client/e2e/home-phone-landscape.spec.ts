import { test, expect, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

async function installNativeBridge(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
      setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
    } } } };
  });
}

for (const native of [true, false]) {
  for (const signedIn of [false, true]) {
    const label = `${native ? 'ios' : 'web'}-${signedIn ? 'in' : 'out'}`;
    test(`Home landscape ${label}`, async ({ page }) => {
      test.setTimeout(90_000);
      if (native) await installNativeBridge(page);
      if (signedIn) await installMobileFixture(page, 'home/not-played');
      await page.addInitScript(() => {
        localStorage.setItem('hasSeenWelcome', '1');
        localStorage.setItem('rh_first_game_card_done_v1', '1');
        localStorage.setItem('rh_welcome_step_done_v1:e2e-mobile-user', '1');
      });
      await page.setViewportSize({ width: 932, height: 430 });
      await page.goto('/');
      await expect(page.locator(signedIn ? '.streak-strip' : '.rh-guided-entry')).toBeVisible({ timeout: 20000 });
      for (const [width, height] of [[932, 430], [852, 393], [667, 375]]) {
        await page.setViewportSize({ width, height });
        if (native) await page.evaluate((notch) => {
          const root = document.documentElement;
          root.classList.add('rh-native');
          root.style.setProperty('--rh-safe-bottom', notch ? '21px' : '0px');
          root.style.setProperty('--rh-safe-left', notch ? '59px' : '0px');
          root.style.setProperty('--rh-safe-right', notch ? '59px' : '0px');
        }, width > 667);
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        });
        const cards = page.locator('.home-daily-grid > section');
        await expect(cards).toHaveCount(2);
        const boxes = await cards.evaluateAll(nodes => nodes.map(card => {
          const c = card.getBoundingClientRect();
          const b = card.querySelector('.home-card-action')!.getBoundingClientRect();
          const a = card.querySelector('.home-card-art')!.getBoundingClientRect();
          return { width: c.width, height: c.height, clearance: a.left - b.right, bottom: c.bottom - b.bottom };
        }));
        if (process.env.HOME_LANDSCAPE_SHOTS) await page.screenshot({
          path: `${process.env.HOME_LANDSCAPE_SHOTS}/${label}-${width}x${height}.png`, animations: 'disabled',
        });
        expect(boxes[0].width).toBeCloseTo(boxes[1].width, 0);
        for (const card of boxes) {
          if (native) expect(card.height).toBeLessThanOrEqual(card.width / 2);
          expect(card.clearance).toBeGreaterThanOrEqual(0);
          expect(card.bottom).toBeGreaterThan(0);
        }
        await expect(page.locator('.home-card-art--puzzle')).toHaveCSS('background-size', 'cover');
        const tabs = page.locator(native ? '.home-mode-tabs button' : '.rh-bottom-tab');
        await expect(tabs).toHaveCount(native ? 4 : 5);
        expect(await tabs.evaluateAll(nodes => nodes.filter(n => !n.classList.contains('is-active'))
          .every(n => getComputedStyle(n, '::after').boxShadow === 'none'))).toBe(true);
      }
    });
  }
}
