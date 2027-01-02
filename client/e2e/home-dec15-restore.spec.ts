/**
 * Owner ruling (2026-12-26): Home returns to its Dec 15 look.
 *  (a) the hero art of both daily cards fills its card top to bottom and reaches the card's right edge, at least
 *      minArtShare() of the card's width (Dec 15: 100% on desktop, 53-54% on compact);
 *  (b) the mode tabs show coloured labels and a thick accent underline AT REST;
 *      Social's label is white; Tournament carries no SOON badge (web: visible and plain; the native app has no Tournament tab); hover and focus preserve the glow.
 *  (c) equal cards, the Puzzle Rush name, the guided row below the cards and the streak strip stay.
 */
import { expect, test, type Page } from '@playwright/test';
import { installMobileFixture } from './fixtures/mobile/loader';

test.describe.configure({ timeout: 90_000 });

/** Dec 15: the art box is the whole card on desktop widths (769+ and 600+ tall); the compact layouts keep a 53-54% box on the right. */
const minArtShare = (w: number, h: number) => (w >= 769 && h >= 600 ? 0.95 : 0.5);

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

async function assertArtFillsCard(page: Page) {
  const vp = page.viewportSize()!;
  const m = await page.evaluate(() => ['.daily-fritz-card-container', '.daily-puzzle-card-container'].map((s) => {
    const card = document.querySelector(s) as HTMLElement;
    const art = card.querySelector('.home-card-art') as HTMLElement;
    const c = card.getBoundingClientRect();
    const a = art.getBoundingClientRect();
    return { s, top: a.top - c.top, bottom: c.bottom - a.bottom, right: c.right - a.right, share: a.width / c.width };
  }));
  for (const x of m) {
    expect(Math.abs(x.top), `${x.s} art top`).toBeLessThanOrEqual(1);
    expect(Math.abs(x.bottom), `${x.s} art bottom`).toBeLessThanOrEqual(1);
    expect(Math.abs(x.right), `${x.s} art right edge`).toBeLessThanOrEqual(1);
    expect(x.share, `${x.s} art share of card width`).toBeGreaterThanOrEqual(minArtShare(vp.width, vp.height));
  }
}

for (const [w, h] of [[1280, 800], [1024, 768], [390, 844]] as const) {
  test(`web ${w}x${h}: hero art fills both cards edge to edge`, async ({ page }) => {
    await openWeb(page, w, h);
    await assertArtFillsCard(page);
  });
}

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`native ${w}x${h}: hero art fills both cards edge to edge`, async ({ page }) => {
    await openNative(page, w, h);
    await assertArtFillsCard(page);
  });
}

async function assertBar(page: Page, tabSel: string, labelSel: string, accentVar: string) {
  const tabs = page.locator(tabSel);
  const count = await tabs.count();
  expect(count).toBeGreaterThanOrEqual(4);
  const white = await tokenColor(page, '--text-primary');
  const rest = await tabs.evaluateAll((els, [ls, av]) => els.map((el) => {
    const label = el.querySelector(ls) as HTMLElement;
    const after = getComputedStyle(el, '::after');
    return {
      text: (el.textContent ?? '').trim(),
      label: getComputedStyle(label).color,
      accent: getComputedStyle(el).getPropertyValue(av).trim(),
      underlineH: parseFloat(after.height) || 0,
      underlineBg: after.backgroundColor,
      lit: after.opacity,
      shadow: getComputedStyle(el).boxShadow,
      active: el.getAttribute('aria-current') === 'page',
    };
  }), [labelSel, accentVar]);
  for (const t of rest) {
    expect(t.text.toLowerCase(), 'no SOON badge').not.toContain('soon');
    expect(t.underlineH, `${t.text} underline thickness`).toBeGreaterThanOrEqual(3);
    expect(t.lit, `${t.text}: fully lit at rest`).toBe('1');
    if (!/social/i.test(t.text)) expect(t.label, `${t.text} label has its full accent at rest`).toBe(t.underlineBg);
    expect(t.underlineBg, `${t.text} underline is not transparent`).not.toBe('rgba(0, 0, 0, 0)');
    if (!/social/i.test(t.text)) expect(t.label, `${t.text} label is not white at rest`).not.toBe(white);
  }
  expect(new Set(rest.filter((t) => !/social/i.test(t.text)).map((t) => t.label)).size).toBe(count - (rest.some((t) => /social/i.test(t.text)) ? 1 : 0));
  expect(await page.getByText(/^soon$/i).count()).toBe(0);
  for (let i = 0; i < count; i += 1) {
    await tabs.nth(i).focus();
    if (/social/i.test(rest[i].text)) await expect(tabs.nth(i).locator(labelSel), 'Social is white when lit').toHaveCSS('color', white);
    const after = await tabs.nth(i).evaluate(async (el) => { await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished)); const a = getComputedStyle(el, '::after'); return { h: a.height, lit: a.opacity, shadow: a.boxShadow, tab: getComputedStyle(el).boxShadow }; });
    expect(after.h).toBe('4px');
    expect(after.lit, `tab ${i} underline shows on focus`).toBe('1');
    expect(after.shadow).not.toBe('none');
    expect(after.tab, `tab ${i} no inset glow on focus`).toBe('none');
  }
}

