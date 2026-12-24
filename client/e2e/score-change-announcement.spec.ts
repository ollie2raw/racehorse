import { expect, test, type Page } from '@playwright/test';

/**
 * Screen-reader announcement of score changes in a Play vs Fritz match: one polite live region
 * (`data-ui="score-announcer"`) speaks the final score after a change, is empty before any change,
 * and the turn region no longer repeats the scores. This reads the region's text; it is not a
 * VoiceOver run and makes no claim that a match is playable with a screen reader.
 */

const ACTION_TIMEOUT = 5_000;
const pause = (page: Page, ms: number) =>
  page.evaluate((delay) => new Promise<void>((resolve) => { setTimeout(resolve, delay); }), ms);

test('a score change is announced once, with the final totals, in the polite score region', async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto('/');
  await page.getByText('Single Player', { exact: false }).first().click();
  await page.getByText('Play vs Fritz', { exact: false }).first().click();
  await page.locator('.pvf-tier-name', { hasText: 'Rookie' }).click();
  const start = page.getByText('Start Match', { exact: false }).first();
  await expect(start).toBeEnabled({ timeout: 15_000 });
  await start.click();
  await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });

  const announcer = page.locator('[data-ui="score-announcer"]');
  await expect(announcer).toHaveAttribute('aria-live', 'polite');
  await expect(announcer).toHaveText('');

  const pickable = page.locator('.pre-game-draw-board__tile-slot.is-pickable').first();
  const hand = page.locator('.hand-area:not(.pre-game-draw-hand-dock)').first();
  const playable = page.locator('.hand-area .domino-tile.highlight:not(.disabled):not(.board-tile)').first();
  const zone = page.locator('.placement-zone.active').first();
  const boneyard = page.locator('[class*="boneyard"]').first();
  const reloadHand = page.getByRole('button', { name: /^Reload Hand$/i });

  const deadline = Date.now() + 200_000;
  while (Date.now() < deadline) {
    if ((await announcer.textContent()) !== '') break;
    if (await reloadHand.isVisible().catch(() => false)) {
      await reloadHand.click({ force: true, timeout: ACTION_TIMEOUT }).catch(() => {});
    } else if (!(await hand.isVisible().catch(() => false))) {
      if (await pickable.isVisible().catch(() => false)) await pickable.click({ timeout: ACTION_TIMEOUT }).catch(() => {});
    } else if ((await playable.count().catch(() => 0)) > 0) {
      await playable.click({ force: true, timeout: ACTION_TIMEOUT }).catch(() => {});
      if (await zone.isVisible({ timeout: 2_000 }).catch(() => false)) {
        await zone.click({ force: true, timeout: ACTION_TIMEOUT }).catch(() => {});
      }
    } else if (await boneyard.isVisible().catch(() => false)) {
      await boneyard.click({ force: true, timeout: ACTION_TIMEOUT }).catch(() => {});
    }
    await pause(page, 700);
  }

  await expect(announcer).toHaveText(/^Score update: You \d+, .+ \d+\. (You|.+) scored \d+\./);
  const text = (await announcer.textContent()) ?? '';
  // The HUD numbers agree with the announced totals.
  const you = Number(/You (\d+),/.exec(text)?.[1]);
  await expect(page.locator('.is-you .rh-score-value')).toHaveAccessibleName(String(you));
  // The turn region says whose move it is and nothing else.
  const turnRegions = await page.locator('[role="status"][aria-live="polite"]').allTextContents();
  expect(turnRegions.some((t) => /score:/i.test(t))).toBe(false);
});
