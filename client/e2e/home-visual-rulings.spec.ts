/**
 * Owner visual rulings for Home (2026-12-26):
 *  (a) the Daily Fritz and Puzzle Rush cards are equal width (side by side and stacked);
 *  (b) every mode tab in the bottom mode bar has its own accent; every bar is fully lit at rest (2027-01-01); hover and focus brighten the label;
 *  (c) the top nav accent follows the current mode (Daily Fritz gold, Puzzle Rush blue).
 * Token values are read from the resolved CSS, never hard-coded here.
 */
import { expect, test, type Page } from '@playwright/test';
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

async function assertModeRowAccents(page: Page) {
  const tabs = page.locator('.home-mode-tabs button');
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const idle = await tabs.evaluateAll((els) => els.map((el) => {
    const label = el.querySelector('span:last-of-type') as HTMLElement;
    return { label: getComputedStyle(label).color, shadow: getComputedStyle(el).boxShadow, edge: getComputedStyle(el, '::after').backgroundColor, lit: getComputedStyle(el, '::after').opacity, accent: getComputedStyle(el).getPropertyValue('--tab-color').trim() };
  }));
  expect(new Set(idle.map((t) => t.label)).size, 'each tab label has its own colour').toBe(count);
  expect(new Set(idle.map((t) => t.accent)).size, 'each tab exposes its own accent variable').toBe(count);
  // Preserve each accent on every bar.
  expect(new Set(idle.map((t) => t.edge)).size, 'each tab has its own edge colour at rest').toBe(count);
  for (const t of idle) expect(t.edge, 'resting edge').not.toBe('rgba(0, 0, 0, 0)');
  // Owner, 2027-01-01: every light bar is at full brightness at rest, and the label carries the full accent (Social: white).
  for (const t of idle) expect(t.lit, 'the bar is fully lit at rest').toBe('1');
  const full = await tabs.evaluateAll((els) => els.map((el) => getComputedStyle(el, '::after').backgroundColor === getComputedStyle(el.querySelector('span:first-of-type') as HTMLElement).color));
  expect(full.every(Boolean), 'each icon has its full accent at rest').toBe(true);

  // Focus uses the accent ring. Home has no active mode.
  const rings: string[] = [];
  for (let i = 0; i < count; i += 1) {
    await tabs.nth(i).focus();
    const m = await tabs.nth(i).evaluate(async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)); const cs = getComputedStyle(el); const edge = getComputedStyle(el, '::after'); return { shadow: cs.boxShadow, ring: cs.outlineColor, style: cs.outlineStyle, thin: edge.height, lit: edge.opacity }; });
    expect(m.shadow, `tab ${i} has no inset glow when focused`).toBe('none');
    expect(m.style, `tab ${i} focus ring`).toBe('solid');
    expect(m.thin, `tab ${i} underline when focused`).toBe('4px');
    expect(m.lit, `tab ${i} underline is shown when focused`).toBe('1');
    rings.push(m.ring);
  }
  expect(new Set(rings).size, 'the focus ring colour differs per tab').toBe(count);
  await page.locator('body').click({ position: { x: 5, y: 5 } });
  await tabs.nth(1).hover();
  expect(await tabs.nth(1).evaluate(async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)); return getComputedStyle(el, '::after').height; })).toBe('4px');
}

test('bottom mode bar (web 1280x800): each tab has its own accent and the focused tab keeps a lit bar and accent ring', async ({ page }) => {
  await openWeb(page, 1280, 800);
  await assertModeRowAccents(page);
});

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`bottom mode bar (native landscape ${w}x${h}): each tab has its own accent and the focused tab keeps a lit bar and accent ring`, async ({ page }) => {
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

test('phone bottom tab bar (390): each tab has its own accent, the active tab keeps aria-current', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  const tabs = page.locator('.rh-bottom-tab');
  await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const m = await tabs.evaluateAll((els) => els.map((el) => {
    const r = el.getBoundingClientRect();
    return {
      accent: getComputedStyle(el).getPropertyValue('--rh-tab-color').trim(),
      label: getComputedStyle(el.querySelector('.rh-bottom-tab__label') as HTMLElement).color,
      shadow: getComputedStyle(el).boxShadow,
      active: el.classList.contains('is-active'),
      current: el.getAttribute('aria-current'),
      h: r.height,
    };
  }));
  expect(new Set(m.map((t) => t.accent)).size).toBe(count);
  expect(new Set(m.map((t) => t.label)).size).toBe(count);
  const active = m.filter((t) => t.active);
  expect(active).toHaveLength(1);
  expect(active[0].current).toBe('page');
  // The current tab is marked by shape (2px top bar, asserted in home-polish.spec.ts) and a tint, not by an inset glow.
  expect(active[0].shadow).toBe('none');
  for (const t of m) expect(t.h).toBeGreaterThanOrEqual(44);
});