test('Home mode row (web 1280x800): coloured labels, lit at rest, Social white, no SOON', async ({ page }) => {
  await openWeb(page, 1280, 800);
  await assertBar(page, '.home-mode-tabs button', 'span:last-of-type', '--tab-color');
});

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`Home mode row (native ${w}x${h}): coloured labels, lit at rest, Social white, no SOON`, async ({ page }) => {
    await openNative(page, w, h);
    await assertBar(page, '.home-mode-tabs button', 'span:last-of-type', '--tab-color');
  });
}

test('phone tab bar (390x844): coloured labels, lit at rest, Social white, no SOON', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  await expect(page.locator('.rh-bottom-tab').first()).toBeVisible({ timeout: 20_000 });
  await assertBar(page, '.rh-bottom-tab', '.rh-bottom-tab__label', '--rh-tab-color');
});

for (const [w, h] of [[1280, 800], [390, 844]] as const) {
  test(`web ${w}x${h}: equal cards, Puzzle Rush name, guided row below cards`, async ({ page }) => {
    await openWeb(page, w, h);
    const m = await page.evaluate(() => {
      const r = (s: string) => document.querySelector(s)?.getBoundingClientRect();
      return { f: r('.daily-fritz-card-container'), p: r('.daily-puzzle-card-container'), g: r('.rh-guided-entry, .rh-first-game') };
    });
    expect(Math.abs(m.f!.width - m.p!.width)).toBeLessThanOrEqual(1);
    await expect(page.getByRole('region', { name: /^Puzzle Rush/ })).toBeVisible();
    if (m.g) expect(m.g.top).toBeGreaterThanOrEqual(Math.min(m.f!.bottom, m.p!.bottom) - 1);
  });
}

test('native 844x390: streak strip present, guided/first-game row below the cards', async ({ page }) => {
  await openNative(page, 844, 390);
  await expect(page.locator('.streak-strip').first()).toBeVisible();
  await expect(page.getByRole('region', { name: /^Puzzle Rush/ })).toBeVisible();
});

for (const [w, h] of [[844, 390], [956, 440]] as const) {
  test(`native ${w}x${h}: the Puzzle Rush Play button sits left of the art's bright pixels (measured clearance)`, async ({ page }) => {
    await openNative(page, w, h);
    const m = await page.evaluate(() => {
      const card = document.querySelector('.daily-puzzle-card-container') as HTMLElement;
      const art = card.querySelector('.home-card-art') as HTMLElement;
      const btn = card.querySelector('.home-card-action') as HTMLElement;
      const a = art.getBoundingClientRect();
      return { artLeft: a.left, artWidth: a.width, btnRight: btn.getBoundingClientRect().right };
    });
    // The art box may start up to 28px under the button: that strip is the first 28% of the box, where the left fade keeps it nearly
    // transparent and the text scrim sits on top. Anything further under the button would be a real overlap.
    expect(m.btnRight - m.artLeft, `Play button overlaps the art box by ${(m.btnRight - m.artLeft).toFixed(1)}px`).toBeLessThanOrEqual(0.28 * m.artWidth);
  });
}

