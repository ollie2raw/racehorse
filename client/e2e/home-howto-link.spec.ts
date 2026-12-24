/**
 * Home offers "or read How to Play first" beside the guided entry (the first-game card for a new device, and the permanent
 * signed-out entry). It is a real 44pt target that stays on screen, opens the How to Play screen, and Back returns to Home.
 * Sizes: phone portrait, the short landscapes, desktop, and the iOS shell (`.rh-native`).
 */
import { expect, test, type Page } from '@playwright/test';

const LINK = 'or read How to Play first';
const SIZES = [
  { w: 375, h: 667 },
  { w: 320, h: 568 },
  { w: 667, h: 375 },
  { w: 844, h: 390 },
  { w: 1280, h: 800 },
] as const;

test.beforeEach(async ({ page }) => {
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
});

const isShortLandscape = (size: { w: number; h: number }) => size.w > size.h && size.h <= 430;

async function openHome(page: Page, entry: 'card' | 'entry', size: { w: number; h: number }, native: boolean) {
  await page.addInitScript((mode) => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    // The card is on offer for a new device; the permanent entry shows once the card is done.
    if (mode === 'entry') window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  }, entry);
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto('/');
  const link = page.getByRole('button', { name: LINK });
  // On a short landscape the link is hidden by design (no room for a third target beside the primary button).
  if (isShortLandscape(size)) await expect(page.locator('.rh-first-game, .rh-guided-entry').first()).toBeVisible({ timeout: 20_000 });
  else await expect(link).toBeVisible({ timeout: 20_000 });
  await page.evaluate(() => document.fonts.ready);
  if (native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  // Measure the settled layout: wait until two consecutive readings agree (webfonts and the auth bootstrap re-flow Home).
  let last = '';
  await expect.poll(async () => {
    const now = JSON.stringify(await page.evaluate(() => ({ s: document.documentElement.scrollHeight, m: document.querySelector('.today-home .home-main')?.scrollHeight, l: document.querySelector('.rh-first-game, .rh-guided-entry')?.getBoundingClientRect().height })));
    const same = now === last;
    last = now;
    return same;
  }, { timeout: 10_000, intervals: [150, 250, 400] }).toBe(true);
  return link;
}

for (const entry of ['card', 'entry'] as const) {
  for (const native of [false, true]) {
    for (const size of SIZES) {
      test(`${entry}${native ? ' (iOS shell)' : ''} ${size.w}x${size.h}: the link is a reachable 44pt target and Home still fits`, async ({ page }) => {
        const link = await openHome(page, entry, size, native);
        const line = page.locator('.rh-first-game, .rh-guided-entry').first();
        if (size.w >= 600) {
          // One screen: nothing scrolls, and the line stays slim.
          const m = await page.evaluate(() => ({
            doc: document.documentElement.scrollHeight - window.innerHeight,
            main: (document.querySelector('.today-home .home-main') as HTMLElement).scrollHeight - (document.querySelector('.today-home .home-main') as HTMLElement).clientHeight,
          }));
          if (!native) {
            expect(m.doc, 'page scroll').toBeLessThanOrEqual(1);
            expect(m.main, 'Home content scroll').toBeLessThanOrEqual(1);
          }
          expect((await line.boundingBox())!.height, 'entry line height').toBeLessThanOrEqual(native ? 110 : 64);
        }
        if (isShortLandscape(size)) {
          await expect(link, 'hidden on a short landscape').toBeHidden();
          return;
        }
        await link.scrollIntoViewIfNeeded();
        const box = (await link.boundingBox())!;
        expect(box.height, 'target height').toBeGreaterThanOrEqual(44);
        expect(box.x, 'left edge').toBeGreaterThanOrEqual(0);
        expect(box.x + box.width, 'right edge').toBeLessThanOrEqual(size.w + 0.5);
        expect(box.y + box.height, 'bottom edge').toBeLessThanOrEqual(size.h + 0.5);
        expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'no sideways overflow').toBe(true);
        const reaches = await link.evaluate((el) => {
          const r = el.getBoundingClientRect();
          const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
          return Boolean(hit && el.contains(hit));
        });
        expect(reaches, 'a tap at the centre reaches the link').toBe(true);
      });
    }
  }
}

test('the link opens How to Play and the browser Back returns to Home', async ({ page }) => {
  const link = await openHome(page, 'card', { w: 390, h: 844 }, false);
  await link.click();
  await expect(page).toHaveURL(/\/learn\/how-to-play$/);
  await expect(page.getByText('What Racehorse is')).toBeVisible({ timeout: 20_000 });
  await page.goBack();
  await expect(page).not.toHaveURL(/how-to-play/);
  await expect(page.getByRole('button', { name: LINK })).toBeVisible({ timeout: 20_000 });
});
