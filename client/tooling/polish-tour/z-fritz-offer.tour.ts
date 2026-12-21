import { test, expect } from '@playwright/test';
import { addNative, shot, VIEWPORTS } from './lib';
import { closeAll, findMatch, freshStack, makeAccount, newPlayer } from '../../mp-playtest/kit';

/**
 * Quick Match "Play Fritz instead (unrated)": the same states at 667x375, 844x390 and 932x430 in the native shell, against the real server. TOUR_TAG=before|after.
 * Run with the offer flag off (TOUR_OFFER=0, or on a build that predates it) for "before": the searching screen simply stays as it is.
 */
const TAG = process.env.TOUR_TAG ?? 'after';

test(`Fritz offer states ${TAG}`, async ({ browser }) => {
  test.setTimeout(12 * 60_000);
  for (const vp of VIEWPORTS) {
    await freshStack();
    const account = await makeAccount(`o${vp.width}`);
    const p = await newPlayer(browser, account);
    try {
      await addNative(p.context, vp, { capacitor: false });
      await p.page.setViewportSize({ width: vp.width, height: vp.height });
      await p.page.goto('/multiplayer');
      await expect.poll(async () => /\b[1-9]\d*\s+online/i.test((await p.page.locator('.mp-topbar__status-text').first().textContent().catch(() => '')) ?? ''), { timeout: 45_000 }).toBeTruthy();
      await expect(p.page.getByRole('button', { name: /Find Match/i })).toBeEnabled({ timeout: 30_000 });
      await findMatch(p.page);
      await p.page.waitForTimeout(3_000);
      await shot(p.page, vp, `fo-${TAG}-1-searching-3s`);
      await p.page.waitForTimeout(7_000); // about 10 s in: alone, so the offer is due
      await shot(p.page, vp, `fo-${TAG}-2-searching-10s`);
      const offer = p.page.getByRole('button', { name: /Play Fritz instead \(unrated\)/ });
      if (TAG === 'after') {
        await expect(offer).toBeVisible();
        await offer.click();
        await expect(p.page.getByRole('radio', { name: /Standard/ })).toBeVisible();
        await p.page.waitForTimeout(700); // the sheet fades in
        await shot(p.page, vp, `fo-${TAG}-3-tier-sheet`);
        await p.page.getByRole('button', { name: /Start practice/ }).click();
        await expect(p.page.locator('[data-ui="unrated-practice-chip"]')).toBeVisible({ timeout: 30_000 });
        await p.page.waitForTimeout(2_500);
        await shot(p.page, vp, `fo-${TAG}-4-practice-game`);
      }
    } finally {
      await closeAll(p);
    }
  }
});
