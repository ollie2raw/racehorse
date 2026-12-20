import { test, expect, type Page } from '@playwright/test';
import { VIEWPORTS, only, open, shot, note, have, visibleText, type Viewport } from './lib';

/** Play vs Fritz: setup, pre-game draw, in-game, hand-over and the result screen, per tier. */
const TIERS = ['Rookie', 'Standard', 'Elite', 'Master'] as const;

async function startMatch(page: Page, vp: Viewport, tier: string, tag: string, dealLabel?: string) {
  await open(page, vp, '/solo/fritz', { storage: { rh_first_game_card_done_v1: '1' } });
  await page.locator('.pvf-tier-name', { hasText: tier }).click();
  if (dealLabel) await page.getByText(dealLabel, { exact: false }).first().click().catch(() => {});
  await page.waitForTimeout(500);
  if (!have(vp, `${tag}-01-setup`)) await shot(page, vp, `${tag}-01-setup`);
  const start = page.getByText('Start Match', { exact: false }).first();
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
}

async function playOut(page: Page, vp: Viewport, tag: string, maxMs: number) {
  const result = page.getByRole('dialog', { name: 'Play vs Fritz result' });
  const handOver = page.getByTestId('hand-over-modal');
  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  const zone = page.locator('.placement-zone.active').first();
  const boneyard = page.locator('[class*="boneyard"]').first();
  const reload = page.getByRole('button', { name: /^Reload Hand$/i });
  const done = new Set<string>();
  const once = async (key: string, fn: () => Promise<void>) => { if (!done.has(key)) { done.add(key); if (!have(vp, `${tag}-${key}`)) await fn(); } };
  const t0 = Date.now();
  let draws = 0;
  while (Date.now() - t0 < maxMs) {
    if (await result.isVisible().catch(() => false)) {
      await page.waitForTimeout(1200);
      await once('09-result', async () => { await shot(page, vp, `${tag}-09-result`); await note('copy', { screen: `${tag} result`, vp: vp.id, text: await visibleText(page) }); });
      return true;
    }
    if (await pickable.isVisible().catch(() => false)) {
      await once('02-draw', async () => shot(page, vp, `${tag}-02-draw`));
      await pickable.click({ timeout: 3000 }).catch(() => {});
      await page.waitForTimeout(700);
      continue;
    }
    if (await handOver.isVisible().catch(() => false)) {
      await once('08-hand-over', async () => { await shot(page, vp, `${tag}-08-hand-over`); await note('copy', { screen: `${tag} hand-over`, vp: vp.id, text: await visibleText(page) }); });
      await page.waitForTimeout(1500);
      continue;
    }
    if (await reload.isVisible().catch(() => false)) { await reload.click({ force: true }).catch(() => {}); continue; }
    const tiles = await page.locator('.board-tile-wrapper, .domino-tile.board-tile').count().catch(() => 0);
    if (tiles >= 1) await once('03-first-tiles', async () => shot(page, vp, `${tag}-03-first-tiles`));
    if (tiles >= 6) await once('04-mid', async () => shot(page, vp, `${tag}-04-mid`));
    if (tiles >= 14) await once('05-late', async () => shot(page, vp, `${tag}-05-late`));
    if (await playable.count().catch(() => 0)) {
      await playable.click({ force: true, timeout: 3000 }).catch(() => {});
      if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) {
        await once('06-placement-choice', async () => shot(page, vp, `${tag}-06-placement-choice`));
        await zone.click({ force: true, timeout: 3000 }).catch(() => {});
      }
    } else if (await boneyard.isVisible().catch(() => false)) {
      draws += 1;
      if (draws === 2) await once('07-drawing', async () => shot(page, vp, `${tag}-07-drawing`));
      await boneyard.click({ force: true, timeout: 2000 }).catch(() => {});
    }
    await page.waitForTimeout(900);
  }
  return false;
}

for (const vp of only()) {
  const tiers = vp.id === '844x390' ? TIERS : (['Rookie'] as const);
  for (const tier of tiers) {
    test(`B fritz ${tier} ${vp.id}`, async ({ page }) => {
      const tag = `fz-${tier.toLowerCase()}`;
      await startMatch(page, vp, tier, tag);
      const finished = await playOut(page, vp, tag, 11 * 60_000);
      await note('fritz-runs', { vp: vp.id, tier, finished });
    });
  }
  test(`B fritz 14 tiles ${vp.id}`, async ({ page }) => {
    if (vp.id === '667x375' || vp.id === '844x390') {
      await startMatch(page, vp, 'Rookie', 'fz-14tiles', '14 Tiles');
      await page.waitForTimeout(2500);
      await shot(page, vp, 'fz-14tiles-02-start');
      const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
      for (let i = 0; i < 12 && !(await page.locator('.hand-area:not(.pre-game-draw-hand-dock)').first().isVisible().catch(() => false)); i += 1) {
        if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 3000 }).catch(() => {});
        await page.waitForTimeout(700);
      }
      await page.waitForTimeout(1500);
      await shot(page, vp, 'fz-14tiles-03-hand');
    }
  });
}
void VIEWPORTS;
