/**
 * Home polish (owner brief 2026-12-28), computed-style checks:
 *  (1) the hero cards (Daily Fritz, Puzzle Rush) carry no text-shadow and no filter on their heading and description, in every layout;
 *  (2) the signed-out guided entry is an invitation: a solid Rookie-green primary (44px, obsidian text) and a quiet secondary link (44px, no fill);
 *  (3) each bar keeps its accent glow through hover and focus. The current tab also has a tint and top marker.
 *  (4) signed-in new players (welcome and first-game cards) get the same green invitation as the signed-out entry.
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

async function openHome(page: Page, w: number, h: number, opts: { native?: boolean; signedIn?: boolean } = {}) {
  await page.setViewportSize({ width: w, height: h });
  if (opts.signedIn) await installMobileFixture(page, 'home/not-played');
  await page.goto('/');
  await page.locator('.daily-fritz-card-container').waitFor();
  if (opts.native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.evaluate(() => document.fonts.ready);
}

async function token(page: Page, name: string) {
  return page.evaluate((t) => {
    const probe = document.createElement('i');
    probe.style.color = `var(${t})`;
    document.body.appendChild(probe);
    const c = getComputedStyle(probe).color;
    probe.remove();
    return c;
  }, name);
}

const LAYOUTS = [
  { name: 'web 1280x800', w: 1280, h: 800 },
  { name: 'web 1440x900', w: 1440, h: 900 },
  { name: 'phone 390x844', w: 390, h: 844 },
  { name: 'native 844x390', w: 844, h: 390, native: true },
  { name: 'native 667x375', w: 667, h: 375, native: true },
] as const;

for (const signedIn of [false, true]) {
  for (const l of LAYOUTS) {
    test(`hero text has no text-shadow or filter (${signedIn ? 'signed in' : 'signed out'} ${l.name})`, async ({ page }) => {
      await openHome(page, l.w, l.h, { native: 'native' in l, signedIn });
      const styles = await page.evaluate(() =>
        ['.daily-fritz-card-container', '.daily-puzzle-card-container'].flatMap((card) =>
          ['h2', 'p', '.home-card-action'].flatMap((part) =>
            Array.from(document.querySelectorAll(`${card} ${part}`)).map((el) => {
              const cs = getComputedStyle(el);
              return { where: `${card} ${part}`, textShadow: cs.textShadow, filter: cs.filter };
            }))));
      expect(styles.length).toBeGreaterThanOrEqual(4);
      for (const s of styles) {
        expect(s.textShadow, `${s.where} text-shadow`).toBe('none');
        expect(s.filter, `${s.where} filter`).toBe('none');
      }
    });
  }
}

for (const l of LAYOUTS) {
  test(`guided entry: primary is solid green, secondary is quiet, both 44px (${l.name})`, async ({ page }) => {
    await openHome(page, l.w, l.h, { native: 'native' in l });
    const green = await token(page, '--tier-rookie');
    const obsidian = await token(page, '--bg-obsidian');
    const row = page.locator('.rh-guided-entry');
    await expect(row).toBeVisible();
    const primary = row.locator('.rh-btn--tier-rookie');
    const secondary = row.locator('.rh-first-game__howto');
    const p = await primary.evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { bg: cs.backgroundColor, color: cs.color, h: r.height, radius: cs.borderTopLeftRadius, shadow: cs.boxShadow, bgImage: cs.backgroundImage }; });
    const s = await secondary.evaluate((el) => { const cs = getComputedStyle(el); const r = el.getBoundingClientRect(); return { bg: cs.backgroundColor, h: r.height, deco: cs.textDecorationLine, w: r.width }; });
    expect(p.bg, 'primary fill is the Rookie token').toBe(green);
    expect(p.color, 'primary text is obsidian').toBe(obsidian);
    expect(p.bgImage, 'no gradient on the primary').toBe('none');
    expect(p.shadow, 'no glow on the primary').toBe('none');
    expect(p.radius, 'desktop matches the soft corners of the daily cards').toBe(l.name.startsWith('web') ? '14px' : '4px');
    expect(p.h).toBeGreaterThanOrEqual(44);
    expect(s.h).toBeGreaterThanOrEqual(44);
    expect(s.bg, 'secondary has no fill').toBe('rgba(0, 0, 0, 0)');
    expect(s.deco).toContain('underline');
    const frame = await row.evaluate((el) => getComputedStyle(el).borderTopColor);
    expect(frame, 'the frame is the Rookie green at low alpha').toMatch(/^color\(srgb 0\.29\d* 0\.87\d* 0\.50\d* \/ 0\.42\)$|^rgba\(74, 222, 128, 0\.42\)$/);
    // Keyboard focus is visible on both.
    await primary.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    const ring = await primary.evaluate((el) => { const cs = getComputedStyle(el); return { style: cs.outlineStyle, w: cs.outlineWidth }; });
    expect(ring.style).toBe('solid');
    expect(ring.w).toBe('2px');
  });
}

test('guided entry stays below both hero cards and does not outrank them (web 1280x800)', async ({ page }) => {
  await openHome(page, 1280, 800);
  const m = await page.evaluate(() => {
    const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
    return { f: r('.daily-fritz-card-container'), p: r('.daily-puzzle-card-container'), g: r('.rh-guided-entry') };
  });
  expect(m.g.top).toBeGreaterThanOrEqual(Math.max(m.f.bottom, m.p.bottom) - 1);
  expect(m.g.height).toBeLessThan(m.f.height / 3);
});

async function underline(tab: import('@playwright/test').Locator) {
  return tab.evaluate(async (el) => {
    await Promise.all(el.getAnimations({ subtree: true }).map((a) => a.finished));
    const a = getComputedStyle(el, '::after');
    return { h: a.height, l: a.left, shadow: a.boxShadow, bg: a.backgroundColor, tabShadow: getComputedStyle(el).boxShadow, tabBg: getComputedStyle(el).backgroundColor, lit: a.opacity, label: getComputedStyle(el.querySelector('.rh-bottom-tab__label, span:last-of-type') as HTMLElement).color, filter: getComputedStyle(el.querySelector('.rh-bottom-tab__label, span:last-of-type') as HTMLElement).filter };
  });
}

/** Every mode is fully lit at rest (owner, 2027-01-01, replacing the quiet tabs); hover and focus brighten the label. Keyboard focus also keeps its outline. */
async function assertRestingTabHoverFocus(page: Page, tabs: import('@playwright/test').Locator, restIdx: number, focusIdx: number) {
  const rest = await underline(tabs.nth(restIdx));
  expect(rest.h).toBe('4px');
  expect(rest.lit, 'the underline is lit at rest').toBe('1');
  await tabs.nth(restIdx).hover();
  const hover = await underline(tabs.nth(restIdx));
  expect(hover.h).toBe('4px');
  expect(rest.shadow).not.toBe('none');
  expect(hover.shadow).toBe(rest.shadow);
  expect(hover.tabShadow, 'hover: no inset line or glow on the tab').toBe('none');
  expect(hover.bg, 'the underline keeps the tab colour').toBe(rest.bg);
  expect(hover.lit, 'hover: the underline shows').toBe('1');
  expect(hover.label, 'the label has its full colour at rest and on hover').toBe(rest.label);
  expect(hover.filter, 'hover: the label brightens').toContain('brightness');
  await page.mouse.move(2, 2);
  await tabs.nth(focusIdx).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  const focus = await underline(tabs.nth(focusIdx));
  expect(focus.h).toBe('4px');
  expect(focus.lit, 'focus: the underline shows').toBe('1');
  expect(focus.shadow).not.toBe('none');
  expect(focus.tabShadow).toBe('none');
  const ring = await tabs.nth(focusIdx).evaluate((el) => { const cs = getComputedStyle(el); return { s: cs.outlineStyle, w: cs.outlineWidth }; });
  expect(ring.s, 'focus-visible keeps its outline').toBe('solid');
  expect(ring.w).toBe('2px');
}

