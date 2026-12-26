/**
 * Installed-app Home, short landscape: the Puzzle Rush art must not sit under the Play button. The full-scene cover crop put the vertical
 * stack and a tile behind it; the art now uses the tighter crop in a box that starts where the button ends. Opened in the installed-app shell
 * (webkit bridge stub + rh-native), signed out, no fixtures.
 */
import { expect, test } from '@playwright/test';

const SIZES = [[956, 440, 59], [844, 390, 47], [667, 375, 0]] as const;

for (const [w, h, safe] of SIZES) {
  test(`native ${w}x${h}: puzzle art starts at or after the Play button's right edge`, async ({ page }) => {
    await page.addInitScript((inset) => {
      window.localStorage.setItem('hasSeenWelcome', '1');
      window.localStorage.setItem('rh_first_game_card_done_v1', '1');
      (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
        setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
      } } } };
      const apply = () => {
        const root = document.documentElement;
        if (!root) return false;
        root.classList.add('rh-native');
        root.style.setProperty('--rh-safe-left', `${inset}px`);
        root.style.setProperty('--rh-safe-right', `${inset}px`);
        return true;
      };
      if (!apply()) new MutationObserver((_m, obs) => { if (apply()) obs.disconnect(); }).observe(document, { childList: true });
    }, safe);
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });
    const m = await page.evaluate(() => {
      const card = document.querySelector('.daily-puzzle-card-container') as HTMLElement;
      const art = card.querySelector('.home-card-art--puzzle') as HTMLElement;
      const btn = card.querySelector('.home-card-action') as HTMLElement;
      const cs = getComputedStyle(art);
      return { artLeft: art.getBoundingClientRect().left, btnRight: btn.getBoundingClientRect().right, image: cs.backgroundImage, size: cs.backgroundSize };
    });
    expect(m.image).toContain('homefinalpuzzle-crop');
    expect(m.size).toBe('100%'); // computed value of `100% auto`: the whole crop is in the box
    expect(m.artLeft, 'art box starts at or after the Play button right edge').toBeGreaterThanOrEqual(m.btnRight - 1);
  });
}
