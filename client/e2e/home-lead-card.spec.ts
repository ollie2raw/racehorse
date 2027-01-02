/**
 * Desktop Home has one solid daily button at a time: the next daily to play (getHomeLeadCard). Finished cards go quiet and show a one-line
 * result. The compact layouts keep their own look, so the desktop-only pieces never show there.
 */
import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

const COMPLETED = JSON.parse(readFileSync(new URL('./fixtures/mobile/states/home-completed.v1.json', import.meta.url), 'utf8')) as { apiResponses: Array<{ path: string; body: Record<string, Record<string, unknown>> }> };

const FRITZ = '.daily-fritz-card-container';
const PUZZLE = '.daily-puzzle-card-container';

async function open(page: Page, state: 'home/not-played' | 'home/completed', width: number, height: number) {
  await page.setViewportSize({ width, height });
  await installMobileFixture(page, state);
  await page.addInitScript(() => {
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
    window.localStorage.setItem('rh_welcome_step_done_v1:e2e-mobile-user', '1');
  });
  await page.goto('/');
  await waitForMobileVisualStability(page);
}

const fill = (page: Page, card: string) =>
  page.locator(`${card} .home-card-action`).evaluate((el) => getComputedStyle(el).backgroundColor);
const token = (page: Page, name: string) =>
  page.evaluate((n) => {
    const probe = document.body.appendChild(document.createElement('i'));
    probe.style.color = `var(${n})`;
    const color = getComputedStyle(probe).color;
    probe.remove();
    return color;
  }, name);

test('nothing played: Daily Fritz has the solid button, Puzzle Rush stays an outline', async ({ page }) => {
  await open(page, 'home/not-played', 1440, 900);
  await expect.poll(() => fill(page, FRITZ)).toBe(await token(page, '--tier-elite'));
  expect(await fill(page, PUZZLE)).not.toBe(await token(page, '--tier-standard'));
});

test('Daily Fritz done: it shows one result line and Puzzle Rush takes the solid button', async ({ page }) => {
  await open(page, 'home/completed', 1440, 900);
  await expect(page.locator(`${FRITZ} .home-daily-result-line`)).toBeVisible();
  await expect(page.locator(`${FRITZ} .home-daily-result-summary`)).toBeHidden();
  await expect.poll(() => fill(page, PUZZLE)).toBe(await token(page, '--tier-standard'));
  expect(await fill(page, FRITZ)).not.toBe(await token(page, '--tier-elite'));
  await expect(page.locator(`${PUZZLE} .home-card-action`)).toHaveAccessibleName(/^Play today’s puzzles/);
});

test('landscape phone keeps its badge row and plain Play label', async ({ page }) => {
  await open(page, 'home/completed', 844, 390);
  await expect(page.locator(`${FRITZ} .home-daily-result-line`)).toBeHidden();
  await expect(page.locator(`${FRITZ} .home-daily-result-summary`)).toBeVisible();
  await expect(page.locator(`${PUZZLE} .home-card-action__more`)).toBeHidden();
});

test('the mode row ends Learn, then Social', async ({ page }) => {
  await open(page, 'home/not-played', 1440, 900);
  await expect(page.getByLabel('Game modes').getByRole('button')).toHaveText(['Multiplayer', 'Single Player', 'Tournament', 'Learn', 'Social']);
});

for (const [width, height, side] of [[844, 390, 59], [667, 375, 0]] as const) {
  test(`native ${width}x${height}: the mode bar lines up with the cards and the streak row`, async ({ page }) => {
    await open(page, 'home/not-played', width, height);
    await page.evaluate((inset) => {
      const root = document.documentElement;
      root.classList.add('rh-native');
      root.style.setProperty('--rh-safe-left', `${inset}px`);
      root.style.setProperty('--rh-safe-right', `${inset}px`);
      root.style.setProperty('--rh-safe-bottom', inset ? '21px' : '0px');
    }, side);
    const edges = () => page.evaluate(() => {
      const box = (selector: string) => document.querySelector(selector)!.getBoundingClientRect();
      const [bar, strip, left, right] = ['.home-mode-tabs', '.streak-strip', '.daily-fritz-card-container', '.daily-puzzle-card-container'].map(box);
      return [bar.left - left.left, bar.right - right.right, strip.left - left.left, strip.right - right.right].map((gap) => Math.abs(gap) <= 1);
    });
    await expect.poll(edges).toEqual([true, true, true, true]);
    const bar = (await page.locator('.home-mode-tabs').boundingBox())!;
    expect(bar.y + bar.height, 'the whole bar is on screen').toBeLessThanOrEqual(height);
  });
}

test('while Daily Fritz is still loading, desktop says so next to the button', async ({ page }) => {
  await open(page, 'home/completed', 1280, 800);
  await page.route('**/api/daily-fritz/today*', () => { /* never answers */ });
  await page.reload();
  const line = page.locator(FRITZ).getByText('Checking today…');
  await expect(line).toBeVisible({ timeout: 20_000 });
  // A clipped screen-reader-only line still counts as visible, so check the space it really gets.
  expect(await line.evaluate((el) => el.closest('.home-card-status-wrap')!.getBoundingClientRect().height)).toBeGreaterThan(12);
});

for (const [width, height] of [[1280, 800], [1440, 900]] as const) {
  test(`an unranked result stays off Fritz's face at ${width}x${height}`, async ({ page }) => {
    await open(page, 'home/completed', width, height);
    const today = COMPLETED.apiResponses.find((response) => response.path === '/api/daily-fritz/today')!.body;
    await page.route('**/api/daily-fritz/today*', (route) => route.fulfill({
      json: {
        ...today,
        rank: null,
        verification_status: 'pending_verification',
        result: { ...today.result, won: false, verification_status: 'pending_verification' },
        set_result: { ...today.set_result, setWinner: 'fritz' },
      },
    }));
    await page.reload();
    const line = page.locator(`${FRITZ} .home-daily-result-line`);
    await expect(line).toContainText('Not on leaderboard', { timeout: 20_000 });
    const share = await line.evaluate((el, card) => {
      const box = el.closest(card)!.getBoundingClientRect();
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let right = 0;
      while (walker.nextNode()) {
        range.selectNodeContents(walker.currentNode);
        right = Math.max(right, range.getBoundingClientRect().right);
      }
      return (right - box.left) / box.width;
    }, FRITZ);
    expect(share).toBeLessThan(0.4);
  });
}
