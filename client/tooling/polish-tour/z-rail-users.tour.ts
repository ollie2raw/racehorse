import { test } from '@playwright/test';
import { only, open, shot } from './lib';

/** Other users of the shared HUD rail (the practice lab), to see the rail change did not hurt them. */
for (const vp of only()) {
  test(`rail users ${vp.id}`, async ({ page }) => {
    await open(page, vp, '/practice', { signedIn: true, storage: { rh_first_game_card_done_v1: '1' } });
    await page.waitForTimeout(1500);
    await shot(page, vp, 'ru-practice-lab');
  });
}
