# Instructions

- Following Playwright test failed.
- Explain why, be concise, respect Playwright best practices.
- Provide a snippet of code with the fix, if possible.

# Test info

- Name: store.tour.ts >> 6.9in 01-home
- Location: tooling/store-screenshots/store.tour.ts:97:5

# Error details

```
Error: expect(locator).toBeVisible() failed

Locator: getByText('Open Daily Fritz').first()
Expected: visible
Timeout: 5000ms
Error: element(s) not found

Call log:
  - Expect "toBeVisible" with timeout 5000ms
  - waiting for getByText('Open Daily Fritz').first()

```

```yaml
- navigation:
  - button "Racehorse home":
    - img "Racehorse Logo"
    - text: RACEHORSE
  - img
  - text: 1,200
  - button "0":
    - img
    - text: "0"
  - button "Account menu"
- main:
  - heading "Today's Race" [level=1]
  - paragraph: Two ways to test your strategy. One daily tradition.
  - region "Daily Fritz":
    - heading "Daily Fritz" [level=2]
    - paragraph: Best of 3 series. Same deal for everyone.
    - text: Not played yet today
    - button "Play ›"
  - region "Puzzle Rush":
    - heading "Puzzle Rush" [level=2]
    - paragraph: Beat the clock. Solve as many as you can.
    - text: Not played yet today
    - button "Play ›"
  - region "Daily streak status":
    - text: "Daily streak: 3 days Play Fritz or Puzzle Rush today to keep it going. Mon Tue"
    - 'img "Tue: Played, not counted toward your streak"'
    - text: Wed Thu Fri Sat Sun Weekly Goal
    - strong: "3"
    - text: / 7 Days
- navigation "Primary sections":
  - button "Multi"
  - button "Solo"
  - button "Social"
  - button "Learn"
```

# Test source

```ts
  1   | import { test, expect, type Page } from '@playwright/test';
  2   | import { sets, open, shot, settle, SCALE, type StoreSet } from './lib';
  3   | 
  4   | /**
  5   |  * App Store screenshot capture (docs/ops/app-store-screenshots/README.md). NOT a CI spec: it lives outside client/e2e.
  6   |  * One test per shot per set; STORE_ONLY=name1,name2 limits the run.
  7   |  */
  8   | test.use({ deviceScaleFactor: SCALE, hasTouch: true });
  9   | test.setTimeout(240_000);
  10  | 
  11  | const only = (process.env.STORE_ONLY ?? '').split(',').filter(Boolean);
  12  | type Shot = { name: string; run: (page: Page, set: StoreSet) => Promise<void> };
  13  | 
  14  | async function scrollInto(page: Page, selector: string, block: 'start' | 'center' = 'center') {
  15  |   await page.locator(selector).first().evaluate((el, b) => el.scrollIntoView({ block: b as ScrollLogicalPosition, behavior: 'instant' as ScrollBehavior }), block);
  16  |   await page.waitForTimeout(600);
  17  | }
  18  | 
  19  | const SHOTS: Shot[] = [
  20  |   {
  21  |     name: '01-home',
  22  |     run: async (page, set) => {
  23  |       await open(page, set, '/', 'home/not-played');
  24  |       await expect(page.getByText("Today's Race")).toBeVisible();
> 25  |       await expect(page.getByText('Open Daily Fritz', { exact: false }).first()).toBeVisible();
      |                                                                                  ^ Error: expect(locator).toBeVisible() failed
  26  |       await shot(page, set, '01-home');
  27  |     },
  28  |   },
  29  |   {
  30  |     name: '02-play-vs-fritz-tiers',
  31  |     run: async (page, set) => {
  32  |       await open(page, set, '/solo/fritz', 'solo/populated');
  33  |       await scrollInto(page, '.pvf-tier-name');
  34  |       await shot(page, set, '02-play-vs-fritz-tiers');
  35  |     },
  36  |   },
  37  |   {
  38  |     name: '03-fritz-in-play',
  39  |     run: async (page, set) => {
  40  |       await open(page, set, '/solo/fritz', 'solo/populated');
  41  |       await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
  42  |       const start = page.getByText('Start Match', { exact: false }).first();
  43  |       await expect(start).toBeEnabled({ timeout: 15_000 });
  44  |       await start.click();
  45  |       await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
  46  |       const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  47  |       const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  48  |       const zone = page.locator('.placement-zone.active').first();
  49  |       const boneyard = page.locator('[class*="boneyard"]').first();
  50  |       const t0 = Date.now();
  51  |       let tiles = 0;
  52  |       while (Date.now() - t0 < 150_000) {
  53  |         tiles = await page.locator('.board-tile-wrapper, .domino-tile.board-tile').count().catch(() => 0);
  54  |         const myTurnReady = await playable.count().catch(() => 0);
  55  |         if (tiles >= 6 && myTurnReady) break;
  56  |         if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: 3000 }).catch(() => {});
  57  |         else if (myTurnReady) {
  58  |           await playable.click({ force: true, timeout: 3000 }).catch(() => {});
  59  |           if (await zone.isVisible({ timeout: 1500 }).catch(() => false)) await zone.click({ force: true, timeout: 3000 }).catch(() => {});
  60  |         } else if (await boneyard.isVisible().catch(() => false)) await boneyard.click({ force: true, timeout: 2000 }).catch(() => {});
  61  |         await page.waitForTimeout(1000);
  62  |       }
  63  |       expect(tiles).toBeGreaterThanOrEqual(6);
  64  |       await settle(page, 1500);
  65  |       await shot(page, set, '03-fritz-in-play');
  66  |     },
  67  |   },
  68  |   {
  69  |     name: '04-daily-fritz',
  70  |     run: async (page, set) => {
  71  |       await open(page, set, '/daily-fritz', 'home/not-played');
  72  |       await expect(page.getByText('Win two games before Fritz', { exact: false })).toBeVisible();
  73  |       await shot(page, set, '04-daily-fritz');
  74  |     },
  75  |   },
  76  |   {
  77  |     name: '05-puzzle-rush',
  78  |     run: async (page, set) => {
  79  |       await open(page, set, '/puzzle-rush', 'home/not-played');
  80  |       await expect(page.getByText('Solve as many as you can', { exact: false })).toBeVisible();
  81  |       await shot(page, set, '05-puzzle-rush');
  82  |     },
  83  |   },
  84  |   {
  85  |     name: '06-learn',
  86  |     run: async (page, set) => {
  87  |       await open(page, set, '/learn', 'learn/default');
  88  |       await expect(page.getByText('Guided Match').first()).toBeVisible();
  89  |       await shot(page, set, '06-learn');
  90  |     },
  91  |   },
  92  | ];
  93  | 
  94  | for (const set of sets()) {
  95  |   for (const s of SHOTS) {
  96  |     if (only.length && !only.includes(s.name)) continue;
  97  |     test(`${set.id} ${s.name}`, async ({ page }) => {
  98  |       await s.run(page, set);
  99  |     });
  100 |   }
  101 | }
  102 | 
```