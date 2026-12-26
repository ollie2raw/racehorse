/**
 * Owner visual rulings for Home (2026-12-26):
 *  (a) the Daily Fritz and Puzzle Rush cards are equal width (side by side and stacked);
 *  (b) every mode tab in the bottom mode bar has its own accent, and the focused/hovered tab glows;
 *  (c) the top nav accent follows the current mode (Daily Fritz gold, Puzzle Rush blue).
 * Token values are read from the resolved CSS, never hard-coded here.
 */
import { expect, test, type Locator, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.describe.configure({ timeout: 90_000 });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    window.localStorage.setItem('hasSeenWelcome', '1');
    window.localStorage.setItem('rh_first_game_card_done_v1', '1');
  });
});

async function openWeb(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await page.goto('/');
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ }).getByRole('button', { name: /^Play/ })).toBeVisible({ timeout: 20_000 });
}

async function openNative(page: Page, w: number, h: number) {
  await page.setViewportSize({ width: w, height: h });
  await installMobileFixture(page, 'home/not-played');
  await page.goto('/');
  await page.locator('.home-shell').waitFor();
  await page.evaluate(() => document.fonts.ready);
  await page.evaluate(() => document.documentElement.classList.add('rh-native'));
}

async function cardWidths(page: Page) {
  return page.evaluate(() => {
    const w = (s: string) => (document.querySelector(s) as HTMLElement).getBoundingClientRect().width;
    return { fritz: w('.daily-fritz-card-container'), puzzle: w('.daily-puzzle-card-container') };
  });
}

for (const [w, h] of [[1280, 800], [1024, 768], [390, 844]] as const) {
  test(`web ${w}x${h}: Daily Fritz and Puzzle Rush cards are equal width`, async ({ page }) => {
    await openWeb(page, w, h);
    const m = await cardWidths(page);
    expect(Math.abs(m.fritz - m.puzzle)).toBeLessThanOrEqual(1);
  });
}

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`native landscape ${w}x${h}: Daily Fritz and Puzzle Rush cards are equal width`, async ({ page }) => {
    await openNative(page, w, h);
    const m = await cardWidths(page);
    expect(Math.abs(m.fritz - m.puzzle)).toBeLessThanOrEqual(1);
  });
}

