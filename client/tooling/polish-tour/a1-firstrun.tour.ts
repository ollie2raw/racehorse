import { test } from '@playwright/test';
import { only, open, prepare, settle, shot, visibleText, note } from './lib';

/** First run: welcome modal, Home for a brand-new player, and the guided game start to finish. */
for (const vp of only()) {
  test(`A1 first run and guided game ${vp.id}`, async ({ page }) => {
    await prepare(page, vp, { firstRun: true });
    await page.goto('/');
    await settle(page, 1500);
    await shot(page, vp, 'a01-first-run-welcome');
    await note('copy', { screen: 'welcome', vp: vp.id, text: await visibleText(page) });
    // dismiss the welcome modal with its first button
    const dialogBtn = page.locator('[role="dialog"] button, .rh-modal button, .welcome-modal button').first();
    if (await dialogBtn.isVisible().catch(() => false)) await dialogBtn.click().catch(() => {});
    await settle(page, 900);
    await shot(page, vp, 'a02-home-first-run');
    await note('copy', { screen: 'home-first-run', vp: vp.id, text: await visibleText(page) });

    const guided = page.getByRole('button', { name: /play a guided match/i }).first();
    if (!(await guided.isVisible().catch(() => false))) {
      await note('missing', { vp: vp.id, what: 'Play a guided match button not visible on first-run Home' });
      return;
    }
    await guided.click();
    await settle(page, 1500);
    await shot(page, vp, 'a03-guided-start');
    const zone = page.locator('.placement-zone.active').first();
    const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
    const boneyard = page.locator('[class*="boneyard"]').first();
    let shots = 0;
    for (let tick = 0; tick < 120 && shots < 6; tick += 1) {
      if (await page.getByText(/victory|you won|well played|lesson complete/i).first().isVisible().catch(() => false)) {
        await settle(page, 800);
        await shot(page, vp, `a0${4 + shots}-guided-end`);
        break;
      }
      if (await playable.isVisible().catch(() => false)) {
        await playable.click({ force: true, timeout: 3000 }).catch(() => {});
        if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) await zone.click({ force: true, timeout: 3000 }).catch(() => {});
      } else if (await boneyard.isVisible().catch(() => false)) {
        await boneyard.click({ force: true, timeout: 2000 }).catch(() => {});
      }
      await page.waitForTimeout(1100);
      if (tick % 8 === 4) {
        await shot(page, vp, `a0${4 + shots}-guided-mid`);
        await note('copy', { screen: `guided-${tick}`, vp: vp.id, text: await visibleText(page) });
        shots += 1;
      }
    }
  });
}
