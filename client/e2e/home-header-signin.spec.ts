/**
 * Home header, signed out: "Sign In" is visible text beside the account arrow at phone, small-phone and landscape sizes, as a 44px target
 * that fits next to the brand with no sideways overflow. The accessible name stays "Sign in".
 */
import { expect, test } from '@playwright/test';

const SIZES = [[390, 844], [320, 568], [667, 375]] as const;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
  await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
});

for (const [w, h] of SIZES) {
  test(`signed-out header at ${w}x${h} shows Sign In text, fits, and keeps its name`, async ({ page }) => {
    await page.setViewportSize({ width: w, height: h });
    await page.goto('/');
    const nav = page.getByRole('navigation', { name: 'Top navigation' });
    const trigger = nav.getByRole('button', { name: 'Sign in', exact: true });
    await expect(trigger).toBeVisible({ timeout: 20_000 });
    await expect(trigger.getByText('Sign In', { exact: true })).toBeVisible();
    const m = await page.evaluate(() => {
      const t = document.querySelector('.rh-nav-account-trigger--signin') as HTMLElement;
      const label = t.querySelector('.rh-nav-account-name') as HTMLElement;
      const brand = document.querySelector('.rh-nav-brand') as HTMLElement;
      const tb = t.getBoundingClientRect();
      const lb = label.getBoundingClientRect();
      return {
        w: tb.width, h: tb.height, left: tb.left, right: tb.right, labelRight: lb.right, labelClipped: label.scrollWidth > label.clientWidth + 1,
        brandRight: brand.getBoundingClientRect().right, vw: window.innerWidth,
        hOverflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(m.h, 'target height').toBeGreaterThanOrEqual(44);
    expect(m.right, 'inside the viewport').toBeLessThanOrEqual(m.vw);
    expect(m.labelRight, 'label inside the button').toBeLessThanOrEqual(m.right + 0.5);
    expect(m.labelClipped, 'label not clipped').toBe(false);
    expect(m.brandRight, 'brand and button do not overlap').toBeLessThanOrEqual(m.left + 0.5);
    expect(m.hOverflow, 'no sideways overflow').toBeLessThanOrEqual(1);
  });
}
