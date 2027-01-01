import { test } from '@playwright/test';
import { VIEWPORTS, prepare, settle, note } from './lib';
import { auditLayout, summarise } from '../../e2e/support/layoutAudit';

/**
 * The tight-screens audit (e2e/support/layoutAudit.ts) under the tour's iOS-flag build (tournaments, guest play and review off), which is what
 * the installed app shows. e2e/tight-screens-geometry.spec.ts runs the same audit in CI against the default dev build.
 *   TOUR_OUT=/dir npx playwright test -c tooling/polish-tour/playwright.config.ts z-audit
 */
const SCREENS: Array<{ name: string; route: string; signedIn?: boolean; after?: string }> = [
  { name: 'settings', route: '/settings', signedIn: true },
  { name: 'puzzle-rush', route: '/puzzle-rush', signedIn: true },
  { name: 'learn', route: '/learn' },
  { name: 'how-to-play', route: '/learn/how-to-play' },
  { name: 'solo', route: '/solo' },
  { name: 'fritz-setup', route: '/solo/fritz' },
  { name: 'daily-fritz', route: '/daily-fritz', signedIn: true },
];

for (const vp of VIEWPORTS) {
  test(`audit ${vp.id}`, async ({ page }) => {
    for (const s of SCREENS) {
      await prepare(page, vp, { signedIn: s.signedIn, storage: s.after ? {} : { rh_first_game_card_done_v1: '1' } });
      await page.goto(s.route);
      await settle(page, 1200);
      if (s.after === 'guided') {
        await page.getByRole('button', { name: /play a guided match/i }).first().click({ timeout: 20_000 });
        await page.locator('.learn-guided-hero-card__title').first().waitFor({ state: 'visible', timeout: 20_000 });
        await page.waitForTimeout(800);
      }
      const lines = summarise(await auditLayout(page));
      console.log(`AUDIT ${vp.id} ${s.name}: ${lines.length}`);
      for (const l of lines.slice(0, 6)) console.log(`    ${l.slice(0, 190)}`);
      await note('audit', { vp: vp.id, screen: s.name, lines });
      await page.unrouteAll();
    }
  });
}
