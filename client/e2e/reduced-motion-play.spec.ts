import { expect, test } from '@playwright/test';

/**
 * With prefers-reduced-motion: reduce, a hand still plays: tiles are placed and Fritz answers, while the
 * JS-driven flourishes (tile flight clone, contact ring, flying draw tile) never appear.
 */
test('reduced motion: the game proceeds and no JS-driven tile motion is created', async ({ page }) => {
  test.setTimeout(150_000);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const seen = new Set<string>();
    (window as unknown as { __seen: Set<string> }).__seen = seen;
    const tick = () => {
      for (const sel of ['.tile-flight-clone', '.tile-contact-ring', '.flying-tile-overlay']) {
        if (document.querySelector(sel)) seen.add(sel);
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('/');
  await page.getByText(/^(Single Player|Solo)$/).filter({ visible: true }).first().click();
  await page.getByText('Play vs Fritz', { exact: false }).filter({ visible: true }).first().click();
  await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
  await page.getByText('Start Match', { exact: false }).first().click();
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  await expect(async () => {
    if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 3000, force: true }).catch(() => {});
    expect(await page.locator('.hand-row .domino-tile').count()).toBeGreaterThan(0);
  }).toPass({ timeout: 60_000 });
  const tile = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  const zone = page.locator('.placement-zone.active').first();
  const boneyard = page.locator('.boneyard-pill:not(.locked)').first();
  const boardTiles = page.locator('.board-canvas .domino-tile');
  // Play until at least 4 tiles are on the board (own placements plus Fritz's replies).
  const deadline = Date.now() + 120_000;
  while (Date.now() < deadline && (await boardTiles.count()) < 4) {
    if (await tile.isVisible().catch(() => false)) {
      await tile.click({ force: true, timeout: 4000 }).catch(() => {});
      if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) await zone.click({ force: true, timeout: 4000 }).catch(() => {});
    } else if (await boneyard.isVisible().catch(() => false)) {
      await boneyard.click({ force: true, timeout: 4000 }).catch(() => {});
    }
    await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => r())));
  }
  expect(await boardTiles.count()).toBeGreaterThanOrEqual(4);
  const seen = await page.evaluate(() => [...(window as unknown as { __seen: Set<string> }).__seen]);
  expect(seen).toEqual([]);
});
