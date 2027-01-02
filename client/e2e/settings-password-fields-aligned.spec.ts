/**
 * Settings, signed in, native landscape: the two password inputs stack in one column (same left edge, same width, never overlapping), and the
 * username field is wide enough to read the name in it.
 */
import { expect, test } from '@playwright/test';

const SIZES = [{ w: 667, h: 375, s: 0 }, { w: 844, h: 390, s: 47 }, { w: 932, h: 430, s: 59 }] as const;

for (const z of SIZES) {
  test(`the password inputs stack cleanly and the username is readable at ${z.w}x${z.h}`, async ({ page }) => {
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
    expect(Math.abs(a!.x - b!.x), 'same left edge').toBeLessThanOrEqual(1);
    expect(Math.abs(a!.width - b!.width), 'same width').toBeLessThanOrEqual(1);
    expect(b!.y, 'Confirm sits below New password').toBeGreaterThanOrEqual(a!.y + a!.height);
    const name = page.getByRole('textbox', { name: 'Username' });
    await expect(name).toHaveValue('racehorse_qa');
    expect(await name.evaluate((el: HTMLInputElement) => el.scrollWidth - el.clientWidth), 'username cut').toBeLessThanOrEqual(0);
  });
}
