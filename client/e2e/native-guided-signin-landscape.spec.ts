/**
 * The installed app on a phone held sideways (`.rh-native`): the two screens the owner's device test failed.
 *
 * Guided Match: the board is the dominant surface, hand tiles are big tap targets, the coach is a narrow column that always shows the
 * instruction and Play Move, and expanding it never touches the hand.
 *
 * Sign in / Create account: the card is centred at rest and the submit button stays inside the visible area with the keyboard up.
 * The keyboard here is an EMULATION: only `window.visualViewport.height` is shrunk (as iOS does in WKWebView, where the layout viewport
 * keeps its size). It is not a real keyboard; a device check is still needed.
 */
import { expect, test, type Page } from '@playwright/test';

const LANDSCAPE = [
  { w: 932, h: 430, side: 59, bottom: 21, placed: 43 },
  { w: 852, h: 393, side: 59, bottom: 21, placed: 36 },
  { w: 667, h: 375, side: 0, bottom: 0, placed: 34 },
] as const;
type Size = (typeof LANDSCAPE)[number];
/** What stays visible above a landscape iPhone keyboard with its accessory bar, in points (the low end of 170-215). */
const VISIBLE_WITH_KEYBOARD = 170;

test.setTimeout(150_000);

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => window.localStorage.setItem('hasSeenWelcome', '1'));
  await page.route((url) => url.pathname.startsWith('/api/'), (route) =>
    route.fulfill({ status: 401, json: { ok: false, error: 'Sign in to continue.' } }));
});

/** The class is set after navigation, as main.tsx does inside Capacitor. */
async function native(page: Page, size: Size) {
  await page.evaluate(() => document.documentElement.classList.add('rh-native'));
  await page.addStyleTag({ content: `:root{--rh-safe-left:${size.side}px;--rh-safe-right:${size.side}px;--rh-safe-bottom:${size.bottom}px}` });
}

async function openGuided(page: Page, size: Size) {
  await page.setViewportSize({ width: size.w, height: size.h });
  await page.goto('/learn');
  const card = page.locator('.learn-mode-card').filter({ hasText: 'Guided Match' });
  await card.waitFor({ timeout: 45_000 });
  await native(page, size);
  await card.click();
  await expect(page.getByRole('button', { name: 'Play Move' })).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.learn-guided-live-hand-deck .domino-tile')).toHaveCount(7);
  await expect(page.getByRole('button', { name: 'Play Move' })).toBeEnabled({ timeout: 40_000 });
  await page.evaluate(() => Promise.all(document.getAnimations()
    .filter((a) => a.effect?.getComputedTiming().iterations !== Infinity)
    .map((a) => a.finished.catch(() => undefined))));
}

async function geometry(page: Page) {
  return page.evaluate(() => {
    const r = (e: Element) => e.getBoundingClientRect();
    const q = (s: string) => document.querySelector(s)!;
    const zone = r(q('.learn-guided-live-board-zone'));
    const hand = Array.from(document.querySelectorAll('.learn-guided-live-hand-deck .domino-tile'));
    // A tile's tap target: how far above and below its centre a tap still lands on it.
    const targets = hand.map((tile) => {
      const b = r(tile);
      const x = b.x + b.width / 2;
      let height = 0;
      for (let y = Math.floor(b.y) - 12; y <= Math.ceil(b.bottom) + 12; y += 1) {
        const hit = document.elementFromPoint(x, y + 0.5);
        if (hit && (hit === tile || tile.contains(hit))) height += 1;
      }
      // Only a playable tile takes taps (the rest let them through), so only those are tap targets.
      return { w: b.width, h: b.height, x0: b.left, x1: b.right, tap: height, playable: tile.classList.contains('highlight') && !(tile as HTMLButtonElement).matches('[aria-disabled]') };
    });
    const placed = Array.from(document.querySelectorAll('.learn-guided-live-board-zone .board-tile')).map((t) => {
      const b = r(t);
      return Math.max(b.width, b.height);
    });
    return {
      share: (zone.width * zone.height) / (innerWidth * innerHeight),
      boardWidth: zone.width / innerWidth,
      coachWidth: r(q('.learn-guided-pvf__left')).width / innerWidth,
      targets,
      placed,
    };
  });
}

