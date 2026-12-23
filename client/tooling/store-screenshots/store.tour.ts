import { test, expect, type Page } from '@playwright/test';
import { sets, open, shot, settle, SCALE, type StoreSet } from './lib';

/**
 * App Store screenshot capture (docs/ops/app-store-screenshots/README.md). NOT a CI spec: it lives outside client/e2e.
 * One test per shot per set; STORE_ONLY=name1,name2 limits the run.
 */
test.use({ deviceScaleFactor: SCALE, hasTouch: true });
test.setTimeout(240_000);

const only = (process.env.STORE_ONLY ?? '').split(',').filter(Boolean);
type Shot = { name: string; run: (page: Page, set: StoreSet) => Promise<void> };

async function scrollInto(page: Page, selector: string, block: 'start' | 'center' = 'center') {
  await page.locator(selector).first().evaluate((el, b) => el.scrollIntoView({ block: b as ScrollLogicalPosition, behavior: 'instant' as ScrollBehavior }), block);
  await page.waitForTimeout(600);
}

/** Scroll every scrollable ancestor-or-descendant region of the screen to a fraction of its range (hubs are taller than a landscape phone). */
async function scrollMain(page: Page, frac: number) {
  await page.evaluate((f) => {
    for (const el of Array.from(document.querySelectorAll<HTMLElement>('*'))) {
      if (el.scrollHeight > el.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(el).overflowY)) el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
    }
  }, frac);
  await page.waitForTimeout(700);
}

/** Scroll the heading whose text matches to just under the top bar. */
async function scrollToHeading(page: Page, text: RegExp, offset = 64) {
  const h = page.getByText(text).first();
  await expect(h).toBeVisible();
  await h.evaluate((el, off) => {
    el.scrollIntoView({ block: 'start', behavior: 'instant' as ScrollBehavior });
    for (let p: HTMLElement | null = el.parentElement; p; p = p.parentElement) {
      if (p.scrollHeight > p.clientHeight + 40 && /auto|scroll/.test(getComputedStyle(p).overflowY)) p.scrollTop -= off;
    }
  }, offset);
  await page.waitForTimeout(700);
}

const SHOTS: Shot[] = [
  {
    name: '01-home',
    run: async (page, set) => {
      await open(page, set, '/', 'home/not-played');
      await expect(page.getByText("Today's Race")).toBeVisible();
      await expect(page.getByText('Not played yet today').first()).toBeVisible();
      await shot(page, set, '01-home');
    },
  },
  {
    name: '02-play-vs-fritz-tiers',
    run: async (page, set) => {
      await open(page, set, '/solo/fritz', 'solo/populated');
      await scrollToHeading(page, /1\. choose difficulty/i);
      await shot(page, set, '02-play-vs-fritz-tiers');
    },
  },
  {
    name: '03-fritz-in-play',
    run: async (page, set) => {
      await open(page, set, '/solo/fritz', null);
      await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
      const start = page.getByText('Start Match', { exact: false }).first();
      await expect(start).toBeEnabled({ timeout: 15_000 });
      await start.click();
      await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
      const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
      const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
      const zone = page.locator('.placement-zone.active').first();
      const boneyard = page.locator('[class*="boneyard"]').first();
      const t0 = Date.now();
      let tiles = 0;
      while (Date.now() - t0 < 150_000) {
        tiles = await page.locator('.board-tile-wrapper, .domino-tile.board-tile').count().catch(() => 0);
        const myTurnReady = await playable.count().catch(() => 0);
        if (tiles >= 12 && myTurnReady) break;
        if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 3000 }).catch(() => {});
        else if (myTurnReady) {
          await playable.click({ force: true, timeout: 3000 }).catch(() => {});
          if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) await zone.click({ force: true, timeout: 3000 }).catch(() => {});
        } else if (await boneyard.isVisible().catch(() => false)) await boneyard.click({ force: true, timeout: 2000 }).catch(() => {});
        await page.waitForTimeout(1000);
      }
      expect(tiles).toBeGreaterThanOrEqual(12);
      await settle(page, 1500);
      await shot(page, set, '03-fritz-in-play');
    },
  },
  {
    name: '04-daily-fritz',
    run: async (page, set) => {
      await open(page, set, '/daily-fritz', 'home/not-played');
      await expect(page.getByText('Win two games before Fritz', { exact: false })).toBeVisible();
      await scrollToHeading(page, /2\. best of 3/i, 170);
      await shot(page, set, '04-daily-fritz');
    },
  },
  {
    name: '05-puzzle-rush',
    run: async (page, set) => {
      await open(page, set, '/puzzle-rush', 'home/not-played');
      await expect(page.getByText('Solve as many as you can', { exact: false })).toBeVisible();
      await scrollToHeading(page, /2\. stages/i, 170);
      await shot(page, set, '05-puzzle-rush');
    },
  },
  {
    name: '06-learn',
    run: async (page, set) => {
      await open(page, set, '/learn', 'learn/default');
      await expect(page.getByText('Guided Match').first()).toBeVisible();
      await shot(page, set, '06-learn');
    },
  },
];

for (const set of sets()) {
  for (const s of SHOTS) {
    if (only.length && !only.includes(s.name)) continue;
    test(`${set.id} ${s.name}`, async ({ page }) => {
      try {
        await s.run(page, set);
      } catch (e) {
        if (process.env.STORE_OUT) await page.screenshot({ path: `${process.env.STORE_OUT}/debug/FAIL-${set.id}-${s.name}.png` }).catch(() => {});
        throw e;
      }
    });
  }
}