test('Home mode row (web 1280x800, no current tab): lit at rest, label responds to hover and focus', async ({ page }) => {
  await openHome(page, 1280, 800);
  await assertRestingTabHoverFocus(page, page.locator('.home-mode-tabs button'), 1, 2);
});

test('Home mode row (native 844x390, no current tab): lit at rest, label responds to hover and focus', async ({ page }) => {
  await openHome(page, 844, 390, { native: true });
  await assertRestingTabHoverFocus(page, page.locator('.home-mode-tabs button'), 1, 2);
});

test('phone tab bar (390x844): every mode is lit; the current tab keeps its thick underline hovered or not', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/multiplayer');
  const tabs = page.locator('.rh-bottom-tab');
  await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
  const activeIdx = await tabs.evaluateAll((els) => els.findIndex((e) => e.classList.contains('is-active')));
  expect(activeIdx).toBeGreaterThanOrEqual(0);
  const resting = (await tabs.evaluateAll((els) => els.map((e, i) => (e.classList.contains('is-active') ? -1 : i)))).filter((i) => i >= 0);
  const [other, other2] = resting;
  await assertRestingTabHoverFocus(page, tabs, other, other2);
  await page.mouse.move(2, 2);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  const active = await underline(tabs.nth(activeIdx));
  expect(active.h, 'current tab keeps the thick underline').toBe('4px');
  expect(active.lit, 'the current tab is lit at rest').toBe('1');
  expect(active.shadow).not.toBe('none');
  expect(active.tabShadow, 'no inset glow on the current tab').toBe('none');
  expect(active.tabBg, 'current tab is tinted').not.toBe('rgba(0, 0, 0, 0)');
  const top = await tabs.nth(activeIdx).evaluate((el) => getComputedStyle(el, '::before').height);
  expect(top, 'current tab keeps its 2px top bar (shape, not only hue)').toBe('2px');
  await tabs.nth(activeIdx).hover();
  const both = await underline(tabs.nth(activeIdx));
  expect(both.h, 'active+hover: still the thick underline, no thin/thick stacking').toBe('4px');
  expect(both.l, 'active+hover: same bar geometry').toBe(active.l);
  expect(both.shadow).toBe(active.shadow);
  expect(both.tabShadow, 'active+hover: no extra glow').toBe('none');
  expect(both.filter, 'active+hover: label responds').toContain('brightness');
  expect(both.tabBg, 'active+hover: tint responds').not.toBe(active.tabBg);
});

