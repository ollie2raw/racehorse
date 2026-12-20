import { test } from '@playwright/test';
import { only, prepare, settle, shot } from './lib';

/** Batch-2 "after" captures: the fixed screens at all three sizes, in the iOS-flag build. */
const SCREENS = [
  { name: 'settings', route: '/settings', signedIn: true },
  { name: 'puzzle-rush', route: '/puzzle-rush', signedIn: true },
  { name: 'learn', route: '/learn' },
  { name: 'how-to-play', route: '/learn/how-to-play' },
  { name: 'solo', route: '/solo' },
  { name: 'fritz-setup', route: '/solo/fritz' },
  { name: 'daily-fritz', route: '/daily-fritz', signedIn: true },
];
test('after shots', async ({ page }) => {
  for (const vp of only()) for (const s of SCREENS) {
    await prepare(page, vp, { signedIn: s.signedIn, storage: { rh_first_game_card_done_v1: '1' } });
    await page.goto(s.route);
    await settle(page, 1400);
    await shot(page, vp, `b2-${s.name}`);
    await page.unrouteAll();
  }
});
