/**
 * Native landscape Home with the first-game card (guided invite for a brand-new player). The iOS shell is a fixed,
 * non-scrolling screen: the daily cards are the flexible row and shrink to fit. The first-game card used to keep its tall
 * phone-portrait stack there, so on a short screen it crushed the daily cards to slivers and the streak strip overlapped them.
 * Measured on boxes and hit-testing (not pixels), at the two landscape sizes iPhones report, with the card visible and dismissed.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

test.describe.configure({ timeout: 90_000 });

const SIZES = [
  { width: 667, height: 375 }, // iPhone SE / 8, the tightest supported landscape
  { width: 736, height: 414 }, // iPhone 8 Plus
  { width: 812, height: 375 }, // iPhone X / 11 Pro / 12 mini
  { width: 844, height: 390 }, // iPhone 14 / 15
  { width: 874, height: 402 }, // iPhone 16 / 17 / 18 Pro (the simulator size)
  { width: 932, height: 430 }, // iPhone 14 / 15 Pro Max
] as const;

type CardState = 'visible' | 'regular' | 'dismissed';

async function openNativeHome(page: Page, firstGameCard: CardState) {
  await installMobileFixture(page, 'home/not-played');
  // A brand-new player: no streak, no week of dailies (the shared fixture is a returning player).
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
  await page.addInitScript((state) => {
    try {
      if (state === 'dismissed') window.localStorage.setItem('rh_first_game_card_done_v1', '1');
      // The follow-up card after Guided Match shares the strip layout.
      if (state === 'regular') window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
    } catch { /* storage blocked */ }
  }, firstGameCard);
  await page.goto('/');
  await waitForMobileVisualStability(page);
  // The native shell class is set after load (as the app does once Capacitor reports a native platform).
  // Landscape safe areas on a notched iPhone: home indicator below, camera cutout at the sides.
  await page.locator('.home-shell').waitFor();
  await page.evaluate(() => document.fonts.ready); // real fonts re-flow Home; inject the footer only once they have loaded
  await page.evaluate(() => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    root.style.setProperty('--rh-safe-bottom', '21px');
    root.style.setProperty('--rh-safe-left', '59px');
    root.style.setProperty('--rh-safe-right', '59px');
  });
  await expect(async () => {
    await page.evaluate(() => {
      // Home renders its legal footer only when Capacitor reports a native platform, which a browser never does:
      // add the same element (same classes and content) so its height is part of the measured layout.
      const shell = document.querySelector('.home-shell');
      if (shell && !shell.querySelector('.home-legal-footer')) {
        const footer = document.createElement('footer');
        footer.className = 'rh-site-footer home-legal-footer';
        footer.innerHTML = '<span class="rh-site-footer__copyright">© 2026 Racehorse Dominoes</span><nav aria-label="Legal"><a href="/privacy">Privacy</a> · <a href="/terms">Terms</a> · <a href="/support">Support</a></nav>';
        shell.appendChild(footer);
      }
    });
    await expect(page.locator('.home-legal-footer')).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 10_000 });
}

type Box = { x: number; y: number; width: number; height: number };
const box = async (loc: ReturnType<Page['locator']>): Promise<Box> => {
  const b = await loc.first().boundingBox();
  expect(b, 'element has a box').not.toBeNull();
  return b!;
};

for (const size of SIZES) {
  for (const state of ['visible', 'regular', 'dismissed'] as const) {
    test.describe(`${size.width}x${size.height}, first-game card ${state}`, () => {
      test.use({ viewport: size, hasTouch: true });

      test('the daily cards keep their size, nothing overlaps, and every Play button is reachable', async ({ page }) => {
        await openNativeHome(page, state);
        const card = page.getByRole('region', { name: state === 'regular' ? 'Ready for a real game' : 'New to Racehorse' });
        if (state !== 'dismissed') await expect(card).toBeVisible();
        else await expect(card).toHaveCount(0);

        const sections = page.locator('.home-daily-grid > section');
        await expect(sections).toHaveCount(2);
        // The streak strip is hidden while the first-game card shows (a new player has no streak); then the mode bar is the floor.
        const stripLoc = page.locator('.streak-strip');
        if (state !== 'dismissed') await expect(stripLoc).toBeHidden();
        else await expect(stripLoc).toBeVisible();
        const strip = state === 'dismissed' ? await box(stripLoc) : null;
        const tabs = await box(page.locator('.home-mode-tabs'));
        const gridTop = (await box(page.locator('.home-daily-grid'))).y;

        for (let i = 0; i < 2; i += 1) {
          const section = sections.nth(i);
          const s = await box(section);
          // A daily card must hold its title and its Play button (40px) with padding: never a sliver (title + 40px button + padding is about 100).
          expect(s.height, `daily card ${i + 1} height`).toBeGreaterThanOrEqual(100);
          expect(s.y + s.height, `daily card ${i + 1} ends above the streak strip`).toBeLessThanOrEqual((strip ? strip.y : tabs.y) + 1);
          const title = await box(section.locator('h2'));
          const play = section.locator('.home-card-action');
          const p = await box(play);
          for (const [label, b] of [['title', title], ['Play button', p]] as const) {
            expect(b.y, `${label} of card ${i + 1} inside its card (top)`).toBeGreaterThanOrEqual(s.y - 1);
            expect(b.y + b.height, `${label} of card ${i + 1} inside its card (bottom)`).toBeLessThanOrEqual(s.y + s.height + 1);
            expect(b.y + b.height, `${label} of card ${i + 1} on screen`).toBeLessThanOrEqual(size.height);
          }
          // Hit-testing: the Play button is what a finger reaches at its centre, not another element.
          const reaches = await play.first().evaluate((el) => {
            const r = el.getBoundingClientRect();
            const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            return Boolean(hit && el.contains(hit));
          });
          expect(reaches, `Play button of card ${i + 1} is what a tap reaches`).toBe(true);
        }

        if (strip) expect(strip.y + strip.height, 'streak strip ends above the mode bar').toBeLessThanOrEqual(tabs.y + 1);
        expect(tabs.y + tabs.height, 'mode bar on screen').toBeLessThanOrEqual(size.height);

        if (state !== 'dismissed') {
          const c = await box(card);
          expect(c.y + c.height, 'first-game card ends above the daily cards').toBeLessThanOrEqual(gridTop + 1);
          expect(c.height, 'first-game card is compact in landscape').toBeLessThanOrEqual(110);
          const cta = await box(card.getByRole('button', { name: state === 'regular' ? 'Play Fritz' : 'Play a guided game' }));
          expect(cta.height, 'CTA height').toBeGreaterThanOrEqual(44);
          expect(cta.y + cta.height, 'CTA on screen').toBeLessThanOrEqual(size.height);
          const notNow = await box(card.getByRole('button', { name: 'Not now' }));
          expect(notNow.height, '"Not now" is a full 44pt target').toBeGreaterThanOrEqual(44);
          expect(notNow.y + notNow.height, '"Not now" on screen').toBeLessThanOrEqual(size.height);
        }
      });
    });
  }
}
