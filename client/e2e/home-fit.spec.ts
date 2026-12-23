/**
 * Home fits the viewport. At desktop (1280x800, 1440x900) and landscape (844x390, 667x375) Home is one screen: the page
 * does not scroll vertically, the Home content region does not scroll internally, every card sits inside the viewport,
 * nothing overflows sideways and no card overlaps the nav. Checked signed out and signed in (route-mocked fixture).
 * Portrait phones are measured and reported, not asserted: they may scroll when the content truly exceeds the screen.
 * Screenshots (after-*.png, or before-*.png with HOME_FIT_SHOT_PREFIX=before) land in docs/polish-audit/fixes/home-fit-viewport/.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

const SHOTS = '../docs/polish-audit/fixes/home-fit-viewport';
const PREFIX = process.env.HOME_FIT_SHOT_PREFIX ?? 'after';
const SHOOT = process.env.HOME_FIT_SHOTS === '1';

const FIT_SIZES = [
  { w: 1280, h: 800 },
  { w: 1440, h: 900 },
  { w: 844, h: 390 },
  { w: 667, h: 375 },
] as const;
const PORTRAIT_SIZES = [
  { w: 375, h: 667 },
  { w: 390, h: 844 },
  { w: 320, h: 568 },
] as const;

test.beforeEach(async ({ page }) => {
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

async function openHome(page: Page, mode: 'signed-out' | 'signed-in', size: { w: number; h: number }) {
  if (mode === 'signed-in') await installMobileFixture(page, 'home/not-played');
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto('/');
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('region', { name: /^Daily Fritz/ })).toBeVisible();
  // Measure the settled layout: the webfonts re-flow the text (and the first paint on a cold dev server uses fallback fonts).
  await page.evaluate(() => document.fonts.ready);
  if (mode === 'signed-in') await waitForMobileVisualStability(page);
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const main = document.querySelector('.today-home .home-main') as HTMLElement;
    const nav = document.querySelector('.rh-global-nav') as HTMLElement;
    const navBox = rect(nav);
    const cards = Array.from(document.querySelectorAll('.today-home .home-daily-grid > section, .today-home .home-mode-tabs, .today-home .streak-strip, .today-home .rh-first-game'))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ name: el.className.toString().split(' ')[0], ...rect(el) }));
    const buttons = Array.from(document.querySelectorAll('.today-home .home-card-action, .today-home .home-mode-tabs button'))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .map((el) => ({ name: (el.textContent ?? '').trim().slice(0, 20), ...rect(el) }));
    const clipped = buttons.length ? Array.from(document.querySelectorAll('.today-home .home-card-action'))
      .filter((el) => (el as HTMLElement).offsetParent !== null)
      .filter((el) => { const b = el.getBoundingClientRect(); const c = el.closest('section')!.getBoundingClientRect(); return b.bottom > c.bottom + 0.5 || b.top < c.top - 0.5; })
      .map((el) => (el.textContent ?? '').trim().slice(0, 20)) : [];
    const label = document.querySelector('.today-home .streak-strip .streak-label');
    const days = document.querySelector('.today-home .streak-strip .streak-days');
    let stripOverlap = false;
    if (label && days) {
      const range = document.createRange();
      range.selectNodeContents(label);
      stripOverlap = range.getBoundingClientRect().right > days.getBoundingClientRect().left + 0.5;
    }
    const doc = document.documentElement;
    return {
      vw, vh,
      docScroll: doc.scrollHeight - vh,
      mainScroll: main.scrollHeight - main.clientHeight,
      hOverflow: Math.max(doc.scrollWidth, document.body.scrollWidth) - vw,
      mainHOverflow: main.scrollWidth - main.clientWidth,
      clipped,
      stripOverlap,
      outside: cards.filter((c) => c.top < -0.5 || c.left < -0.5 || c.bottom > vh + 0.5 || c.right > vw + 0.5).map((c) => c.name),
      buttonsOutside: buttons.filter((c) => c.top < navBox.bottom - 0.5 || c.bottom > vh + 0.5).map((c) => c.name),
      overlapNav: cards.filter((c) => c.top < navBox.bottom - 0.5).map((c) => c.name),
      cardGapOverlap: cards.some((a, i) => cards.some((b, j) => j > i && a.top < b.bottom - 0.5 && b.top < a.bottom - 0.5 && a.left < b.right - 0.5 && b.left < a.right - 0.5)),
    };
  });
}

for (const mode of ['signed-out', 'signed-in'] as const) {
  for (const size of FIT_SIZES) {
    test(`${mode} Home fits ${size.w}x${size.h} with no scroll, clipping or overlap`, async ({ page }) => {
      await openHome(page, mode, size);
      const m = await measure(page);
      // Signed in, Home is one screen with no footer strip; signed out it keeps the one-line legal footer.
      await expect(page.locator('footer.rh-site-footer')).toHaveCount(mode === 'signed-out' ? 1 : 0);
      if (SHOOT) await page.screenshot({ path: `${SHOTS}/${PREFIX}-${mode}-${size.w}x${size.h}.png` });
      expect(m.docScroll, 'page scroll').toBeLessThanOrEqual(1);
      expect(m.mainScroll, 'Home content region scroll').toBeLessThanOrEqual(1);
      expect(m.hOverflow, 'horizontal page overflow').toBeLessThanOrEqual(1);
      expect(m.mainHOverflow, 'horizontal Home overflow').toBeLessThanOrEqual(1);
      expect(m.outside, 'blocks outside the viewport').toEqual([]);
      expect(m.buttonsOutside, 'buttons clipped or under the nav').toEqual([]);
      expect(m.stripOverlap, 'streak label runs under the day dots').toBe(false);
      expect(m.clipped, 'Play buttons cut off by their card').toEqual([]);
      expect(m.overlapNav, 'blocks overlapping the nav').toEqual([]);
      expect(m.cardGapOverlap, 'blocks overlapping each other').toBe(false);
    });
  }

  for (const size of PORTRAIT_SIZES) {
    test(`${mode} Home at portrait ${size.w}x${size.h}: no sideways overflow, every block reachable`, async ({ page }) => {
      await openHome(page, mode, size);
      const m = await measure(page);
      console.log(`home-fit portrait ${mode} ${size.w}x${size.h}: page scroll ${m.docScroll}px, content scroll ${m.mainScroll}px`);
      expect(m.hOverflow).toBeLessThanOrEqual(1);
      expect(m.mainHOverflow).toBeLessThanOrEqual(1);
      expect(m.overlapNav).toEqual([]);
      const main = page.locator('.today-home .home-main');
      await main.evaluate((el) => { el.scrollTop = el.scrollHeight; });
      const last = main.locator(':scope > *:visible').last();
      await expect(last).toBeInViewport();
    });
  }
}

// Signed-in Home has no footer, so the legal pages must stay one short path away (docs/LAUNCH_V1.md 2c): the account menu's
// Settings opens the "Legal and support" list with Privacy, Terms and Support, on desktop and in landscape.
for (const size of [{ w: 1280, h: 800 }, { w: 667, h: 375 }] as const) {
  test(`signed-in ${size.w}x${size.h}: Privacy, Terms and Support are reachable via account menu, Settings`, async ({ page }) => {
    await openHome(page, 'signed-in', size);
    await page.getByRole('button', { name: 'Account menu' }).click();
    await page.getByRole('menuitem', { name: 'Settings' }).click();
    const legal = page.getByRole('navigation', { name: 'Legal and support' }).or(page.locator('.rh-settings-legal-list'));
    for (const name of [/Privacy Policy/, /Terms of Use/, /Support/]) {
      const link = page.getByRole('link', { name }).first();
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeVisible();
    }
    await expect(legal.first()).toBeAttached();
    await page.getByRole('link', { name: /Privacy Policy/ }).first().click();
    await expect(page).toHaveURL(/\/privacy$/);
  });
}
