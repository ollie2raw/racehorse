import { test } from '@playwright/test';
import { only, prepare, settle, shot, note, have, visibleText } from './lib';

/** The guided game, advanced step by step with its own "Play move" / continue buttons, every 12th step captured. */
for (const vp of only()) {
  test(`A3 guided game ${vp.id}`, async ({ page }) => {
    test.setTimeout(8 * 60_000);
    await prepare(page, vp, { firstRun: true });
    await page.goto('/');
    await settle(page, 1500);
    await page.getByRole('button', { name: /play a guided match/i }).first().click();
    await settle(page, 1500);
    let captured = 0; let last = '';
    for (let step = 0; step < 230 && captured < 8; step += 1) {
      const text = await visibleText(page);
      const moveNo = /MOVE\s+(\d+)\s*\/\s*(\d+)/i.exec(text)?.[1] ?? '';
      if (/victory|you won|you win|game over|well played/i.test(text) && !/MOVE\s+\d+\s*\/\s*\d+/i.test(text)) {
        await settle(page, 700);
        if (!have(vp, `g-99-end`)) await shot(page, vp, `g-99-end`);
        await note('copy', { screen: 'guided end', vp: vp.id, text });
        break;
      }
      const wantShot = [1, 6, 14, 24, 40, 58, 70].includes(Number(moveNo)) && moveNo !== last;
      if (wantShot) { last = moveNo; captured += 1; if (!have(vp, `g-${String(captured).padStart(2, '0')}-move-${moveNo}`)) await shot(page, vp, `g-${String(captured).padStart(2, '0')}-move-${moveNo}`); await note('copy', { screen: `guided move ${moveNo}`, vp: vp.id, text }); }
      const btn = page.getByRole('button', { name: /^(play move|continue|next|got it|start|finish|done|see result)/i }).first();
      if (await btn.isVisible().catch(() => false)) await btn.click({ timeout: 2000 }).catch(() => {});
      else {
        const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
        const zone = page.locator('.placement-zone.active').first();
        if (await playable.isVisible().catch(() => false)) { await playable.click({ force: true, timeout: 2000 }).catch(() => {}); if (await zone.isVisible({ timeout: 800 }).catch(() => false)) await zone.click({ force: true, timeout: 2000 }).catch(() => {}); }
      }
      await page.waitForTimeout(650);
    }
  });
}
