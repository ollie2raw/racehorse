import { test } from '@playwright/test';
import { only, prepare, settle, shot } from './lib';

/** Before/after fonts captures: the same screens with Google Fonts (TOUR_TAG=before) and self-hosted (after). */
const TAG = process.env.TOUR_TAG ?? 'after';
const SCREENS = [
  { name: 'home', route: '/', signedIn: false },
  { name: 'solo', route: '/solo', signedIn: false },
  { name: 'fritz-setup', route: '/solo/fritz', signedIn: false },
  { name: 'learn', route: '/learn', signedIn: false },
  { name: 'how-to-play', route: '/learn/how-to-play', signedIn: false },
  { name: 'settings', route: '/settings', signedIn: true },
  { name: 'daily-fritz', route: '/daily-fritz', signedIn: true },
  { name: 'puzzle-rush', route: '/puzzle-rush', signedIn: true },
];
test('fonts shots', async ({ page }) => {
  for (const vp of only()) for (const s of SCREENS) {
    await prepare(page, vp, { signedIn: s.signedIn, storage: { rh_first_game_card_done_v1: '1' } });
    await page.goto(s.route);
    await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
    await settle(page, 1500);
    await page.evaluate(() => (document as Document & { fonts?: FontFaceSet }).fonts?.ready);
    await shot(page, vp, `fonts-${TAG}-${s.name}`);
    await page.unrouteAll();
  }
});