/** Resolve a design token (e.g. --tier-elite) to the colour the browser computes for it. */
async function tokenColor(page: Page, token: string) {
  return page.evaluate((t) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${t})`;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, token);
}

/** Box-shadow once its transition has finished: polls until two reads agree (the glow now fades in from "none"). */
async function settledShadow(tab: Locator): Promise<string> {
  let last = '';
  await expect.poll(async () => {
    const now = await tab.evaluate((el) => getComputedStyle(el).boxShadow);
    const same = now === last;
    last = now;
    return same;
  }, { timeout: 5_000, intervals: [120] }).toBe(true);
  return last;
}

async function assertModeRowAccents(page: Page) {
  const tabs = page.locator('.home-mode-tabs button');
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const neutral = await tokenColor(page, '--text-secondary');
  await page.mouse.move(0, 0);
  // At rest: neutral label, accent icon, no coloured edge.
  const idle = await tabs.evaluateAll((els) => els.map((el) => {
    const label = el.querySelector('span:last-of-type') as HTMLElement;
    const icon = el.querySelector('span:first-of-type') as HTMLElement;
    return { label: getComputedStyle(label).color, icon: getComputedStyle(icon).color, shadow: getComputedStyle(el).boxShadow, accent: getComputedStyle(el).getPropertyValue('--tab-color').trim() };
  }));
  expect(new Set(idle.map((t) => t.accent)).size, 'each tab exposes its own accent variable').toBe(count);
  expect(new Set(idle.map((t) => t.icon)).size, 'each tab icon has its own accent colour').toBe(count);
  for (const t of idle) {
    expect(t.label, 'resting label is neutral').toBe(neutral);
    expect(t.shadow, 'no resting edge').toBe('none');
  }

  const glowing: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await tabs.nth(i).focus();
    const shadow = await settledShadow(tabs.nth(i));
    const now = await tabs.nth(i).evaluate((el) => ({ label: getComputedStyle(el.querySelector('span:last-of-type') as HTMLElement).color }));
    expect(shadow, `tab ${i} glow when focused`).not.toBe('none');
    expect(now.label, `tab ${i} label takes the accent when focused`).toBe(idle[i].icon);
    glowing.push(shadow);
  }
  expect(new Set(glowing).size, 'the glow colour differs per tab').toBe(count);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await tabs.nth(1).hover();
  const hoveredShadow = await settledShadow(tabs.nth(1));
  const hovered = await tabs.nth(1).evaluate((el) => ({ label: getComputedStyle(el.querySelector('span:last-of-type') as HTMLElement).color }));
  expect(hoveredShadow).not.toBe('none');
  expect(hovered.label).toBe(idle[1].icon);
}

test('bottom mode bar (web 1280x800): each tab has its own accent and the focused tab glows', async ({ page }) => {
  await openWeb(page, 1280, 800);
  await assertModeRowAccents(page);
});

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`bottom mode bar (native landscape ${w}x${h}): each tab has its own accent and the focused tab glows`, async ({ page }) => {
    await openNative(page, w, h);
    await assertModeRowAccents(page);
  });
}

test('top nav accent follows the mode: Daily Fritz gold, Puzzle Rush blue', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  const activeTab = page.locator('.rh-global-nav button.rh-nav-tab[aria-current="page"]');

  await page.goto('/daily-fritz');
  await expect(activeTab).toBeVisible({ timeout: 20_000 });
  const gold = await tokenColor(page, '--tier-elite');
  expect(await activeTab.evaluate((el) => getComputedStyle(el).color)).toBe(gold);

  await page.goto('/puzzle-rush');
  await expect(activeTab).toBeVisible({ timeout: 20_000 });
  const blue = await tokenColor(page, '--tier-standard');
  expect(await activeTab.evaluate((el) => getComputedStyle(el).color)).toBe(blue);
  expect(blue).not.toBe(gold);
});

test('phone bottom tab bar (390): each tab has its own accent, the active tab glows and keeps aria-current', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  const tabs = page.locator('.rh-bottom-tab');
  await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const neutral = await tokenColor(page, '--text-secondary');
  await page.mouse.move(0, 0);
  const read = () => tabs.evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return {
      accent: getComputedStyle(el).getPropertyValue('--rh-tab-color').trim(),
      label: getComputedStyle(el.querySelector('.rh-bottom-tab__label') as HTMLElement).color,
      icon: getComputedStyle(el.querySelector('.rh-bottom-tab__icon path, .rh-bottom-tab__icon circle') as SVGElement).stroke,
      shadow: getComputedStyle(el).boxShadow,
      active: el.classList.contains('is-active'),
      current: el.getAttribute('aria-current'),
      h: r.height,
    };
  }));
  const m = await read();
  expect(new Set(m.map((t) => t.accent)).size).toBe(count);
  expect(new Set(m.map((t) => t.icon)).size, 'each icon has its own accent').toBe(count);
  const active = m.filter((t) => t.active);
  expect(active).toHaveLength(1);
  expect(active[0].current).toBe('page');
  expect(active[0].shadow).not.toBe('none');
  expect(active[0].label, 'active label takes the accent').toBe(active[0].icon);
  for (const t of m.filter((x) => !x.active)) {
    expect(t.label, 'resting label is neutral').toBe(neutral);
    expect(t.shadow, 'no resting edge').toBe('none');
  }
  const idleIndex = m.findIndex((t) => !t.active);
  await tabs.nth(idleIndex).hover();
  await settledShadow(tabs.nth(idleIndex));
  const hovered = (await read())[idleIndex];
  expect(hovered.shadow).not.toBe('none');
  expect(hovered.label).toBe(hovered.icon);
  for (const t of m) expect(t.h).toBeGreaterThanOrEqual(44);
});
