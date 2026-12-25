/**
 * Home fits the viewport. At desktop (1280x800, 1440x900) and landscape (844x390, 667x375) Home is one screen: the page
 * does not scroll vertically, the Home content region does not scroll internally, every card sits inside the viewport,
 * nothing overflows sideways and no card overlaps the nav. Checked signed out, signed in, and signed in as a brand-new account
 * with the welcome card shown (route-mocked fixture; the welcome card is dismissed in the plain signed-in case).
 * Portrait phones are measured and reported, not asserted: they may scroll when the content truly exceeds the screen.
 * Screenshots (after-*.png, or before-*.png with HOME_FIT_SHOT_PREFIX=before) land in docs/polish-audit/fixes/home-fit-viewport/.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

const SHOTS = process.env.HOME_FIT_SHOT_DIR ?? '../docs/polish-audit/fixes/home-fit-viewport';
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

type Mode = 'signed-out' | 'signed-out-first-game' | 'signed-in' | 'signed-in-welcome';
const FIXTURE_USER = 'e2e-mobile-user';

// A brand-new account: nothing played, empty week, no streak, so Home's isNewPlayer is true and the welcome card is offered.
const EMPTY_WEEK = {
  ok: true, today: '2026-09-25', weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false,
  week: ['21', '22', '23', '24', '25', '26', '27'].map((d, i) => ({
    dateKey: `2026-09-${d}`, label: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
    fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: d === '25', isFuture: i > 4,
  })),
};

async function openHome(page: Page, mode: Mode, size: { w: number; h: number }) {
  if (!mode.startsWith('signed-out')) await installMobileFixture(page, 'home/not-played');
  if (mode === 'signed-in-welcome') {
    await page.route((url) => url.pathname === '/api/home/daily-summary', (route) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(EMPTY_WEEK) }));
  } else if (mode === 'signed-in') {
    // The welcome card, dismissed for this account.
    await page.addInitScript((id) => window.localStorage.setItem(`rh_welcome_step_done_v1:${id}`, '1'), FIXTURE_USER);
  }
  // A new device: the first-game card is still on offer (the other modes have it dismissed, so signed out shows the quiet entry).
  if (mode === 'signed-out-first-game') await page.addInitScript(() => window.localStorage.removeItem('rh_first_game_card_done_v1'));
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto('/');
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ })).toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('region', { name: /^Daily Fritz/ })).toBeVisible();
  // Measure the settled layout: the webfonts re-flow the text (and the first paint on a cold dev server uses fallback fonts).
  await page.evaluate(() => document.fonts.ready);
  if (!mode.startsWith('signed-out')) await waitForMobileVisualStability(page);
  if (mode === 'signed-in-welcome') await expect(page.getByRole('region', { name: 'Welcome to Racehorse' })).toBeVisible();
  else if (mode === 'signed-out-first-game') await expect(page.getByRole('region', { name: 'New to Racehorse' })).toBeVisible();
  else await expect(page.locator('.rh-first-game')).toHaveCount(0);
  if (mode === 'signed-out') await expect(page.locator('.rh-guided-entry')).toBeVisible();
  // Signed out has no stability harness: wait until two consecutive measurements agree (webfonts and the auth bootstrap re-flow it).
  if (mode === 'signed-out' || mode === 'signed-out-first-game') {
    let last = '';
    await expect.poll(async () => {
      const now = JSON.stringify(await page.evaluate(() => ({ s: document.documentElement.scrollHeight, m: document.querySelector('.today-home .home-main')?.scrollHeight, f: document.querySelectorAll('footer.rh-site-footer').length })));
      const same = now === last;
      last = now;
      return same;
    }, { timeout: 10_000, intervals: [150, 250, 400] }).toBe(true);
  }
}

async function measure(page: Page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rect = (el: Element) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right }; };
    const main = document.querySelector('.today-home .home-main') as HTMLElement;
    const nav = document.querySelector('.rh-global-nav') as HTMLElement;
    const navBox = rect(nav);
    const cards = Array.from(document.querySelectorAll('.today-home .home-daily-grid > section, .today-home .home-mode-tabs, .today-home .streak-strip, .today-home .rh-first-game, .today-home .rh-guided-entry'))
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
    // The guided entry / first-game line is one slim line directly under the hero subtitle, with 44px targets.
    const line = document.querySelector('.today-home .rh-first-game, .today-home .rh-guided-entry') as HTMLElement | null;
    const sub = document.querySelector('.today-home .home-subtitle') as HTMLElement | null;
    const subVisible = !!sub && sub.offsetParent !== null;
    const lineBox = line ? rect(line) : null;
    const slim = line && lineBox ? {
      height: lineBox.bottom - lineBox.top,
      gapBelowSubtitle: subVisible ? lineBox.top - sub!.getBoundingClientRect().bottom : null,
      gapBelowHeading: lineBox.top - (document.querySelector('.today-home .home-heading') as HTMLElement).getBoundingClientRect().bottom,
      glass: line.classList.contains('rh-glass-card'),
      targets: Array.from(line.querySelectorAll('button')).filter((b) => (b as HTMLElement).offsetParent !== null && !b.classList.contains('rh-first-game__howto--inline')).map((b) => ({ name: (b.textContent ?? '').trim().slice(0, 24), h: b.getBoundingClientRect().height, left: b.getBoundingClientRect().left, right: b.getBoundingClientRect().right, top: b.getBoundingClientRect().top, bottom: b.getBoundingClientRect().bottom })),
      textLines: Array.from(line.querySelectorAll('p')).map((p) => Math.round(p.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight))),
    } : null;
    const doc = document.documentElement;
    return {
      vw, vh,
      slim,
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

for (const mode of ['signed-out', 'signed-out-first-game', 'signed-in', 'signed-in-welcome'] as const) {
  for (const size of FIT_SIZES) {
    test(`${mode} Home fits ${size.w}x${size.h} with no scroll, clipping or overlap`, async ({ page }) => {
      await openHome(page, mode, size);
      const m = await measure(page);
      // Signed in (welcome card shown or not), Home is one screen with no footer strip; signed out it keeps the one-line legal footer.
      await expect(page.locator('footer.rh-site-footer')).toHaveCount(mode.startsWith('signed-out') ? 1 : 0);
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
      // The guided / first-game entry is a slim neon line, not a card: one row tall, hugging the hero, 44px targets, all on screen.
      if (m.slim) {
        expect(m.slim.glass, 'the entry is not a glass card').toBe(false);
        expect(m.slim.height, 'entry line height').toBeLessThanOrEqual(64);
        expect(m.slim.gapBelowHeading, 'entry sits directly under the hero').toBeLessThanOrEqual(24);
        if (m.slim.gapBelowSubtitle != null) expect(m.slim.gapBelowSubtitle, 'entry sits directly under the subtitle').toBeLessThanOrEqual(24);
        expect(m.slim.targets.length).toBeGreaterThan(0);
        for (const t of m.slim.targets) {
          expect(t.h, `${t.name} target height`).toBeGreaterThanOrEqual(44);
          expect(t.left, `${t.name} on screen`).toBeGreaterThanOrEqual(0);
          expect(t.right, `${t.name} on screen`).toBeLessThanOrEqual(m.vw + 0.5);
          expect(t.bottom, `${t.name} on screen`).toBeLessThanOrEqual(m.vh + 0.5);
        }
      } else {
        expect(mode === 'signed-out' || mode === 'signed-out-first-game' || mode === 'signed-in-welcome', 'the entry is rendered').toBe(false);
      }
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
    // Settings' own section is headed "Legal and support" (the footer's navigation of that name is not rendered on Settings).
    const legal = page.locator('section', { has: page.getByRole('heading', { name: 'Legal and support' }) });
    await expect(legal).toBeVisible();
    for (const name of [/Privacy Policy/, /Terms of Use/, /Support/]) {
      const link = legal.getByRole('link', { name });
      await link.scrollIntoViewIfNeeded();
      await expect(link).toBeVisible();
    }
    await legal.getByRole('link', { name: /Privacy Policy/ }).click();
    await expect(page).toHaveURL(/\/privacy$/);
  });
}