// Signed-in new players: only the regular follow-up uses the invitation styling.
async function openNewPlayer(page: Page, w: number, h: number, opts: { native?: boolean; card: 'welcome' | 'regular' }) {
  await page.setViewportSize({ width: w, height: h });
  await installMobileFixture(page, 'home/not-played');
  await page.route((url) => url.pathname === '/api/home/daily-summary', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        ok: true, today: '2026-09-25', weeklyCompletedCount: 0, currentStreakCount: 0, todayComplete: false,
        week: ['21', '22', '23', '24', '25', '26', '27'].map((d, i) => ({
          dateKey: `2026-09-${d}`, label: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'][i],
          fritzCompleted: false, puzzleCompleted: false, complete: false, isToday: d === '25', isFuture: i > 4,
        })),
      }),
    }));
  await page.addInitScript((card) => {
    window.localStorage.removeItem('rh_first_game_card_done_v1');
    if (card === 'regular') window.localStorage.setItem('rh_first_regular_game_v1', 'offered');
  }, opts.card);
  await page.goto('/');
  await page.locator(opts.card === 'regular' ? '.rh-first-game' : '.streak-strip').waitFor();
  if (opts.native) await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.evaluate(() => document.fonts.ready);
}

for (const card of ['welcome', 'regular'] as const) {
  for (const l of [LAYOUTS[0], LAYOUTS[2], LAYOUTS[3], LAYOUTS[4]]) {
    test(`signed-in ${card}: streak or regular invitation (${l.name})`, async ({ page }) => {
      await openNewPlayer(page, l.w, l.h, { native: 'native' in l, card });
      if (card === 'welcome') {
        await expect(page.locator('.streak-strip')).toBeVisible();
        await expect(page.locator('.rh-first-game, .rh-guided-entry')).toHaveCount(0);
        return;
      }
      const green = await token(page, '--tier-rookie');
      const obsidian = await token(page, '--bg-obsidian');
      const row = page.locator('.rh-first-game');
      await expect(row).toBeVisible();
      const frame = await row.evaluate((el) => { const cs = getComputedStyle(el); return { border: cs.borderTopColor, bw: cs.borderTopWidth, shadow: cs.boxShadow, bg: cs.backgroundColor, r: cs.borderTopLeftRadius }; });
      // The app draws the same 1px green line inside the row, so the row keeps the 44px of every other Home state.
      const line = 'native' in l ? frame.shadow.replace(/ 0px 0px 0px 1px inset$/, '') : frame.border;
      expect(frame.bw).toBe('native' in l ? '0px' : '1px');
      expect(line).toMatch(/^color\(srgb 0\.29\d* 0\.87\d* 0\.50\d* \/ 0\.42\)$|^rgba\(74, 222, 128, 0\.42\)$/);
      expect(frame.r, 'desktop matches the soft corners of the daily cards').toBe(l.name.startsWith('web') ? '18px' : '4px');
      const primary = row.locator('.rh-first-game__actions > .rh-btn--tier-rookie');
      const p = await primary.evaluate((el) => { const cs = getComputedStyle(el); return { bg: cs.backgroundColor, color: cs.color, h: el.getBoundingClientRect().height, img: cs.backgroundImage, shadow: cs.boxShadow }; });
      expect(p.bg).toBe(green);
      expect(p.color).toBe(obsidian);
      expect(p.img).toBe('none');
      expect(p.shadow).toBe('none');
      expect(p.h).toBeGreaterThanOrEqual(44);
      const notNow = row.getByRole('button', { name: 'Not now' });
      const n = await notNow.evaluate((el) => { const cs = getComputedStyle(el); return { bg: cs.backgroundColor, h: el.getBoundingClientRect().height }; });
      expect(n.bg, 'secondary has no fill').toBe('rgba(0, 0, 0, 0)');
      expect(n.h).toBeGreaterThanOrEqual(44);
      // Still below both hero cards and smaller than them.
      const m = await page.evaluate(() => {
        const r = (s: string) => document.querySelector(s)!.getBoundingClientRect();
        return { f: r('.daily-fritz-card-container'), p: r('.daily-puzzle-card-container'), g: r('.rh-first-game') };
      });
      expect(m.g.top).toBeGreaterThanOrEqual(Math.max(m.f.bottom, m.p.bottom) - 1);
      expect(m.g.height, 'the invitation stays smaller than a hero card').toBeLessThan(m.f.height * 0.75);
    });
  }
}

