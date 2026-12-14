import { expect, test, type Page } from '@playwright/test';

/**
 * First-game contextual hints (bot/view/hud/BotMatchFirstGameHints.tsx). Real Play vs Fritz match: the opening hint shows on the
 * pre-game draw, is a non-blocking role=status strip that stays clear of the hand and HUD rail, and does not show again in a second
 * game on the same device. No server data is needed beyond what the existing Fritz specs use.
 */
test.describe.configure({ retries: process.env.CI ? 2 : 1 });

const VIEWPORTS = [
  { name: '390x844', width: 390, height: 844, native: false },
  { name: '320x640', width: 320, height: 640, native: false },
  { name: '844x390 native', width: 844, height: 390, native: true },
  { name: '667x375 native', width: 667, height: 375, native: true },
] as const;

async function startRookieMatch(page: Page) {
  await page.goto('/');
  await page.getByText(/^(Single Player|Solo)$/).filter({ visible: true }).first().click();
  await page.getByText('Play vs Fritz', { exact: false }).filter({ visible: true }).first().click();
  await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
  const start = page.getByText('Start Match', { exact: false }).first();
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
}

const hint = (page: Page) => page.locator('[data-ui="first-game-hint"]');

for (const vp of VIEWPORTS) {
  test(`opening hint at ${vp.name}: shown once, non-blocking, clear of hand and HUD`, async ({ page }) => {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await page.addInitScript(() => { try { window.localStorage.setItem('rh_first_regular_game_v1', 'offered'); } catch { /* ignore */ } });
    if (vp.native) {
      await page.addInitScript(() => {
        const add = () => { const el = document.documentElement; if (el && !el.classList.contains('rh-native')) el.classList.add('rh-native'); };
        add();
        new MutationObserver(add).observe(document, { childList: true, subtree: true });
      });
    }
    await startRookieMatch(page);

    const strip = hint(page);
    await expect(strip).toBeVisible({ timeout: 15_000 });
    await expect(strip).toContainText('the bigger one plays first');
    await expect(page.getByRole('status').filter({ has: strip })).toHaveCount(1);
    expect(await strip.evaluate((el) => getComputedStyle(el).pointerEvents)).toBe('none');

    const box = (await strip.boundingBox())!;
    const viewport = page.viewportSize()!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 0.5);
    const close = page.getByRole('button', { name: 'Dismiss hint' });
    const closeBox = (await close.boundingBox())!;
    // 44 CSS px; the board stage can be scaled a hair below 1 on small phones, so allow 1px of measured slack.
    expect(closeBox.width).toBeGreaterThanOrEqual(43);
    expect(closeBox.height).toBeGreaterThanOrEqual(43);

    for (const selector of ['.hand-area', '.rh-hud-rail .bot-hud-left-cluster', '.rh-hud-rail .bot-hud-right-cluster']) {
      const other = await page.locator(selector).first().boundingBox().catch(() => null);
      if (!other) continue;
      const overlaps = box.x < other.x + other.width && box.x + box.width > other.x
        && box.y < other.y + other.height && box.y + box.height > other.y;
      expect(overlaps, `hint overlaps ${selector}`).toBe(false);
    }

    // It never takes a tap: the pre-game draw stays pickable through it.
    const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
    if (await pickable.isVisible().catch(() => false)) {
      await pickable.click({ timeout: 5_000, force: true });
    }

    // The tap above landed outside the strip, so the strip is gone (tap-anywhere dismissal).
    await expect(strip).toHaveCount(0);
  });
}

test('a veteran (no first-game flag) never sees a hint', async ({ page }) => {
  await page.setViewportSize({ width: 844, height: 390 });
  await startRookieMatch(page);
  await page.waitForTimeout(2_500);
  await expect(hint(page)).toHaveCount(0);
});

test('the opening hint does not show again in a second game', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => { try { window.localStorage.setItem('rh_first_regular_game_v1', 'offered'); } catch { /* ignore */ } });
  await startRookieMatch(page);
  await expect(hint(page)).toBeVisible({ timeout: 15_000 });
  const seen = await page.evaluate(() => window.localStorage.getItem('rh_first_game_hints_v1'));
  expect(JSON.parse(seen!).seen).toContain('opening');

  await startRookieMatch(page); // full reload: a second game on the same device
  await page.waitForTimeout(2_000);
  await expect(hint(page)).toHaveCount(0);
});
