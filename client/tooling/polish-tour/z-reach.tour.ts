import { test } from '@playwright/test';
import { VIEWPORTS, open, note } from './lib';

/** Can the clipped controls be brought on screen? scrollIntoView, then check the box and hit-test the centre. */
for (const vp of [VIEWPORTS[0], VIEWPORTS[1]]) {
  test(`reach ${vp.id}`, async ({ page }) => {
    const probes: Array<[string, string, string, 'button' | 'text']> = [
      ['/puzzle-rush', 'Start Puzzle Rush', 'puzzle-rush start', 'button'],
      ['/settings', 'Delete account', 'settings delete', 'button'],
      ['/settings', 'Update password', 'settings update password', 'button'],
      ['/settings', 'Privacy Policy', 'settings privacy link', 'text'],
      ['/daily-fritz', "Play Today's Set", 'daily fritz play', 'button'],
    ];
    for (const [route, label, id, kind] of probes) {
      await open(page, vp, route, { signedIn: true, storage: { rh_first_game_card_done_v1: '1' } });
      await page.waitForTimeout(1500);
      const loc = kind === 'button' ? page.getByRole('button', { name: new RegExp(label, 'i') }).first() : page.getByText(new RegExp(label, 'i')).first();
      const exists = await loc.count();
      if (!exists) { await note('reach', { vp: vp.id, id, exists: false }); continue; }
      const before = await loc.boundingBox();
      await loc.scrollIntoViewIfNeeded({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(300);
      const after = await loc.boundingBox();
      const hit = after ? await page.evaluate(({ x, y }) => { const el = document.elementFromPoint(x, y); return el ? `${el.tagName}.${String(el.className).slice(0, 40)}` : null; }, { x: after.x + after.width / 2, y: after.y + after.height / 2 }) : null;
      const inView = after ? after.y >= 0 && after.y + after.height <= vp.height && after.x >= 0 && after.x + after.width <= vp.width : false;
      await note('reach', { vp: vp.id, id, exists: true, before, after, inView, hit });
    }
  });
}
