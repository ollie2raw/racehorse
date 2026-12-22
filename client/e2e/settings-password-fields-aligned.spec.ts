/**
 * Settings, signed in, native landscape: "Confirm new password" wraps to two lines in its half-width column, which used to push its input
 * lower than the "New password" input beside it (11 px at 667x375). The two inputs must start on the same line, and the label stays whole.
 */
import { expect, test } from '@playwright/test';

const SIZES = [{ w: 667, h: 375, s: 0 }, { w: 844, h: 390, s: 47 }, { w: 932, h: 430, s: 59 }] as const;

for (const z of SIZES) {
  test(`the two password inputs sit on one line at ${z.w}x${z.h}`, async ({ page }) => {
    await page.setViewportSize({ width: z.w, height: z.h });
    await page.addInitScript((safe) => {
      try {
        localStorage.setItem('hasSeenWelcome', '1');
        localStorage.setItem('racehorse_e2e_user_id', 'settings-align-user');
        localStorage.setItem('racehorse_e2e_bearer', 'e2e-daily-fritz');
        localStorage.setItem('racehorse_mobile_visual_identity_v1', JSON.stringify({ userId: 'settings-align-user', username: 'racehorse_qa', rating: 1428, friends: [] }));
      } catch { /* storage blocked */ }
      (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (m: { callbackId?: string; pluginId?: string; methodName?: string }) => {
        setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: m.callbackId, pluginId: m.pluginId, methodName: m.methodName, save: false, success: true, data: {} }), 0);
      } } } };
      const apply = () => {
        const r = document.documentElement;
        if (!r) return false;
        r.classList.add('rh-native');
        r.style.setProperty('--rh-safe-left', `${safe}px`);
        r.style.setProperty('--rh-safe-right', `${safe}px`);
        return true;
      };
      if (!apply()) new MutationObserver((_m, o) => { if (apply()) o.disconnect(); }).observe(document, { childList: true });
    }, z.s);
    await page.goto('/settings');
    const confirm = page.getByLabel('Confirm new password');
    await expect(confirm).toBeVisible({ timeout: 20_000 });
    const [a, b] = await Promise.all([page.getByLabel('New password', { exact: true }).boundingBox(), confirm.boundingBox()]);
    expect(a && b, 'both inputs render').toBeTruthy();
    expect(Math.abs(a!.y - b!.y), `New password input top ${a!.y}, Confirm input top ${b!.y}`).toBeLessThanOrEqual(1);
  });
}
