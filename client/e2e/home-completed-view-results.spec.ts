/**
 * Home, signed in, Daily Fritz completed: the "View Results" control on the Daily Fritz card, in the native landscape shell
 * (`rh-native` is added after load, as the app does once Capacitor reports a native platform). Coverage for the tightest
 * landscape sizes: the control must be a usable target (see MIN_TARGET), entirely on screen, what a finger reaches at its centre, with its
 * label unclipped, inside its card and clear of the streak strip and the mode bar. Boxes and hit-testing, not pixels.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

test.describe.configure({ timeout: 90_000 });

const SIZES = [
  { width: 667, height: 375 }, // iPhone SE / 8, the tightest supported landscape
  { width: 812, height: 375 }, // iPhone 13 mini
  { width: 844, height: 390 }, // iPhone 14 / 15
  { width: 874, height: 402 }, // iPhone 16 Pro / 17 Pro
  { width: 932, height: 430 }, // iPhone 15 Plus / 16 Plus
  { width: 956, height: 440 }, // iPhone 17 Pro Max
] as const;

// The native landscape daily-card action is a full 44pt target (--touch-min), the Apple guideline.
const MIN_TARGET = { width: 44, height: 44 } as const;

async function openCompletedNativeHome(page: Page, firstGameCard: 'as-fixture' | 'dismissed') {
  await installMobileFixture(page, 'home/completed');
  if (firstGameCard === 'dismissed') {
    await page.addInitScript(() => {
      try {
        window.localStorage.setItem('rh_first_game_card_done_v1', '1');
        window.localStorage.setItem('rh_welcome_step_done_v1:e2e-mobile-user', '1');
      } catch { /* storage blocked */ }
    });
  }
  await page.goto('/');
  await waitForMobileVisualStability(page);
  await expect(page.locator('.daily-fritz-card-container')).toContainText('View Results', { timeout: 15_000 });
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => {
    const root = document.documentElement;
    root.classList.add('rh-native');
    root.style.setProperty('--rh-safe-bottom', '21px');
    root.style.setProperty('--rh-safe-left', '59px');
    root.style.setProperty('--rh-safe-right', '59px');
  });
  await expect(page.locator('html.rh-native')).toHaveCount(1);
}

for (const size of SIZES) {
  for (const state of ['as-fixture', 'dismissed'] as const) {
    test.describe(`${size.width}x${size.height}, first-game card ${state}`, () => {
      test.use({ viewport: size, hasTouch: true });

      test('the completed Daily Fritz View Results control is reachable and unclipped', async ({ page }) => {
        await openCompletedNativeHome(page, state);
        const card = page.locator('.daily-fritz-card-container');
        const control = card.getByRole('button', { name: /view results/i });
        await expect(control).toBeVisible();
        await control.scrollIntoViewIfNeeded();

        const b = await control.boundingBox();
        expect(b, 'control has a box').not.toBeNull();
        expect(b!.width, 'control width').toBeGreaterThanOrEqual(MIN_TARGET.width);
        expect(b!.height, 'control height').toBeGreaterThanOrEqual(MIN_TARGET.height);
        expect(b!.x, 'inside viewport (left)').toBeGreaterThanOrEqual(0);
        expect(b!.y, 'inside viewport (top)').toBeGreaterThanOrEqual(0);
        expect(b!.x + b!.width, 'inside viewport (right)').toBeLessThanOrEqual(size.width);
        expect(b!.y + b!.height, 'inside viewport (bottom)').toBeLessThanOrEqual(size.height);

        // What a finger reaches at the centre, and at the four corners pulled in by 4px, is the control itself.
        const hits = await control.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const points = [
            [r.left + r.width / 2, r.top + r.height / 2],
            [r.left + 4, r.top + 4], [r.right - 4, r.top + 4], [r.left + 4, r.bottom - 4], [r.right - 4, r.bottom - 4],
          ];
          return points.map(([x, y]) => { const hit = document.elementFromPoint(x, y); return Boolean(hit && el.contains(hit)); });
        });
        expect(hits, 'centre and corners hit the control, not an overlapping element').toEqual([true, true, true, true, true]);

        // Text not clipped: the button and every element inside it fit their own box.
        const clipped = await control.evaluate((el) => [el, ...Array.from(el.querySelectorAll('*'))]
          .filter((n) => (n as HTMLElement).scrollWidth > (n as HTMLElement).clientWidth + 1)
          .map((n) => (n as HTMLElement).tagName));
        expect(clipped, 'no element in the control overflows horizontally').toEqual([]);
        const label = control.getByText('View Results');
        const lb = await label.boundingBox();
        expect(lb, 'label has a box').not.toBeNull();
        expect(lb!.x, 'label inside control (left)').toBeGreaterThanOrEqual(b!.x - 1);
        expect(lb!.x + lb!.width, 'label inside control (right)').toBeLessThanOrEqual(b!.x + b!.width + 1);

        // Placement: inside its card, above the streak strip (when shown) and above the mode bar.
        const c = await card.boundingBox();
        expect(c, 'card has a box').not.toBeNull();
        expect(b!.y, 'control inside its card (top)').toBeGreaterThanOrEqual(c!.y - 1);
        expect(b!.y + b!.height, 'control inside its card (bottom)').toBeLessThanOrEqual(c!.y + c!.height + 1);
        const tabs = await page.locator('.home-mode-tabs').boundingBox();
        expect(tabs, 'mode bar has a box').not.toBeNull();
        expect(b!.y + b!.height, 'control above the mode bar').toBeLessThanOrEqual(tabs!.y + 1);
        const strip = page.locator('.streak-strip');
        if (await strip.isVisible()) {
          const s = await strip.boundingBox();
          expect(b!.y + b!.height, 'control above the streak strip').toBeLessThanOrEqual(s!.y + 1);
        }
      });
    });
  }
}