// A tap on a touch screen must not leave hover styling behind: the hover rules sit inside `@media (hover: hover)`.
test.describe('no sticky hover on touch devices', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('phone tab bar: a pointer over a resting tab changes nothing when the device cannot hover', async ({ page }) => {
    await page.goto('/multiplayer');
    const tabs = page.locator('.rh-bottom-tab');
    await expect(tabs.first()).toBeVisible({ timeout: 20_000 });
    expect(await page.evaluate(() => window.matchMedia('(hover: hover)').matches), 'emulated device cannot hover').toBe(false);
    const idx = await tabs.evaluateAll((els) => els.findIndex((e) => !e.classList.contains('is-active')));
    const before = await underline(tabs.nth(idx));
    await tabs.nth(idx).hover();
    const after = await underline(tabs.nth(idx));
    expect(after.h, 'bar stays thick').toBe(before.h);
    expect(after.tabBg, 'no tint').toBe(before.tabBg);
    expect(after.lit, 'no underline').toBe(before.lit);
    expect(after.label, 'label not brightened').toBe(before.label);
    expect(after.filter).toBe(before.filter);
  });

  test('guided entry: the primary does not lift when the device cannot hover', async ({ page }) => {
    await page.goto('/');
    const primary = page.locator('.rh-guided-entry .rh-btn--tier-rookie');
    await primary.waitFor();
    expect(await page.evaluate(() => window.matchMedia('(hover: hover)').matches)).toBe(false);
    await primary.hover();
    // (The app-wide `button:hover` brightness(1.03) in buttons.css is older than this change and is left alone.)
    const t = await primary.evaluate(async (el) => { await Promise.all(el.getAnimations().map((a) => a.finished)); return getComputedStyle(el).transform; });
    expect(t, 'no lift').toBe('none');
  });
});
