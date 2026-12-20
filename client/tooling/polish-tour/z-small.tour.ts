import { test } from '@playwright/test';
import { only, open, shot } from './lib';
/** Small-items captures: the Fritz setup tier labels (P2-8). TOUR_TAG=before|after. */
const TAG = process.env.TOUR_TAG ?? 'after';
test('small items', async ({ page }) => {
  for (const vp of only()) { await open(page, vp, '/solo/fritz', { storage: { rh_first_game_card_done_v1: '1' } }); await page.waitForTimeout(1200); await shot(page, vp, `small-${TAG}-fritz-tiers`); }
});
