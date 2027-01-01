/**
 * Signed-out Home explains the product and keeps a permanent way into the free guided match.
 * Sizes: 375x667 and 1280x800 (screenshots land in docs/polish-audit/fixes/home-funnel/), plus the short landscapes 667x375 and 844x390
 * where the entry must be reachable (the shell scrolls) and nothing may overflow sideways.
 */
import { expect, test } from '@playwright/test';

const SHOTS = '../docs/polish-audit/fixes/home-funnel';
const HERO = 'Competitive dominoes. Race Fritz to 60. Free, no account needed to play solo.';
const ENTRY = /New here\? Play the guided match/;
const SIZES = [
  { name: '375x667', w: 375, h: 667, shot: true },
  { name: '1280x800', w: 1280, h: 800, shot: true },
  { name: '667x375', w: 667, h: 375, shot: false },
  { name: '844x390', w: 844, h: 390, shot: false },
] as const;

test.beforeEach(async ({ page }) => {
  // Every test gets its own client address so a 10-run repeat never trips a per-address limit.
  const fakeIp = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${1 + Math.floor(Math.random() * 250)}`;
  await page.route('**/api/**', (route) => route.continue({ headers: { ...route.request().headers(), 'cf-connecting-ip': fakeIp } }));
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    // A returning visitor who already used or dismissed the first-game card: the entry must still be there.
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

for (const size of SIZES) {
  test(`signed out ${size.name}: hero line, permanent guided entry, no sideways overflow`, async ({ page }) => {
    await page.setViewportSize({ width: size.w, height: size.h });
    await page.goto('/');
    const entry = page.getByRole('button', { name: ENTRY });
    await expect(entry).toBeVisible({ timeout: 20_000 });
    await entry.scrollIntoViewIfNeeded();
    const box = await entry.boundingBox();
    expect(box && box.x >= 0 && box.x + box.width <= size.w).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    // Too short for the hero line in the smallest landscapes by design; everywhere else it is on screen.
    if (size.w !== 667) await expect(page.getByText(HERO)).toBeVisible();
    if (size.shot) await page.screenshot({ path: `${SHOTS}/signed-out-${size.name}.png` });
  });
}

test('the entry leaves Home for the guided match', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  const entry = page.getByRole('button', { name: ENTRY });
  await expect(entry).toBeVisible({ timeout: 20_000 });
  // On a loaded runner the first click can land before the button's handler is attached, or the guided chunk can take longer than 5 s: retry the click, then wait for Home to be left.
  await expect(async () => {
    if (await entry.count()) await entry.click({ timeout: 5_000 });
    await expect(entry).toHaveCount(0, { timeout: 5_000 });
  }).toPass({ timeout: 30_000 });
});

test('neither daily card asks a signed-out visitor to sign in; the header is the one Sign In and the streak strip is hidden', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  for (const name of [/^Puzzle Rush/, /^Daily Fritz/]) {
    const card = page.getByRole('region', { name });
    await expect(card.getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });
    await expect(card.getByRole('button', { name: /sign in/i })).toHaveCount(0);
  }
  await expect(page.locator('.streak-strip')).toHaveCount(0);
  await expect(page.getByText(/sign in to track your streak/i)).toHaveCount(0);
  await expect(page.getByRole('navigation', { name: 'Top navigation' }).getByRole('button', { name: /sign in/i })).toBeVisible();
});

test('tapping Play on a signed-out Puzzle Rush card reaches the guest start on the hub', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/');
  await page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ }).click({ timeout: 20_000 });
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play as guest/ })).toBeVisible({ timeout: 20_000 });
});
