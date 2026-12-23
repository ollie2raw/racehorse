/** Before/after screenshots of the primary Button fill (devtool). `before` forces the old fill over the token. Output: A11Y_SHOT_DIR. */
import { test, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { installMobileFixture } from '../../e2e/fixtures/mobile/loader';

const DIR = process.env.A11Y_SHOT_DIR ?? path.resolve(__dirname, '../../../docs/polish-audit/fixes/a11y-primary-button');
mkdirSync(DIR, { recursive: true });

const OLD = ':root { --button-primary-fill: #3C83F7; }';

async function prep(page: Page, which: 'before' | 'after') {
  await page.addInitScript(() => { window.localStorage.setItem('hasSeenWelcome', '1'); window.localStorage.setItem('rh_first_game_card_done_v1', '1'); });
  await page.setViewportSize({ width: 844, height: 390 });
  return async () => { if (which === 'before') await page.addStyleTag({ content: OLD }); await page.waitForTimeout(300); };
}
const shot = (page: Page, name: string, which: string) => page.screenshot({ path: path.join(DIR, `${name}-${which}.jpg`), type: 'jpeg', quality: 70 });

for (const which of ['before', 'after'] as const) {
  test(`settings signed out, ${which}`, async ({ page }) => {
    const apply = await prep(page, which);
    await page.goto('/settings');
    await apply();
    await page.getByRole('button', { name: /^sign in$/i }).last().scrollIntoViewIfNeeded();
    await shot(page, 'settings-signed-out', which);
  });
  test(`settings signed in, ${which}`, async ({ page }) => {
    const apply = await prep(page, which);
    await installMobileFixture(page, 'home/not-played');
    await page.goto('/settings');
    await apply();
    await page.getByRole('button', { name: 'Save username' }).scrollIntoViewIfNeeded();
    await shot(page, 'settings-signed-in', which);
  });
  test(`leave modal, ${which}`, async ({ page }) => {
    const apply = await prep(page, which);
    await page.goto('/');
    await page.evaluate(async () => {
      const load = (path: string) => import(path);
      const [{ default: React }, { default: ReactDomClient }, { default: LeaveGameModal }] = await Promise.all([
        load('/node_modules/.vite/deps/react.js'), load('/node_modules/.vite/deps/react-dom_client.js'), load('/src/components/LeaveGameModal.tsx'),
      ]);
      const host = document.createElement('div');
      document.body.append(host);
      ReactDomClient.createRoot(host).render(React.createElement(LeaveGameModal, { onCancel: () => undefined, onLeave: () => undefined }));
    });
    await apply();
    await page.getByRole('dialog', { name: 'Leave game confirmation' }).waitFor();
    await shot(page, 'leave-game-modal', which);
  });
}