async function expectInsideViewport(size: Size, locator: ReturnType<Page['locator']>, label: string) {
  const box = (await locator.boundingBox())!;
  expect(box, label).not.toBeNull();
  expect(box.y, `${label} top`).toBeGreaterThanOrEqual(0);
  expect(box.y + box.height, `${label} bottom`).toBeLessThanOrEqual(size.h + 0.5);
  expect(box.x + box.width, `${label} right`).toBeLessThanOrEqual(size.w + 0.5);
}

for (const size of LANDSCAPE) {
  test(`guided ${size.w}x${size.h}: board leads, hand tiles are big, coach stays compact`, async ({ page }) => {
    await openGuided(page, size);
    const play = page.getByRole('button', { name: 'Play Move' });
    const title = page.locator('.learn-guided-hero-card__title');

    const opening = await geometry(page);
    expect(opening.share, 'board area as a share of the screen').toBeGreaterThanOrEqual(0.33);
    expect(opening.coachWidth, 'collapsed coach column').toBeLessThanOrEqual(0.33);
    expect(opening.boardWidth).toBeGreaterThan(opening.coachWidth);
    for (const tile of opening.targets) {
      expect(tile.w, 'hand tile width').toBeGreaterThanOrEqual(60);
      expect(tile.h, 'hand tile height').toBeGreaterThanOrEqual(30);
      expect(tile.x0, 'hand tile inside the screen').toBeGreaterThanOrEqual(0);
      expect(tile.x1, 'hand tile inside the screen').toBeLessThanOrEqual(size.w);
    }
    expect(opening.targets.filter((tile) => tile.playable).length).toBeGreaterThan(0);
    for (const tile of opening.targets.filter((t) => t.playable)) expect(tile.tap, 'hand tile tap height').toBeGreaterThanOrEqual(44);
    await expectInsideViewport(size, play, 'Play Move');
    const exit = (await page.getByRole('button', { name: /Exit game/ }).boundingBox())!;
    expect(exit.x + exit.width, 'Exit game and Play Move do not overlap').toBeLessThanOrEqual((await play.boundingBox())!.x);
    expect((await play.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await expectInsideViewport(size, title, 'coach title');
    // The collapsed tip is all there: nothing clamped, and it ends on a sentence or on a whole word.
    const short = page.locator('.learn-guided-hero-card__short');
    const expectWholeTip = async () => {
      const shown = await short.evaluate((p) => ({
        text: p.textContent ?? '',
        cut: p.scrollHeight > p.clientHeight + 1,
        full: document.querySelector('.learn-guided-hero-card__paragraph')?.textContent ?? '',
      }));
      expect(shown.cut, `tip cut off: ${shown.text}`).toBe(false);
      const words = shown.text.replace(/…$/, '');
      expect(shown.text, 'ends a sentence or says it goes on').toMatch(/[.!?…]$/);
      if (shown.text.endsWith('…') && shown.full.startsWith(words)) expect(shown.full.charAt(words.length), 'ends on a whole word').toMatch(/\s|^$/);
    };
    await expectWholeTip();
    await expect(page.locator('.learn-guided-hero-card__instruction')).toHaveText(/^Play \d-\d$/);

    // Three coached moves in: tiles on the board are measured on a real position.
    for (let move = 0; move < 4; move += 1) {
      await expect(play).toBeEnabled({ timeout: 40_000 });
      await play.click();
      await expect.poll(async () => (await geometry(page)).placed.length, { timeout: 30_000 }).toBeGreaterThan(move);
    }
    await expect(play).toBeEnabled({ timeout: 40_000 });
    await expectWholeTip();
    const mid = await geometry(page);
    expect(Math.min(...mid.placed), 'placed tile long side').toBeGreaterThanOrEqual(size.placed);

    // Expanding shows the whole tip and leaves the hand, Play Move and the board usable.
    const toggle = page.locator('.learn-guided-hero-card__tip-toggle');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    // A 30px pill with a 44pt target, set as far from its corner as the move chip is from the other.
    const corner = await toggle.evaluate((button) => {
      const b = button.getBoundingClientRect();
      const card = document.querySelector('.learn-guided-hero-card')!.getBoundingClientRect();
      const chip = document.querySelector('.learn-guided-hero-card__progress-chip')!.getBoundingClientRect();
      let target = 0;
      for (let y = Math.floor(b.top) - 12; y <= b.bottom + 12; y += 1) if (document.elementFromPoint(b.x + b.width / 2, y + 0.5) === button) target += 1;
      return { target, top: b.top - card.top, chipTop: chip.top - card.top, right: card.right - b.right, chipLeft: chip.left - card.left };
    });
    expect(corner.target, '"Full tip" tap height').toBeGreaterThanOrEqual(44);
    expect(Math.abs(corner.top - corner.chipTop), 'top inset').toBeLessThanOrEqual(1);
    expect(Math.abs(corner.right - corner.chipLeft), 'side inset').toBeLessThanOrEqual(1);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    const expanded = await geometry(page);
    expect(expanded.coachWidth).toBeGreaterThan(mid.coachWidth);
    expect(expanded.boardWidth, 'the board is still on screen beside the coach').toBeGreaterThan(0.25);
    for (const tile of expanded.targets.filter((t) => t.playable)) expect(tile.tap, 'hand tile still tappable while expanded').toBeGreaterThanOrEqual(44);
    expect(expanded.targets.filter((t) => t.playable).length).toBeGreaterThan(0);
    await expectInsideViewport(size, play, 'Play Move while expanded');
    // The board camera refits the narrower board: no placed tile is left outside it.
    await expect.poll(async () => page.evaluate(() => {
      const zone = document.querySelector('.learn-guided-live-board-zone')!.getBoundingClientRect();
      return Array.from(document.querySelectorAll('.learn-guided-live-board-zone .board-tile')).filter((tile) => {
        const b = tile.getBoundingClientRect();
        return b.left < zone.left - 1 || b.right > zone.right + 1 || b.top < zone.top - 1 || b.bottom > zone.bottom + 1;
      }).length;
    }), { message: 'placed tiles outside the narrowed board' }).toBe(0);
    // The opened tip is complete: no paragraph is clamped or hidden (it may scroll inside the card).
    const paragraphs = await page.locator('.learn-guided-hero-card__paragraph').evaluateAll((items) =>
      items.map((item) => ({ shown: item.getClientRects().length > 0, clamped: item.scrollHeight > item.clientHeight + 1 })));
    expect(paragraphs.length).toBeGreaterThan(0);
    expect(paragraphs.filter((p) => !p.shown || p.clamped)).toEqual([]);
    // Nothing in the narrowed stats strip is clipped.
    const clipped = await page.locator('.learn-guided-summary-item').evaluateAll((items) =>
      items.filter((item) => item.scrollWidth > item.clientWidth + 1).map((item) => item.textContent));
    expect(clipped, 'clipped stats while expanded').toEqual([]);
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  });
}

async function setKeyboard(page: Page, visible: number | null) {
  await page.evaluate((height) => {
    const viewport = window.visualViewport!;
    if (height === null) delete (viewport as unknown as Record<string, unknown>).height;
    else Object.defineProperty(viewport, 'height', { configurable: true, get: () => height });
    viewport.dispatchEvent(new Event('resize'));
  }, visible);
}

async function openSignIn(page: Page, width: number, height: number, size: Size | null) {
  await page.setViewportSize({ width, height });
  await page.goto('/');
  const opener = page.getByRole('button', { name: 'Sign in', exact: true }).first();
  await opener.waitFor({ timeout: 45_000 });
  if (size) await native(page, size);
  const dialog = page.locator('.auth-modal-overlay[role="dialog"]');
  await expect(async () => {
    if (!(await dialog.isVisible())) await opener.click({ timeout: 2_000 });
    await expect(dialog).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 45_000 });
  return dialog;
}

async function switchTo(page: Page, mode: 'signin' | 'signup') {
  const dialog = page.locator('.auth-modal-overlay[role="dialog"]');
  const toggle = dialog.locator('button.auth-modal-toggle');
  const wanted = mode === 'signup' ? 'Create account' : 'Sign in';
  if ((await dialog.getAttribute('aria-label')) !== wanted) await toggle.click();
  await expect(dialog).toHaveAttribute('aria-label', wanted);
}

/** Whole elements: inside the visible area AND inside the card, so neither the keyboard nor the card's edge cuts them. */
async function expectWhole(page: Page, selectors: string[], visible: number, label: string) {
  for (const selector of selectors) {
    await expect
      .poll(() => page.evaluate(({ selector, visible }) => {
        const element = document.querySelector(`.auth-modal-overlay ${selector}`);
        if (!element) return `missing`;
        const b = element.getBoundingClientRect();
        const card = document.querySelector('.auth-modal-card')!.getBoundingClientRect();
        const floor = Math.min(visible, card.bottom);
        return b.height > 0 && b.top >= Math.max(0, card.top) - 0.5 && b.bottom <= floor + 0.5 ? 'whole' : `cut: ${b.top}-${b.bottom}, floor ${floor}`;
      }, { selector, visible }), { message: `${label}: ${selector}` })
      .toBe('whole');
  }
}

const SUBMIT = 'button[type="submit"]';
/** The line that has to stay with the button: the reset link when signing in, the consent when creating an account. */
const COMPANION = { signin: '.auth-modal-forgot', signup: '.auth-modal-legal' } as const;

for (const size of LANDSCAPE) {
  test(`auth ${size.w}x${size.h} native: centred at rest, submit above the keyboard`, async ({ page }) => {
    const dialog = await openSignIn(page, size.w, size.h, size);
    for (const mode of ['signin', 'signup'] as const) {
      await switchTo(page, mode);
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => undefined))));
      const card = (await page.locator('.auth-modal-card').boundingBox())!;
      const above = card.y;
      const below = size.h - (card.y + card.height);
      expect(Math.abs(above - below), `${mode}: card centred at rest (gap ${above} above, ${below} below)`).toBeLessThanOrEqual(24);
      expect(card.y).toBeGreaterThanOrEqual(0);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], size.h, `${mode} at rest`);

      await dialog.locator('input[type="password"]').focus();
      await setKeyboard(page, VISIBLE_WITH_KEYBOARD);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], VISIBLE_WITH_KEYBOARD, `${mode}, emulated keyboard`);
      await setKeyboard(page, null);
      await dialog.locator('input[type="password"]').blur();
    }
  });
}

for (const phone of [{ w: 390, h: 844 }, { w: 430, h: 932 }]) {
  test(`auth ${phone.w}x${phone.h} web portrait: submit above the keyboard`, async ({ page }) => {
    const dialog = await openSignIn(page, phone.w, phone.h, null);
    const visible = phone.h - 420;
    for (const mode of ['signin', 'signup'] as const) {
      await switchTo(page, mode);
      await dialog.locator('input[type="password"]').focus();
      await setKeyboard(page, visible);
      await expectWhole(page, [SUBMIT, COMPANION[mode]], visible, `${mode}, emulated keyboard`);
      await setKeyboard(page, null);
    }
  });
}