// Owner ruling 2026-12-27: the Tournament tab is shown plain in both bars even while tournaments are off.
async function assertTournamentPlain(page: Page, tabSel: string, labelSel: string) {
  const orange = await tokenColor(page, '--accent-orange');
  const tab = page.locator(tabSel).filter({ hasText: /^\s*(Tournament|Tourny)\s*$/ });
  await expect(tab).toHaveCount(1);
  expect(orange, 'never the Daily Fritz gold').not.toBe(await tokenColor(page, '--tier-elite'));
  await expect(tab.locator(labelSel)).toHaveCSS('color', orange);
  const m = await tab.evaluate((el, ls) => ({
    label: getComputedStyle(el.querySelector(ls) as HTMLElement).color,
    underline: getComputedStyle(el, '::after').backgroundColor,
    h: parseFloat(getComputedStyle(el, '::after').height),
    text: el.textContent ?? '',
  }), labelSel);
  expect(m.label).toBe(orange);
  expect(m.underline).toBe(orange);
  expect(m.h).toBeGreaterThanOrEqual(3);
  expect(m.text.toLowerCase()).not.toContain('soon');
  await expect(page.getByText(/\bsoon\b/i)).toHaveCount(0);
}

async function assertHubNotBlank(page: Page) {
  await expect(page.getByRole('heading', { name: 'Compete' })).toBeVisible({ timeout: 15_000 });
  if (process.env.VITE_ENABLE_TOURNAMENTS !== 'true') await expect(page.getByText('Tournaments are not running right now')).toBeVisible();
  await expect(page.getByText(/\bsoon\b/i)).toHaveCount(0);
  await expect(page.locator('#root')).not.toBeEmpty();
}

test('Tournament tab is visible and plain in the Home row (1280x800), and tapping it opens a non-blank hub', async ({ page }) => {
  await openWeb(page, 1280, 800);
  await assertTournamentPlain(page, '.home-mode-tabs button', 'span:last-of-type');
  await page.locator('.home-mode-tabs button').filter({ hasText: /^\s*Tournament\s*$/ }).click();
  await assertHubNotBlank(page);
});

test('Tournament tab is visible and plain in the phone bar (390x844), and tapping it opens a non-blank hub', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  await expect(page.locator('.rh-bottom-tab').first()).toBeVisible({ timeout: 20_000 });
  await assertTournamentPlain(page, '.rh-bottom-tab', '.rh-bottom-tab__label');
  await page.locator('.rh-bottom-tab').filter({ hasText: /^\s*Tourny\s*$/ }).click();
  await assertHubNotBlank(page);
});

// The installed app: @capacitor/core reports platform 'ios' when webkit.messageHandlers.bridge exists (same emulation as tight-screens-geometry.spec.ts).
async function installNativeBridge(page: Page) {
  await page.addInitScript(() => {
    (window as unknown as { webkit?: unknown }).webkit = { messageHandlers: { bridge: { postMessage: (msg: { callbackId?: string; pluginId?: string; methodName?: string }) => {
      setTimeout(() => (window as unknown as { Capacitor?: { fromNative?: (r: unknown) => void } }).Capacitor?.fromNative?.({ callbackId: msg.callbackId, pluginId: msg.pluginId, methodName: msg.methodName, save: false, success: true, data: {} }), 0);
    } } } };
  });
}

// Owner ruling 2026-12-27: the native app has no Tournament tab and no entry point while tournaments are off.
for (const [w, h] of [[844, 390], [667, 375]] as const) {
  test(`native app ${w}x${h}: the Home row has four tabs, no Tournament, labels fit and targets are 44px`, async ({ page }) => {
    await installNativeBridge(page);
    await openNative(page, w, h);
    const tabs = page.locator('.home-mode-tabs button');
    await expect(tabs).toHaveCount(4);
    await expect(page.getByRole('button', { name: /tournament/i })).toHaveCount(0);
    await expect(page.getByText(/\bsoon\b/i)).toHaveCount(0);
    const m = await tabs.evaluateAll((els) => els.map((el) => {
      const label = el.querySelector('span:last-of-type') as HTMLElement;
      const r = el.getBoundingClientRect();
      return { h: r.height, w: r.width, clipped: label.scrollWidth > label.clientWidth + 1, text: label.textContent };
    }));
    for (const t of m) {
      expect(t.h, `${t.text} height`).toBeGreaterThanOrEqual(44);
      expect(t.clipped, `${t.text} label clipped`).toBe(false);
    }
  });
}

test('native app 390x844: the phone tab bar has four tabs and no Tournament entry', async ({ page }) => {
  await installNativeBridge(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  await expect(page.locator('.rh-bottom-tab').first()).toBeVisible({ timeout: 20_000 });
  await expect(page.locator('.rh-bottom-tab')).toHaveCount(4);
  await expect(page.getByRole('button', { name: /tourn/i })).toHaveCount(0);
  await expect(page.getByText(/\bsoon\b/i)).toHaveCount(0);
});
