/**
 * A quiet one-line footer (copyright left; Privacy, Terms, Support right) closes Home and the mode hubs.
 * Geometry: at 375x667, 667x375 and 844x390 the footer is reachable by scrolling the hub, sits inside the viewport
 * once scrolled to the end, does not overlap the bottom tab bar, and nothing overflows sideways.
 * It never wraps, down to 320px. Screenshots (375x667 and 1280x800) land in docs/polish-audit/fixes/about-footer/.
 */
import { expect, test, type Page } from '@playwright/test';

const SHOTS = '../docs/polish-audit/fixes/about-footer';
const COPYRIGHT = '© 2026 Racehorse';
const HUBS = [
  { name: 'home', route: '/' },
  { name: 'daily-fritz', route: '/daily-fritz', lockedDesktop: true },
  { name: 'puzzle-rush', route: '/puzzle-rush', lockedDesktop: true },
] as const;
const SIZES = [
  { name: '375x667', w: 375, h: 667, shot: true },
  { name: '1280x800', w: 1280, h: 800, shot: true },
  { name: '667x375', w: 667, h: 375, shot: false },
  { name: '844x390', w: 844, h: 390, shot: false },
  { name: '1440x900', w: 1440, h: 900, shot: false },
  { name: '320x568', w: 320, h: 568, shot: false },
] as const;

test.beforeEach(async ({ page }) => {
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

async function revealFooter(page: Page) {
  const footer = page.locator('footer.rh-site-footer');
  await expect(footer).toHaveCount(1, { timeout: 20_000 });
  await footer.scrollIntoViewIfNeeded();
  return footer;
}

for (const hub of HUBS) {
  for (const size of SIZES) {
    test(`${hub.name} ${size.name}: footer is reachable, inside the viewport and clear of the tab bar`, async ({ page }) => {
      await page.setViewportSize({ width: size.w, height: size.h });
      await page.goto(hub.route);
      if ('lockedDesktop' in hub && size.w >= 769 && size.h >= 600) {
        // A locked, non-scrolling desktop composition has no room for a footer; it must not clip the hub instead.
        const hidden = page.locator('footer.rh-site-footer');
        await expect(hidden).toBeHidden({ timeout: 20_000 });
        await expect(page.getByRole('button', { name: /View Leaderboard/i })).toBeInViewport();
        if (size.shot) await page.screenshot({ path: `${SHOTS}/${hub.name}-${size.name}.png` });
        return;
      }
      const footer = await revealFooter(page);
      await expect(footer.locator('.rh-site-footer__copyright')).toContainText(COPYRIGHT);
      await expect(footer).not.toContainText(/competitive dominoes|free to play/i);
      for (const name of ['Privacy', 'Terms', 'Support']) {
        await expect(footer.getByRole('link', { name })).toBeVisible();
      }
      const box = (await footer.boundingBox())!;
      // One line: copyright on the left, the three links on the right, all on one row, nothing wrapped or clipped.
      const row = await footer.evaluate((el) => {
        const r = (e: Element) => e.getBoundingClientRect();
        const copy = r(el.querySelector('.rh-site-footer__copyright')!);
        const links = Array.from(el.querySelectorAll('a')).map(r);
        const nav = r(el.querySelector('nav')!);
        const style = getComputedStyle(el);
        const lineHeight = parseFloat(getComputedStyle(el.querySelector('.rh-site-footer__copyright')!).lineHeight);
        const pad = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom) + parseFloat(style.borderTopWidth);
        return {
          copyCenter: copy.top + copy.height / 2,
          linkCenters: links.map((l) => l.top + l.height / 2),
          copyHeight: copy.height,
          lineHeight,
          copyClipped: (el.querySelector('.rh-site-footer__copyright') as HTMLElement).scrollWidth > (el.querySelector('.rh-site-footer__copyright') as HTMLElement).clientWidth + 1,
          copyRight: copy.right,
          navLeft: nav.left,
          navRight: nav.right,
          copyLeft: copy.left,
          footerHeight: el.getBoundingClientRect().height,
          pad,
          tallest: Math.max(copy.height, ...links.map((l) => l.height)),
        };
      });
      expect(row.copyClipped).toBe(false);
      expect(row.copyHeight).toBeLessThanOrEqual(row.lineHeight + 0.5);
      for (const c of row.linkCenters) expect(Math.abs(c - row.copyCenter)).toBeLessThanOrEqual(1);
      expect(row.footerHeight).toBeLessThanOrEqual(row.tallest + row.pad + 0.5);
      expect(row.copyRight).toBeLessThanOrEqual(row.navLeft + 0.5);
      expect(row.copyLeft).toBeLessThan(row.navLeft);
      expect(row.navRight).toBeLessThanOrEqual(size.w + 0.5);
      expect(box.y).toBeGreaterThanOrEqual(0);
      expect(box.y + box.height).toBeLessThanOrEqual(size.h + 0.5);
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(size.w + 0.5);
      // Nothing may paint over the footer: it starts at or below the end of the content before it.
      const gap = await footer.evaluate((el) => {
        const prev = el.previousElementSibling as HTMLElement | null;
        if (!prev) return 0;
        let bottom = prev.getBoundingClientRect().bottom;
        for (const d of prev.querySelectorAll('*')) bottom = Math.max(bottom, d.getBoundingClientRect().bottom);
        return el.getBoundingClientRect().top - bottom;
      });
      expect(gap).toBeGreaterThanOrEqual(-0.5);
      const tabs = page.locator('.rh-bottom-tab-bar').first();
      if (await tabs.count() && (await tabs.isVisible())) {
        const t = (await tabs.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(t.y + 0.5);
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
      if (size.shot) await page.screenshot({ path: `${SHOTS}/${hub.name}-${size.name}.png` });
    });
  }
}

test('Support link leaves the hub for the support page in the app', async ({ page }) => {
  // Home on a phone: its footer is always shown (the desktop Daily Fritz hub hides it by design, which made this test flaky).
  await page.setViewportSize({ width: 375, height: 667 });
  await page.goto('/');
  const footer = page.locator('footer.rh-site-footer');
  await expect(footer).toBeVisible({ timeout: 20_000 });
  await footer.getByRole('link', { name: 'Support' }).click();
  await expect(page).toHaveURL(/\/support$/);
});
