/** Scripted keyboard-only walks (devtool, not CI). Records what it finds to A11Y_OUT/flows.json; assertions are soft so one miss does not hide the rest. */
import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const OUT = process.env.A11Y_OUT ?? path.resolve(__dirname, '../../../.a11y-audit-out');
mkdirSync(OUT, { recursive: true });
const log: Record<string, unknown> = {};
test.afterAll(() => writeFileSync(path.join(OUT, 'flows.json'), JSON.stringify(log, null, 1)));

const active = (page: Page) => page.evaluate(() => { const a = document.activeElement as HTMLElement | null; return { tag: a?.tagName ?? null, name: (a?.getAttribute('aria-label') ?? a?.textContent ?? '').trim().slice(0, 40), inDialog: !!a?.closest('[role="dialog"]') }; });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem('hasSeenWelcome', '1'); window.localStorage.setItem('rh_first_game_card_done_v1', '1'); });
  await page.setViewportSize({ width: 844, height: 390 });
});

test('sign-in dialog by keyboard: opens, holds focus, Escape closes and restores', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => document.fonts.ready);
  let found = false;
  for (let i = 0; i < 12 && !found; i++) { await page.keyboard.press('Tab'); found = (await active(page)).name === 'Sign in'; }
  expect.soft(found, 'Tab reaches the Sign in button').toBe(true);
  log.beforeEnter = await active(page);
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  log.dialogCount = await page.getByRole('dialog').count();
  log.dialogNames = await page.getByRole('dialog').evaluateAll((els) => els.map((e) => e.getAttribute('aria-label')));
  await expect(page.getByRole('dialog').first()).toBeVisible();
  const first = await active(page);
  log.signInOpenFocus = first;
  expect.soft(first.inDialog, 'focus is inside the dialog').toBe(true);
  const seen = new Set<string>();
  for (let i = 0; i < 14; i++) { await page.keyboard.press('Tab'); const a = await active(page); seen.add(a.name); expect.soft(a.inDialog, `Tab ${i} stays inside`).toBe(true); }
  log.signInTabStops = [...seen];
  await page.keyboard.press('Shift+Tab');
  expect.soft((await active(page)).inDialog).toBe(true);
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const back = await active(page);
  log.signInRestored = back;
  expect.soft(back.name, 'focus returns to Sign in').toBe('Sign in');
});

test('Play vs Fritz by keyboard: setup, match, leave-game dialog', async ({ page }) => {
  await page.goto('/solo');
  await page.evaluate(() => document.fonts.ready);
  await page.getByRole('button', { name: 'Play' }).first().focus();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  log.setupAria = await page.locator('body').ariaSnapshot();
  const tier = page.locator('.pvf-tier-name', { hasText: 'Rookie' });
  await tier.click();
  const start = page.getByRole('button', { name: /Start Match/ });
  await start.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.bot-match-screen, .game-screen')).toBeVisible({ timeout: 20_000 });
  await page.waitForTimeout(1500);
  log.matchAria = await page.locator('body').ariaSnapshot();
  const status = await page.getByRole('status').allTextContents();
  log.matchStatus = status;
  expect.soft(status.join(' ').length, 'a live status region exists in the match').toBeGreaterThan(0);
  const leave = page.getByRole('button', { name: /leave|exit|menu|quit/i }).first();
  log.leaveButtonCount = await page.getByRole('button', { name: /leave|exit|menu|quit/i }).count();
  if (await leave.count()) {
    await leave.focus();
    await page.keyboard.press('Enter');
    const dlg = page.getByRole('dialog', { name: /leave game/i });
    if (await dlg.count()) {
      log.leaveFocus = await active(page);
      expect.soft((await active(page)).inDialog, 'focus is in the leave dialog').toBe(true);
      await page.keyboard.press('Escape');
      await expect(dlg).toHaveCount(0);
      log.leaveEscape = 'closed';
    } else log.leaveDialog = 'not opened by the first matching button';
  }
});
