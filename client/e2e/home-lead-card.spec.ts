/**
 * Desktop Home has one solid daily button at a time: the next daily to play (getHomeLeadCard). Finished cards go quiet and show a one-line
 * result. The compact layouts keep their own look, so the desktop-only pieces never show there.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';
import { waitForMobileVisualStability } from './fixtures/mobile/visualHarness';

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
